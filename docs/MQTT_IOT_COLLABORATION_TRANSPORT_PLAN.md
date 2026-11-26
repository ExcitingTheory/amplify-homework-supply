# MQTT + AWS IoT Core Collaboration Transport Plan

Status: Draft v3 (signed connect ticket restored) · Owner: TBD · Last updated: 2026-11-19

## 1. Goal and hard requirements

Replace every WebSocket transport used for Yjs collaboration and collaborative chat with **MQTT 5 over WSS**, with **AWS IoT Core** as the pub/sub backbone.

| # | Requirement | How this plan meets it |
| --- | --- | --- |
| R1 | **Full cutover.** No dual-transport period and no per-doc-type flags. | One release replaces the WebSocket stack (§9). |
| R2 | **No base64 anywhere** in the collaboration data path: wire, rules, Lambdas, S3 objects, GraphQL. | Native Yjs/y-protocols binary on MQTT. The IoT Rule writes raw payloads straight to S3. Lambdas read S3 bytes. Server publishes use the binary `iot-data` `Publish` body. History is downloaded as raw bytes from S3. No rule action that requires base64 (Lambda, SQS) ever sees payloads (§4, §5). |
| R3 | **S3 is the history** and clients sync it **directly from S3**. | Immutable binary log, segments and checkpoints in S3. An Amplify Data query authorizes the request and returns only short-lived S3 GET URLs (§5.4). |
| R4 | **Membership is checked for every doc type** (unit, word, file, question included). | One access matrix evaluated live for all doc types. No client storage rule exposes collab objects (§4.4). |
| R5 | **Revocation is immediate.** | Live membership at connect, plus active disconnect via IoT `DeleteConnection` and a pushed `revoked` control message when membership changes (§4.5). |
| R6 | **Signed connect ticket.** | A server-issued, KMS-signed ticket that IoT verifies *before* invoking the authorizer, so it can't be invoked with forged credentials. The Cognito JWT never appears in the MQTT URL (§4.4). |

R2 covers collaboration data. Two credential strings are outside it because the platform mandates their format: the KMS signature in `x-amz-customauthorizer-signature` (IoT requires base64) and the Cognito JWT sent to Amplify Data (base64url by spec). Neither carries document content.

### In scope

- All `YjsDocProvider` rooms: `unit-*`, `word-*`, `file-*`, `question-*`, `workbook-*`, `practice-*`, `review-*`, `chat-*`, `instructor-chat-*`.
- Collaborative chat, moderation `retract`, and corrupt-state reset.
- Kai/Sage bots.
- Removing the API Gateway WebSocket stack, the `ws` dev server, `y-websocket`, and the base64 `yjsSnapshot` fields.

### Out of scope

AI SDK HTTP streaming chat (`useChat` → `chatStream`, for example [ChatSidebar.js](../src/components/ChatSidebar.js)). It is request/response streaming, not shared-document sync.

## 2. Current implementation status

The WebSocket state below is historical; the cutover is MQTT-only. Collaboration
is not in use, so there is no dual-transport or gradual user cutover.

| Partial area | Worktree status | Current evidence |
| --- | --- | --- |
| Transport cutover | Implemented; WebSocket server/client paths and `y-websocket` dependency removed. | [YjsProvider.ts](../src/yjs/YjsProvider.ts), [mqttConnectionManager.ts](../src/yjs/mqttConnectionManager.ts), `src/yjs/__tests__/Mqtt*.test.ts` |
| Projections | Workbook/Grade, Unit Lexical draft, and ParsedContent chunk projections run from the compactor after manifest persistence. | [collabProjection.ts](../amplify/functions/shared/collabProjection.ts), [collabCompactor/handler.ts](../amplify/functions/collabCompactor/handler.ts) |
| Migration and snapshot cleanup | Migration tooling is implemented, but no migration is required for this sandbox deployment per owner confirmation. | [collabMigrate/handler.ts](../amplify/functions/collabMigrate/handler.ts), [collabMigrationSeed.ts](../amplify/functions/shared/collabMigrationSeed.ts) |
| Monitoring | KMS `Sign` throttles are logged by `collabSession` and exposed as a CloudWatch metric/alarm; Lambda errors and IoT/SQS metrics are also wired. | [collabSession/handler.ts](../amplify/functions/collabSession/handler.ts), [backend.ts](../amplify/backend.ts) |
| Local development | An allowlisted Aedes MQTT-over-WSS server, local history/session endpoints, and Storybook mocks are implemented. The Aedes integration tests cover TCP and local WSS/TLS when certificates are present. | [collab-mqtt-dev-server.ts](../scripts/collab-mqtt-dev-server.ts), [.storybook/main.ts](../.storybook/main.ts) |
| Convergence coverage | Unit coverage includes concurrent three-client Aedes edits, history-only late join, disconnected edits on reconnect, and revocation cleanup. AWS IoT and browser E2E checks remain release gates. | [MqttAedes.test.ts](../src/yjs/__tests__/MqttAedes.test.ts), [MqttYjsProvider.test.ts](../src/yjs/__tests__/MqttYjsProvider.test.ts) |

