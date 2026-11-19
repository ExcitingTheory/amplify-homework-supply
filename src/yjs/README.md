# Yjs collaboration

The Yjs client uses MQTT over WSS for live collaboration, immutable S3
collaboration history for durable updates, and IndexedDB for local offline
state. The production broker is AWS IoT Core. The old `y-websocket` transport,
client `SyncAdapter` persistence, and model `yjsSnapshot` fields have been
removed.

## Client usage

Create a provider with a document name and the authorized collaboration key:

```typescript
import { useYjsProvider } from "@/yjs/hooks";

const { provider, isConnected, isSynced } = useYjsProvider({
  docName: `unit-${unitId}`,
  collabDocKey: `unit:${unitId}`,
  connect: true,
  persistence: true,
});
```

`collabDocKey` is `{docType}:{docId}`. Supported types are validated by the
shared collaboration ticket/access code. The provider owns its `Y.Doc`,
awareness state, MQTT lifecycle, IndexedDB persistence, and connection status.
Use the existing provider hooks instead of opening a second connection for the
same document.

The MQTT connection manager obtains a short-lived signed session ticket,
loads the authorized S3 history, and then syncs with connected peers. Local
updates are persisted through the MQTT `p` channel; the compactor writes
immutable history and projects supported document state to application models.
Clients must not read or write collaboration history directly.

The history client decodes MQTT-framed raw logs and reassembles chunked updates
before applying them alongside checkpoints and segments. Its persisted state
vector comes from the downloaded updates, not a separately fetched mutable
manifest. A missing object or expired signed URL triggers one fresh history
query; persistent download and decoding failures remain connection errors.

Collaboration shares the Amplify Storage bucket. Preserve Amplify's generated
CORS rules, including upload methods and exposed response headers; a read-only
collaboration override breaks browser draft uploads. Bucket CORS changes require
a sandbox/backend deployment before they affect browser requests.

## Lexical editor

Lexical collaboration uses the shared `root` Yjs type through the
`@lexical/yjs` binding in `CollaborationPlugin`. Do not treat
`provider.getText("editorContent")` as Lexical content. Unit drafts are
projected from the Lexical root by the server-side compactor.

The compactor's GraphQL query/mutation access is granted at schema level in
`amplify/data/resource.ts`; Amplify does not support `allow.resource()` on
individual models or fields. Owner and group rules remain model-specific.

## Workbook persistence

Workbook blocks, feedback, and comments live in the workbook Y.Doc. The
compactor projects workbook data to the Grade model; the client provider does
not dispatch a GraphQL save event. Grade data is still loaded as initial
content when creating a workbook provider.

## Local MQTT broker

For local development, set `NEXT_PUBLIC_COLLAB_LOCAL_ENDPOINT` to the HTTPS
origin of the local broker and run `npm run dev:mqtt` in a separate terminal.
The broker uses `COLLAB_LOCAL_PORT` (default `3001`), optional room allowlists,
and a TLS certificate/key pair named `localhost.pem` and
`localhost-key.pem`. Put the certificates in `test/certificates/` or point
`COLLAB_LOCAL_CERT_DIR` at their directory. Do not commit generated local keys.

The local session endpoint creates a temporary RSA key pair and signs the
same ticket shape used by the production client. The local Aedes broker
supports MQTT 3.1.1, so the local client deliberately uses that protocol
version. Production AWS IoT connections use MQTT 5; local Aedes tests do not
validate MQTT 5 properties or AWS IoT authorization behavior. Use an AWS
sandbox for those checks.

The broker stores `p` messages in memory and serves them from its local
history endpoint. It is a development aid, not a durable substitute for S3.

## Storybook and tests

Storybook uses in-memory MQTT manager and history-client mocks under
`.storybook/__mocks__/`. Focused collaboration tests are under
`src/yjs/__tests__/` and `amplify/functions/shared/`; the unit test command is
`npm run test:unit -- <test-path>`.