No sandbox deployment or AWS IoT validation has been run. Per owner confirmation,
this sandbox deployment does not require a data migration. The installed and
lockfile-selected `lexical` and `@lexical/yjs` versions are both 0.39.0.
Current checks on 2026-11-19: `npm run typecheck:parallel` passed;
`npm run test:unit -- amplify/functions/shared/collabProjection.test.ts amplify/functions/shared/collabSession.test.ts`
passed 10 tests; and
`npm run typecheck` and `npx tsc --noEmit --project amplify/tsconfig.json`
passed. The focused command
`npm run test:unit -- src/yjs/__tests__/collabHistoryClient.test.ts amplify/functions/shared/collabCompactor.test.ts amplify/functions/shared/collabRevocation.test.ts src/yjs/__tests__/MqttConnectionManager.test.ts src/yjs/__tests__/MqttYjsProvider.test.ts src/yjs/__tests__/MqttAedes.test.ts`
passed 59 tests across six files. `npx eslint src/yjs/YjsProvider.ts src/yjs/collabHistoryClient.ts src/yjs/mqttConnectionManager.ts`
and `git diff --check` passed. AWS sandbox behavior remains unverified.
The collaboration seed tests passed 10 tests across three files;
`npx tsc --noEmit --project amplify/seed/tsconfig.json` passed. The destructive
sandbox seed command was not run.

## 3. Platform constraints (verified 2026-11-10)

| Fact | Value | Consequence |
| --- | --- | --- |
| IoT Rules: Lambda action (and SQS text bodies) need binary to be base64 inside JSON | per [binary payloads doc](https://docs.aws.amazon.com/iot/latest/developerguide/binary-payloads.html) | **Never route payloads through Lambda or SQS rule actions.** Use `SELECT *` with the **S3** action, which writes the raw payload as the object body. |
| Amplify PubSub is JSON-oriented | aws-amplify/amplify-js#4040 | Use mqtt.js directly. |
| Amplify Data (GraphQL) and Amplify REST (API Gateway Lambda proxy) need base64 for binary bodies | — | Use them for **authorization and URLs only**; bytes come from S3. |
| `iot-data` `DeleteConnection(clientId, cleanSession, preventWillMessage)` | available | Server-side forced disconnect for revocation. |
| Custom authorizer token signing | IoT verifies an RSA SHA-256 signature of the token value with registered public keys before invoking the Lambda; the signature is passed base64-encoded (URL-encoded in browsers) | The signature is minted server-side by KMS. The token value itself stays plain text (§4.4). |
| Publishes / s / connection (in + out) | 100 (not adjustable) | Coalesce updates and throttle awareness. |
| Subscriptions / connection | 50 (adjustable) | One wildcard per doc plus one inbox. |
| Topic ≤ 256 bytes, ≤ 7 slashes; client ID ≤ 128 bytes | not adjustable | Short, shallow topics. |
| CONNECT / s / client ID | 1 | Debounce reconnects. |
| WebSocket connection lifetime | 24 h | Planned daily reconnect. |
| Custom-authorizer policy document | 2048 chars each (up to 10 documents) | Policies list only the rooms requested for that connection. |
| Max publish payload | 128 KB (recheck in spike) | Chunk larger messages. |

Repo policy ([AGENTS.md](../AGENTS.md)): changes to `package*.json`, the data schema, storage rules, backend code and production code under `src/`, `app/` and `amplify/` need explicit approval (§9).

## 4. Realtime architecture

```
 Browser tab                                      AWS
 Y.Doc ─ MqttYjsTransport ═══ MQTT5/WSS (binary) ═══ IoT Core broker ═══ fan-out ═══ other tabs
   │                                                   │
   │                       Rule  SELECT * FROM 'hs/{env}/d/+/+/p'
   │                             └─ S3 action (raw bytes) ─▶ s3://…/collab/{type}/{id}/log/{ts}-{clientId}-{uuid}.ybin
   │                                                                     │ S3 event (JSON, keys only)
   │                                                                     ▼
   │                                       collabCompactor λ (GetObject bytes → validate → merge → seg/ckpt/manifest)
   │                                       collabBot λ (chat docs) ── iot-data Publish (/u) ─▶ broker
   │                                                        └─ raw binary S3 log PUT ─▶ compactor
   │
   ├─ ticket:  Amplify Data openCollabSession → live membership check → KMS Sign → {ticket, signature}
   ├─ connect: wss://…/mqtt?x-amz-customauthorizer-name=…&x-amz-customauthorizer-signature=…&hs-ticket=…
   │            ├─ IoT verifies signature against registered public key (forged tickets never reach the Lambda)
   │            └─ collabIotAuthorizer λ: ticket checks + LIVE membership re-check → per-connection policy
   ├─ history: Amplify Data getCollabHistory → live membership check → S3 GET URLs (15 s) → fetch raw bytes
   └─ y-indexeddb (unchanged)
```

### 4.1 Client

- `YjsDocProvider` depends on the **`CollabTransport` interface**. It keeps its public API (`getDoc`, `getAwareness`, `isSynced`, `isConnected`, `reconnect`, `disconnect`, and the `sync`/`status`/`doc-reset` events) and adds `control` and `access-revoked` events. Subclasses and hooks keep working without changes.
- A **`MqttConnectionManager`** singleton per tab owns a pool of MQTT 5 clients (mqtt.js v5, browser build), grouped into shards. It ref-counts open docs, assigns each room to a shard with subscription capacity, issues one bound ticket per shard, and opens another MQTT client automatically when no shard has room. Closing a room releases its slot; reopening prefers its former shard only if that shard has capacity. Reconnecting after network loss or ticket expiry keeps the same shard, client ID, and room set. Room-set changes are debounced and reconnect only the affected shard.
- [PeerReviewRoomProvider.ts](../src/yjs/PeerReviewRoomProvider.ts) stops reaching into the private `wsProvider` and listens to `control` events (`retract`).
- [CollaborationPlugin.tsx](../src/components/Editor3/plugins/CollaborationPlugin.tsx) gets a real Lexical `Provider` that forwards `sync`, `status`, and `reload` (on `doc-reset`/`access-revoked`). Check it against the installed `@lexical/yjs` 0.39 types.

### 4.2 Topics

```
hs/{env}/d/{docType}/{docId}/u   live Yjs updates (not persisted)        QoS 1
hs/{env}/d/{docType}/{docId}/p   persistence batches (rule → S3)         QoS 1
hs/{env}/d/{docType}/{docId}/a   awareness                               QoS 0
hs/{env}/d/{docType}/{docId}/q   sync-step-1 requests (state vector)     QoS 1
hs/{env}/d/{docType}/{docId}/e   server control (persisted, retract)     QoS 1, server publish only
hs/{env}/c/{clientId}/i          per-client inbox (sync-step-2, reset, revoked)  QoS 1
```

- `docType` is one of `unit | word | file | question | workbook | practice | review | chat | ichat`. Chat `docId` encodes the room kind (`section.{id}`, `squad.{id}`).
- Clients subscribe to `hs/{env}/d/{docType}/{docId}/+` once per doc, plus their inbox. The default 50-subscription quota therefore permits 49 docs per connection. The client automatically shards documents across connections: reconnecting an existing shard preserves its client ID and room set, and opening another document when a shard is full creates a new shard. Closing a room releases its slot; reopening it reuses its prior shard only if that shard has capacity, otherwise the pool assigns it to another shard. There is no application-wide room cap; the per-connection capacity is an AWS quota.
- `env` = branch or sandbox identifier. Deepest topic has 6 slashes.

### 4.3 Wire format (binary only)

Every payload is y-protocols framing (`varUint type` + body), encoded with `lib0`:

| Type | Name | Body |
| --- | --- | --- |
| 0 | sync | `syncStep1` / `syncStep2` / `update` |
| 1 | awareness | `encodeAwarenessUpdate` |
| 100 | chunk | `varString msgId`, `varUint index`, `varUint total`, `varUint8Array part` |
| 101 | control | `varUint kind` + fields: `retract{messageId}`, `reset{reason, docKey}`, `persisted{stateVector}`, `revoked{docKey}` |

- MQTT 5 user property `collabClientId = clientId` identifies the publishing connection; subscribers drop their own echoes. Do not rely on MQTT 5 *No Local* unless AWS IoT behavior is verified.
- Chunk anything over ~120 KB and reassemble per `msgId` with a timeout.
- **Live path (`u`):** coalesce local `doc.on('update')` events with `Y.mergeUpdates`. Flush every 50 ms or at 64 KB. Throttle awareness to ≥ 100 ms.
- **Persist path (`p`):** every 2 s while idle (5 s max), and on `pagehide`/`visibilitychange`, publish one merged update holding **only this session's own changes** since the last `persisted` acknowledgement. Build it with `Y.encodeStateAsUpdate(doc, sv)`, where `sv` is the local state vector with this Yjs client ID's clock set back to its persisted clock. On (re)connect, flush the full diff against the server's `persisted` state vector once; this is what persists edits made offline or in earlier sessions. Keeping `u` and `p` separate keeps live latency at 50 ms while cutting S3 PUTs about 40×.
- **Unit publish:** before calling `publishUnit`, the editor waits for a `persisted` acknowledgement whose state vector covers the current Y.Doc when the current state is not already covered by loaded history. The compactor acknowledges only after projection succeeds, including successful retries with no new segment. The publish Lambda independently rebuilds `draft.json` from the committed manifest before reading it, so a manifest commit followed by a failed projection cannot publish stale content. If collaboration disconnects or the acknowledgement times out, publishing is aborted and the Unit status remains unchanged.

### 4.4 Authorization: one live access matrix for every doc type

**Identity:** the Cognito user-pool session, used only to call the Amplify Data `openCollabSession` mutation. The MQTT connection is authenticated by the **signed ticket** it returns. Group claims in the token are **never** trusted for membership.

**Membership data:** read live with `ConsistentRead` from source tables. Section groups come from a new **`CollabGroupMembership`** DynamoDB table (`sub`, `group`) that [groupManager.ts](../amplify/functions/section/groupManager.ts) writes in the same operation as its Cognito `AdminAdd/RemoveUserFromGroup` calls. Each membership is stored as user-keyed and group-keyed rows in one DynamoDB transaction, allowing strongly consistent reads in either direction without a GSI. A nightly job reconciles it against Cognito. This avoids Cognito `AdminListGroupsForUser` quotas in the authorizer and the stale-token problem.

| docType | Read-write | Read-only | Source tables |
| --- | --- | --- | --- |
| `unit` | owner; `CollaboratorAccess.collaboratorId` with edit permission; Admins; members of `writableGroups` | `CollaboratorAccess` view permission; members of `readableGroups` | Unit, CollaboratorAccess, CollabGroupMembership |
| `word` | owner; Admins; read-write users of any unit linked through `UnitWord` | read-only users of any unit linked through `UnitWord` | Word, UnitWord, Unit, then the `unit` rule |
| `question` | owner; Admins; read-write users of any unit linked through `QuestionUnit` | read-only users of any unit linked through `QuestionUnit` | Question, QuestionUnit, Unit, then the `unit` rule |
| `file` | owner; Admins; read-write users of any unit linked through `UnitFile` | read-only users of any unit linked through `UnitFile` | File, UnitFile, Unit, then the `unit` rule |
| `workbook` (gradeId) | Grade `owner`; members of `instructorGroup`; Admins | — | Grade, CollabGroupMembership |
| `practice` | owner + session participants (confirm field in phase 1) | Instructors of the section | PracticeSession |
| `review` | HomeworkRoom owner + `invitedUserIds` while open | same users after `REVIEW_COMPLETE` | HomeworkRoom |
| `chat` (`section.{id}`) | section learners + instructors | — | CollabGroupMembership |
| `chat` (`squad.{id}`) | `Squad.members` | — | Squad |
| `ichat` | section instructors | — | CollabGroupMembership |

The word, question and file rules are **stricter than today's model rules**, which let every Learner read Word and Question records. That is intended for collaboration docs and doesn't change GraphQL model access.

The matrix lives in one shared module (`amplify/functions/shared/collabAccess.ts`) used by `collabSession`, the authorizer, `getCollabHistory`, the revoker and the bot. It is fully unit-tested.

**Signed connect ticket:**

- **`openCollabSession(clientId: String!, rooms: [String!]!)`** is an Amplify Data custom mutation (`allow.authenticated()`; handler `collabSession`). It:
  1. checks that `clientId` is `{caller sub}.{nonce}`
  2. evaluates the access matrix live for each room, dropping unauthorized rooms and recording the mode (`rw`/`r`)
  3. builds the ticket as a **plain-text, URL-safe string** (no base64, no JSON): `v1~{env}~{sub}~{clientId}~{iat}~{exp}~{jti}~{t}:{id}:{mode},{t}:{id}:{mode},…`
  4. signs the exact ticket bytes with **KMS `Sign`** (asymmetric `RSA_2048`, `RSASSA_PKCS1_V1_5_SHA_256`); the private key never leaves KMS
  5. returns `{ ticket, signature, expiresAt, rooms[{docKey, mode}], endpoint, authorizerName, tokenKeyName }`. `signature` is the base64 string IoT requires.
- **TTL:** `exp = iat + 15 min`. The client fetches a new ticket and reconnects before `exp`, so `disconnectAfterInSeconds = exp - now` caps every connection at the ticket lifetime.
- **Binding:** the ticket is bound to one `clientId`. IoT allows only one live connection per client ID, so a replayed ticket would just kick the legitimate session; that is detectable and alarmed.
- **Room changes:** opening a doc outside the ticket's room list requires a new ticket and a debounced reconnect of that shard. Batch rooms opened in the same tick, and pre-issue tickets for predictable rooms such as the user's section chats. If a shard is at capacity, allocate the new doc to a new connection without disrupting the full shard.
- **Ticket length:** check the IoT token-value size limit in phase 0. If a shard's room list doesn't fit, reduce the internal shard size and automatically create additional connections; do not impose a global room limit.

**Connect flow:**

1. The client connects to `wss://{iot-data-ats}/mqtt?x-amz-customauthorizer-name=hsCollab&x-amz-customauthorizer-signature={urlencoded signature}&hs-ticket={urlencoded ticket}` with `clientId` = the ticket's client ID. Browsers can't set WebSocket headers; IoT custom auth accepts query parameters.
2. **IoT verifies the signature** against the KMS public key registered on the authorizer (`signingDisabled: false`). Forged or tampered tickets are rejected by IoT and never invoke the Lambda.
3. `collabIotAuthorizer`:
   - parses the ticket and checks `v1`, `env`, `exp > now`, and that the MQTT client ID equals the ticket's client ID
   - **re-evaluates the matrix live** for every room in the ticket. The ticket proves who is asking and for what; it is **never** treated as proof of membership, so a revocation between issuance and connect still holds.
   - returns a policy with `iot:Connect` on its own client ID, `Subscribe/Receive` on authorized docs and its inbox, `Publish` on `u/p/a/q` for read-write rooms and `a/q` for read-only rooms (taking the narrower of the ticket mode and the live mode), and nothing on `e`
   - sets `refreshAfterInSeconds = 300` (backstop; IoT re-invokes the authorizer with the same ticket, so the live re-check runs again) and `disconnectAfterInSeconds = min(86400, exp - now)`
   - unauthorized rooms are left out of the policy
4. Before checking live access, the authorizer records every room in the signed ticket in **`CollabConnections`** (`clientId`, `docKey`, `sub`, `mode`, `jti`, `ttl`). Its returned IoT policy still includes only rooms authorized by the live check. This ordering ensures a concurrent access change can find an in-progress connection. On same-ticket refreshes, keep prior room rows and the highest mode until a new ticket ID replaces the connection's room set. An IoT lifecycle rule on `$aws/events/presence/disconnected/+` invokes `collabPresence` with a JSON event (no payload data); the handler deletes the rows, with TTL as a fallback.
5. A SUBACK reason code `0x87 Not authorized` for a doc makes the client emit `access-revoked` for it (see §4.5).

### 4.5 Immediate revocation

Every code path that removes access calls a shared **`revokeCollabAccess({sub?, docKey?})`**:

| Change | Hook |
| --- | --- |
| Section group removal or group deletion | Synchronously inside [groupManager.ts](../amplify/functions/section/groupManager.ts) after the `CollabGroupMembership` delete |
| Admin role changes | Same helper in the admin group-management path (`AdminRemoveUserFromGroup` permission in [backend.ts](../amplify/backend.ts)) |
| Unit `owner`/`readableGroups`/`writableGroups` change, CollaboratorAccess delete or downgrade, Grade owner/`instructorGroup`, HomeworkRoom `invitedUserIds`/status, Squad `members`, PracticeSession participants, UnitWord/QuestionUnit/UnitFile delete | DynamoDB Streams on those tables → `collabRevoker` λ |
| User disabled or deleted | Admin user-management path calls the helper with `sub` only (all docs) |

The admin user-management command uses the revoker's `forceSubs` option for
disable/delete operations, so still-valid membership rows cannot keep an
already-connected user authorized during the Cognito state change.

`revokeCollabAccess`:

1. Finds affected connections through strongly consistent `CollabConnectionLookup` base-table rows keyed by subject or document. Canonical and lookup rows are written and deleted atomically, so revocation does not depend on eventually consistent GSIs.
2. Re-evaluates the matrix for each one.
3. For every room that is no longer authorized, or downgraded from read-write to read-only, it publishes `control.revoked{docKey}` to the client's inbox, then calls **`DeleteConnection(clientId, cleanSession: true, preventWillMessage: true)`**.

On reconnect the client requests a fresh ticket. `collabSession` and the authorizer both drop the revoked room. On `revoked`, the client destroys the doc, clears its IndexedDB store, and the UI shows that access ended. For removals made through groupManager or admin actions, latency is the time of a few API calls (synchronous). Stream-driven changes add DynamoDB Streams delivery (typically under 1 s). `getCollabHistory` checks live too, so no new history URLs are issued after revocation.

**Residual exposure:** an S3 GET URL issued *before* revocation stays valid for at most 15 s. Bytes already on the device can't be recalled, although the client wipes them on `revoked`.

### 4.6 Sync protocol (no in-memory room server)

1. Load history from S3 in keyset-paginated pages (§5.4) and apply it over the IndexedDB snapshot. Persist the returned log cursor and server state vector atomically with a full IndexedDB snapshot; this allows reconnects to resume without skipping uncommitted local edits.
2. Subscribe to the doc wildcard and the inbox.
3. Publish `syncStep1(localSV, requestId)` on the shared `q` topic. Read-write peers that have been synced for ≥ 2 s wait 0–250 ms at random, then publish `syncStep2(requestId, update)` on that same `q` topic. Every requester ignores responses whose `requestId` does not match its own in-flight sync. Do not use MQTT 5 `responseTopic` or publish peer replies to private inboxes: clients cannot publish to another client's inbox. A requester accepts at most 3 replies; peers that see 3 replies stop answering. This fills the gap of up to about 5 s between a live edit and its `p` flush.
4. Flush the reconnect persistence diff on `p` (§4.3).
5. Emit `sync=true` after step 1 plus step 3, or after a 1.5 s timeout.
6. Awareness: publish full state on connect and every 15 s, relying on y-protocols' 30 s expiry. No Last Will is configured: one MQTT connection can own many documents, while one Will can target only one topic/payload.

Yjs updates are idempotent and commutative, so QoS 1 duplicates and reordering are safe.

## 5. S3 history (binary only)

### 5.1 Layout (backend-only prefix; no Amplify Storage client rule)

```
collab/{env}/{docType}/{docId}/log/{tsMs}-{clientId}-{uuid}.ybin   raw `p` payloads, written by the IoT Rule
collab/{env}/{docType}/{docId}/seg/{fromTs}-{toTs}.ybin             merged logs (Y.mergeUpdates)
collab/{env}/{docType}/{docId}/ckpt/{n}.ybin                        full state (Y.encodeStateAsUpdate)
collab/{env}/{docType}/{docId}/manifest.ybin                        lib0-encoded manifest
collab/{env}/{docType}/{docId}/quarantine/…                         invalid log objects
```

- **Rule:** `SELECT * FROM 'hs/{env}/d/+/+/p'`. S3 action key: `collab/{env}/${topic(4)}/${topic(5)}/log/${timestamp()}-${clientid()}-${newuuid()}.ybin`. The payload is written untouched; no SQL function touches it.
- **Manifest** (binary, lib0): `version`, `checkpoint {n, key, uptoTs}`, `segments[{key, fromTs, toTs}]`, `logWatermarkTs`, `stateVector: Uint8Array`, `quarantined[]`. Updated only with S3 conditional writes (`If-Match` ETag; `If-None-Match: *` on create).
- **History is never deleted.** Log, segment and checkpoint objects are immutable. A lifecycle rule moves them to Standard-IA after 30 days. Point-in-time restore replays the newest checkpoint with `uptoTs ≤ T` plus logs with `ts ≤ T`. This needs no `gc:false` and backs [BlockHistoryTimeline.tsx](../src/components/Workbook/BlockHistoryTimeline.tsx) and unit version history.
- Bucket: the existing Amplify storage bucket under a prefix with **no** `defineStorage` access rule, so client IAM roles can't read it. This bucket choice is resolved in §10.

### 5.2 `collabCompactor` Lambda

- Trigger: S3 `ObjectCreated` on `collab/*/log/` → SQS (the message is the S3 event JSON, keys only) → Lambda, with a batch window of 1–2 s and grouping by doc.
- Steps per doc:
  1. `GetObject` each log object (raw bytes) and validate it with `Y.decodeUpdate`. On failure, move it to `quarantine/` and publish `control.reset{docKey}` to the inbox of the client ID in the key; inbox subscribers ignore resets for other docs on the same connection.
  2. Merge the valid logs into a `seg/` object and update the manifest (conditional write; retry on conflict).
  3. After the manifest is committed and any required projection succeeds, publish `control.persisted{stateVector}` on `e` (binary `Publish`), including retries that have no newly merged update.
- Compaction: after 50 segments or 2 MB, write `ckpt/{n+1}`.
- **Projections** move here from client `SyncAdapter`, debounced per doc: `Grade.data` (with `_version`), unit draft JSON, ParsedContent. Client-side `SyncAdapter` persistence is deleted.

### 5.3 Bots and moderation

- `collabBot` runs from the same S3 events, filtered to `chat`/`ichat`. It replays the per-doc Y.Doc (manifest + segments + new logs), uses durable per-message idempotency, and streams with `@aws-sdk/client-iot-data-plane` `Publish({ payload: Uint8Array })` on `u`. Content deltas are written to the immutable S3 log before MQTT publication. The final completion marker is published before it is persisted, so a failed marker write leaves a durable streaming reply that a retry can resume by ID rather than duplicate. Routing is unchanged: `chat` → Kai, `ichat` → Sage.
- Trigger latency is the `p` flush plus the S3 event (about 2–6 s). To reduce it, the client publishes its `p` batch **immediately** when the local message contains `@kai`/`@sage`. If that's still too slow, add a Fargate MQTT subscriber in a later iteration.
- The compactor moderates new and edited chat messages. For flagged content it publishes the Yjs deletion update on `u`, then `control.retract` on `e`, and commits the deletion in the manifest segment while keeping raw S3 logs immutable. A moderation failure leaves the log uncommitted for retry. The bot independently moderates its triggering mention before calling the language model, so parallel S3 consumers cannot race a flagged message into a response.

### 5.4 Client history fetch (Amplify-authorized, bytes from S3)

- **`getCollabHistory(docType, docId, haveCheckpoint: Int, haveLogTs: Float, logCursor: String)`** is an Amplify Data custom query (`allow.authenticated()`; handler `collabHistory`). It:
  - evaluates the access matrix live for the caller's `sub` (and denies if the user can't read)
  - returns the manifest state vector and at most 1,000 raw log URLs per page, with `hasMoreLogs` and a validated S3-key `nextLogCursor`
  - presigns S3 GET URLs that expire in **15 s**; the client fetches each page's URLs before requesting the next page, then applies the binary updates
- The cursor and server state vector are committed with a compact Yjs snapshot in the same IndexedDB transaction. If a browser closes before that transaction commits, the old cursor remains and replay is idempotent.
- The GraphQL response contains URLs, booleans, strings, and integer state-vector bytes only; collaboration payload bytes remain in S3.
- The bucket uses Amplify Storage's CORS defaults, including GET for collaboration history and write methods used by browser uploads. The short-lived presigned URL is the authorization boundary for history, not the browser origin.
- No signed cookies, no CloudFront, and no Amplify Storage path rule.

### 5.5 Seeding and removing base64 fields (legacy-data tooling)

- Never seed by having clients regenerate Yjs from Lexical JSON: independent bootstraps produce different Yjs client IDs and duplicate content.
- The regular sandbox seed writes an initial Yjs checkpoint and manifest for each content-bearing sample Unit, using the same headless Lexical conversion and immutable S3 history format as the collaboration bootstrap. It uses the collaboration bucket and environment outputs; it does not scan existing records or invoke the migration Lambda.
- A bounded, resumable **`collabMigrate`** job reads each legacy `yjsSnapshot` value once (only in this migration path), plus existing S3 Yjs snapshots. If neither exists, it builds state from JSON. It writes checkpoint 1 and the manifest conditionally, and stores progress in S3. If this legacy-data tool is needed later, retain and reconcile its per-invocation counts and checksums.
- The client snapshot readers/writers and model `yjsSnapshot` fields have been removed from the current worktree. The migration handler remains available for legacy data, but per owner confirmation it must not be run as part of this sandbox deployment.

## 6. Infrastructure (CDK, inline in `amplify/backend.ts`)

- **KMS** asymmetric key (`RSA_2048`, `SIGN_VERIFY`) with alias `alias/hs-collab-ticket-{env}`. Only `collabSession` gets `kms:Sign`. Export the public key PEM (custom resource calling `kms:GetPublicKey`) into the authorizer.
- `CfnAuthorizer` `hsCollab`: `signingDisabled: false`, `tokenKeyName: "hs-ticket"`, `tokenSigningPublicKeys: { k1: <pem> }`, `status: ACTIVE`, plus `lambda:InvokeFunction` for `iot.amazonaws.com` scoped by `SourceArn`.
- **Key rotation:** create the new key and register it as `k2` alongside `k1`; switch `collabSession` to sign with it; remove `k1` once 15 min (the ticket TTL) have passed. No connection drops are required.

The backend supports a staged rotation with the synth-time variables
`AMPLIFY_COLLAB_ACTIVE_TICKET_KEY` (`k1` by default) and
`AMPLIFY_COLLAB_PREVIOUS_TICKET_KEY` (unset by default). Deploy in three
steps: first set the previous key to `k2` while keeping `k1` active; after
that deployment completes, switch active to `k2` and previous to `k1`; after
15 minutes, unset the previous key and deploy once more. Do not combine the
first two steps: the IoT authorizer must accept `k2` before the session
function starts signing with it. Both KMS keys are retained; removing a key
from the authorizer does not delete it.
- `AwsCustomResource` calling `iot:DescribeEndpoint` (`iot:Data-ATS`).
- `CfnTopicRule` **collabPersist** (`SELECT *` on `p` → S3 action; error action → CloudWatch Logs) with an IAM role limited to `s3:PutObject` on `collab/{env}/*/log/*`.
- `CfnTopicRule` **collabPresence** (`$aws/events/presence/disconnected/+` → `collabPresence` Lambda; the event is JSON and contains no collaboration payload).
- S3 event → separate SQS queues (+ DLQs) for `collabCompactor` and `collabBot`.
- DynamoDB tables `CollabConnections` and `CollabConnectionLookup` (atomic canonical/subject/document records, strongly consistent lookup reads, TTL; no GSI or data migration), `CollabGroupMembership`, `CollabTicketJti` (TTL; conditional ticket-use registration), and `CollabBotIdempotency` (TTL; conditional message claims). Streams enabled on the membership-bearing Amplify tables → `collabRevoker`.
- Functions:
  - `collabSession` (ticket issuance; `kms:Sign`)
  - `collabIotAuthorizer`
  - `collabHistory` (presign + read only on `collab/*`)
  - `collabCompactor`
  - `collabBot` (replays chat history, claims each mention in `CollabBotIdempotency`, publishes streamed Yjs updates to MQTT, and writes the final binary update directly to the S3 log)
  - `collabRevoker` (`iot:DeleteConnection`, `iot:Publish` on inboxes)
  - `collabPresence` (deletes `CollabConnections` rows after disconnect events)
  - `collabMigrate`
  - `collabGroupReconcile` (nightly)
- Data schema: add the `openCollabSession` mutation and the `getCollabHistory` query; remove the `yjsSnapshot` fields.
- Outputs: `custom.COLLAB_MQTT = { endpoint, authorizerName, region, env }`. Replace `getWebSocketUrl()` in [next.config.mjs](../next.config.mjs) with `NEXT_PUBLIC_COLLAB_MQTT_*`.
- The WebSocket API construct, handler, connection table, and `custom.WEBSOCKET_API` output have been removed in the current worktree.
- Alarms: authorizer errors and invalid-signature rejects (IoT `Connect.AuthNError`), `collabSession` KMS throttles, duplicate-`jti` connects (logged and alarmed without changing authorization), rule action errors, DLQ depth, IoT `PublishIn.Throttle` and `Connect.Throttle`, compactor conflict-retry rate.

## 7. Local development

- **Sa     ndbox-first** (`npx ampx sandbox`): the real broker, authorizer, rule→S3, and revocation. `env` = sandbox ID.
- **Offline/local:** run `npm run dev:mqtt` with `NEXT_PUBLIC_COLLAB_LOCAL_ENDPOINT` set to the HTTPS origin. The Aedes broker speaks MQTT 3.1.1 (production AWS IoT uses MQTT 5), issues runtime RSA-signed tickets, enforces an explicit room allowlist and read-only list, stores `p` updates in memory, and exposes `/session`, `/history`, and `/revoke`. It does not run the shared access matrix, a local compactor, or a bot worker. Supply `localhost.pem` and `localhost-key.pem` under `test/certificates/` or set `COLLAB_LOCAL_CERT_DIR`; do not commit generated keys.
- **Storybook:** in-memory MQTT connection-manager and history-client mocks are configured in [.storybook/main.ts](../.storybook/main.ts).

## 8. Testing

Unit tests are `.test.ts`/`.test.tsx`, per `vitest.config.ts`.

- Implemented focused unit coverage for binary framing/chunking, access and tickets, strongly consistent revocation lookups (including publish failure), paginated history and cursor resumption, compaction/retry/quarantine/moderation retraction, bot retries and moderation, migration seeding/cursors, and server-side projections.
- Aedes TCP integration coverage exercises signed-ticket authentication and three concurrent MQTT clients. Provider tests cover history-only late join, offline edits flushed after reconnect, 64 KB live flushes, immediate bot-mention persistence on send/edit, and revocation clearing local content.
- The local Aedes TCP and WSS/TLS tests passed in the current focused run. AWS IoT MQTT 5 properties, IoT Rule-to-S3 byte identity, deployed revocation latency, and browser E2E remain unverified and require an explicitly configured AWS sandbox. No migration is required for this sandbox deployment per owner confirmation. Do not run AWS validation against production.
- Keep coverage in the live test paths under `src/yjs/__tests__/` and `amplify/functions/**`; the removed WebSocket integration tests are not migration targets.

## 9. Delivery (single cutover release)

Ship the MQTT implementation in **one release**; no doc type keeps a WebSocket
path and no runtime dual-transport flag exists. The implementation is present,
but live AWS validation has not been performed. A sandbox is needed for those
checks; it is not a user-facing gentle cutover. No data migration is required
for this sandbox deployment per owner confirmation.

| Step | Work | Status / exit criteria |
| --- | --- | --- |
| 0. AWS IoT spike | Validate signed custom auth, binary rule→S3, MQTT 5 properties/limits, and `DeleteConnection`. | Not run; requires sandbox account access. |
| 1. Backend | KMS signer, authorizer, access/revocation, history, compactor, bot, and monitoring. | Code wired; synth/deploy and sandbox behavior remain unverified. |
| 2. Client and features | MQTT transport, codecs, hooks, Lexical provider, chat/bots, review/practice/workbook and projections. | Code present; focused tests passed as recorded in §2. AWS behavior remains unverified. |
| 3. Migration | No migration required for this sandbox deployment per owner confirmation. | Do not run `collabMigrate` as part of this sandbox deployment. |
| 4. Single release | Deploy MQTT-only stack and remove all legacy transport/snapshot paths. | Not run. No dual transport or gentle cutover is planned. |

**Rollback:** redeploy the previous release. Edits made after cutover remain in S3 history, but the old stack can't read them. Treat rollback as a last resort, and rehearse step 4 until it is clean.

## 10. Risks and open questions

1. **Credential encodings.** IoT mandates base64 for `x-amz-customauthorizer-signature`, and the Cognito JWT on the Amplify Data call is base64url by spec. Both are credentials and are scoped out of R2 (§1). The ticket itself is plain text.
2. **Ticket theft within its 15 min TTL.** A stolen ticket and signature can connect only as the bound client ID, which kicks the real tab, and only to rooms the user can still access live. Mitigations: TLS only; never log the query string; alarm on duplicate `jti`; shorten the TTL if needed. KMS `Sign` throughput limits are well above expected ticket volume; check them in phase 0.
3. **Sync-step-2 bursts in big section chats.** Mitigated by jitter and the 3-reply cap. If needed, add a compactor-backed responder that publishes to the inbox.
4. **Bot latency and retries.** The worker publishes streamed updates over MQTT and persists the final binary Yjs update directly to S3. A conditional DynamoDB lease suppresses concurrent/retried events; the TTL allows recovery after a failed invocation.
5. **S3 request cost.** About one PUT per active editor per 2 s, plus GETs for compaction. Model it in the spike against IoT messaging (metered in 5 KB increments) and current WebSocket costs.
6. **`CollabGroupMembership` drift from Cognito.** It's written in the same code path and reconciled nightly. Any new code that changes groups must use the shared helper; add a lint/grep guard for direct `AdminRemoveUserFromGroupCommand` use outside it.
7. **Resolved:** `PracticeSession.participantIds` is the participant source; read-only unit members receive live MQTT updates with subscribe/receive-only permissions.
8. **Resolved:** use the existing Amplify storage bucket under the `collab/` prefix. `defineStorage` has no rule for that prefix, so Cognito client roles cannot access collaboration history directly.

## 11. References

- AWS IoT Core quotas: https://docs.aws.amazon.com/general/latest/gr/iot-core.html
- IoT binary payloads in rules: https://docs.aws.amazon.com/iot/latest/developerguide/binary-payloads.html
- IoT custom authentication: https://docs.aws.amazon.com/iot/latest/developerguide/custom-auth.html
- IoT `DeleteConnection`: https://docs.aws.amazon.com/cli/latest/reference/iot-data/delete-connection.html
- MQTT 5 in IoT Core: https://docs.aws.amazon.com/iot/latest/developerguide/mqtt.html
- Amplify PubSub JSON-only: aws-amplify/amplify-js#4040
- Yjs document updates: https://docs.yjs.dev/api/document-updates
