import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  decodeCollabFrame,
  encodeChunkFrames,
  encodeSyncUpdate,
} from "../../../src/yjs/mqttCodec";
import {
  CollabRetryLaterError,
  CollabWriteConflictError,
  COMPACTION_SEGMENT_LIMIT,
  compactCollabDoc,
  groupCollabLogKeys,
  loadCollabManifest,
  projectCollabManifest,
  type CollabObjectStore,
  type CollabPublisher,
} from "./collabCompactor";
import {
  collabKeys,
  decodeCollabManifest,
  encodeCollabManifest,
  emptyCollabManifest,
  parseCollabLogKey,
  replayCollabHistory,
  type CollabDocLocation,
} from "./collabStorage";
import {
  COLLAB_HISTORY_MAX_LOGS,
  getCollabHistory,
} from "./collabHistory";
import { handleCollabPresenceEvent } from "./collabPresence";
import type { CollabAccessRepository } from "./collabAccess";

const location: CollabDocLocation = { env: "sandbox-1", docType: "unit", docId: "u1" };
const CLIENT = "sub-1.tab";
let uuidCounter = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, "0")}`;

class MemoryStore implements CollabObjectStore {
  objects = new Map<string, { body: Uint8Array; etag: string }>();
  conflictsBeforeManifestWrite = 0;
  private version = 0;

  async get(key: string) {
    return this.objects.get(key) ?? null;
  }

  async put(
    key: string,
    body: Uint8Array,
    condition: { ifMatch: string } | { ifNoneMatch: true },
  ) {
    const existing = this.objects.get(key);
    if (key.endsWith("manifest.ybin") && this.conflictsBeforeManifestWrite > 0) {
      this.conflictsBeforeManifestWrite -= 1;
      throw new CollabWriteConflictError();
    }
    if ("ifNoneMatch" in condition ? existing : existing?.etag !== condition.ifMatch) {
      throw new CollabWriteConflictError();
    }
    this.objects.set(key, { body, etag: `"${++this.version}"` });
  }

  async *listKeys(prefix: string, startAfter?: string) {
    for (const key of [...this.objects.keys()].sort()) {
      if (key.startsWith(prefix) && (!startAfter || key > startAfter)) yield key;
    }
  }

  async move(fromKey: string, toKey: string) {
    const object = this.objects.get(fromKey);
    if (!object) throw new Error("missing");
    this.objects.set(toKey, object);
    this.objects.delete(fromKey);
  }
}

class MemoryPublisher implements CollabPublisher {
  messages: Array<{ topic: string; payload: Uint8Array }> = [];
  async publish(topic: string, payload: Uint8Array) {
    this.messages.push({ topic, payload });
  }
}

function logKey(timestampMs: number, clientId = CLIENT) {
  return `collab/${location.env}/${location.docType}/${location.docId}/log/${timestampMs}-${clientId}-${uuid()}.ybin`;
}

function textUpdate(text: string, clientID: number) {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  doc.getText("t").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

function textOf(update: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc.getText("t").toString();
}

async function putLog(store: MemoryStore, timestampMs: number, body: Uint8Array) {
  const key = logKey(timestampMs);
  await store.put(key, body, { ifNoneMatch: true });
  return parseCollabLogKey(key)!;
}

function dependencies(store: MemoryStore, publisher = new MemoryPublisher()) {
  return {
    store,
    publisher,
    moderateChatMessage: async () => false,
    createId: uuid,
    wait: async () => {},
    now: () => 1_700_000_100_000,
  };
}

describe("collab storage keys and manifest", () => {
  it("parses IoT rule log keys whose client IDs contain hyphens", () => {
    const parsed = parseCollabLogKey(
      "collab/env-a/word/w.1/log/1700000000000-abc-def.n-1-12345678-1234-4123-8123-123456789abc.ybin",
    );
    expect(parsed).toMatchObject({
      env: "env-a",
      docType: "word",
      docId: "w.1",
      timestampMs: 1_700_000_000_000,
      clientId: "abc-def.n-1",
      uuid: "12345678-1234-4123-8123-123456789abc",
    });
    expect(parseCollabLogKey("collab/env-a/word/w.1/seg/x.ybin")).toBeNull();
  });

  it("round-trips the binary manifest", () => {
    const manifest = {
      ...emptyCollabManifest(),
      checkpoint: { n: 2, key: "ckpt/2", uptoTs: 10 },
      checkpoints: [{ n: 2, key: "ckpt/2", uptoTs: 10 }],
      segments: [{ key: "seg/a", fromTs: 11, toTs: 12, bytes: 40 }],
      logWatermarkTs: 12,
      stateVector: Y.encodeStateVectorFromUpdate(textUpdate("a", 7)),
      quarantined: ["log/x"],
    };
    expect(decodeCollabManifest(encodeCollabManifest(manifest))).toEqual(manifest);
  });
});

describe("compactCollabDoc", () => {
  it("merges logs into a segment, updates the manifest, and publishes persisted", async () => {
    const store = new MemoryStore();
    const publisher = new MemoryPublisher();
    const logs = [
      await putLog(store, 1_700_000_000_001, encodeSyncUpdate(textUpdate("a", 1))),
      await putLog(store, 1_700_000_000_002, encodeSyncUpdate(textUpdate("b", 2))),
    ];

    const result = await compactCollabDoc(location, logs, dependencies(store, publisher));

    expect(result.merged).toBe(2);
    const { manifest } = await loadCollabManifest(store, location);
    expect(manifest.segments).toHaveLength(1);
    expect(manifest.logWatermarkTs).toBe(1_700_000_000_002);
    expect(Y.decodeStateVector(manifest.stateVector)).toEqual(
      new Map([
        [1, 1],
        [2, 1],
      ]),
    );
    const segment = await store.get(manifest.segments[0].key);
    expect(textOf(segment!.body).split("").sort().join("")).toBe("ab");
    expect(publisher.messages[0].topic).toBe("hs/sandbox-1/d/unit/u1/e");
    expect(decodeCollabFrame(publisher.messages[0].payload)).toEqual({
      type: "control",
      message: { kind: "persisted", stateVector: manifest.stateVector },
    });
  });

  it("retries the manifest write after a conditional-write conflict", async () => {
    const store = new MemoryStore();
    store.conflictsBeforeManifestWrite = 2;
    const logs = [await putLog(store, 1_700_000_000_001, encodeSyncUpdate(textUpdate("a", 1)))];

    await compactCollabDoc(location, logs, dependencies(store));

    expect((await loadCollabManifest(store, location)).manifest.segments).toHaveLength(1);
  });

  it("durably retracts moderated chat messages and publishes the live deletion", async () => {
    const store = new MemoryStore();
    const publisher = new MemoryPublisher();
    const chatLocation: CollabDocLocation = {
      env: location.env,
      docType: "chat",
      docId: "section-1",
    };
    const source = new Y.Doc();
    source.getMap("topics").set("topic-1", { name: "Fractions" });
    source.getArray("thread-topic-1").push([
      {
        id: "message-1",
        authorId: "student-1",
        content: "flagged text",
      },
    ]);
    const key =
      `collab/${chatLocation.env}/chat/${chatLocation.docId}/log/` +
      `1700000000001-${CLIENT}-${uuid()}.ybin`;
    await store.put(key, encodeSyncUpdate(Y.encodeStateAsUpdate(source)), {
      ifNoneMatch: true,
    });
    source.destroy();
    const log = parseCollabLogKey(key);
    if (!log) throw new Error("Expected a valid chat log key");

    const moderateChatMessage = async (content: string) => content === "flagged text";
    const result = await compactCollabDoc(chatLocation, [log], {
      ...dependencies(store, publisher),
      moderateChatMessage,
    });

    expect(result.retractedMessageIds).toEqual(["message-1"]);
    expect(
      publisher.messages.some(
        ({ topic }) => topic === "hs/sandbox-1/d/chat/section-1/u",
      ),
    ).toBe(true);
    expect(
      publisher.messages
        .filter(({ topic }) => topic === "hs/sandbox-1/d/chat/section-1/e")
        .map(({ payload }) => decodeCollabFrame(payload))
        .some(
          (frame) =>
            frame.type === "control" &&
            frame.message.kind === "retract" &&
            frame.message.messageId === "message-1",
        ),
    ).toBe(true);

    const { manifest } = await loadCollabManifest(store, chatLocation);
    const replay = new Y.Doc();
    for (const segment of manifest.segments) {
      const object = await store.get(segment.key);
      if (!object) throw new Error("Expected the moderated segment");
      Y.applyUpdate(replay, object.body);
    }
    expect(replay.getArray("thread-topic-1").length).toBe(0);
    replay.destroy();
  });

  it("does not commit chat updates when moderation fails", async () => {
    const store = new MemoryStore();
    const publisher = new MemoryPublisher();
    const chatLocation: CollabDocLocation = {
      env: location.env,
      docType: "chat",
      docId: "section-1",
    };
    const source = new Y.Doc();
    source.getMap("topics").set("topic-1", { name: "Fractions" });
    source.getArray("thread-topic-1").push([
      { id: "message-1", authorId: "student-1", content: "message" },
    ]);
    const key =
      `collab/${chatLocation.env}/chat/${chatLocation.docId}/log/` +
      `1700000000001-${CLIENT}-${uuid()}.ybin`;
    await store.put(key, encodeSyncUpdate(Y.encodeStateAsUpdate(source)), {
      ifNoneMatch: true,
    });
    source.destroy();
    const log = parseCollabLogKey(key);
    if (!log) throw new Error("Expected a valid chat log key");

    await expect(
      compactCollabDoc(chatLocation, [log], {
        ...dependencies(store, publisher),
        moderateChatMessage: async () => {
          throw new Error("moderation unavailable");
        },
      }),
    ).rejects.toThrow("moderation unavailable");

    expect(store.objects.has(key)).toBe(true);
    expect(
      [...store.objects.keys()].some((objectKey) =>
        objectKey.endsWith("manifest.ybin"),
      ),
    ).toBe(false);
    expect(publisher.messages).toHaveLength(0);
  });

  it("runs projections against the committed manifest state", async () => {
    const store = new MemoryStore();
    const log = await putLog(
      store,
      1_700_000_000_001,
      encodeSyncUpdate(textUpdate("projected", 4)),
    );
    let projectedText = "";
    let manifestWasCommitted = false;

    await compactCollabDoc(location, [log], {
      ...dependencies(store),
      project: {
        docTypes: ["unit"],
        run: async (projectedLocation, doc) => {
          projectedText = doc.getText("t").toString();
          manifestWasCommitted = Boolean(
            await store.get(collabKeys.manifest(projectedLocation)),
          );
        },
      },
    });

    expect(projectedText).toBe("projected");
    expect(manifestWasCommitted).toBe(true);
  });

  it("retries a failed projection without adding the same log twice", async () => {
    const store = new MemoryStore();
    const publisher = new MemoryPublisher();
    const log = await putLog(
      store,
      1_700_000_000_001,
      encodeSyncUpdate(textUpdate("projected", 4)),
    );
    let attempts = 0;
    const dependenciesWithProjection = {
      ...dependencies(store, publisher),
      project: {
        docTypes: ["unit"] as const,
        run: async (_location: CollabDocLocation, doc: Y.Doc) => {
          attempts += 1;
          expect(doc.getText("t").toString()).toBe("projected");
          if (attempts === 1) throw new Error("temporary projection failure");
        },
      },
    };

    await expect(
      compactCollabDoc(location, [log], dependenciesWithProjection),
    ).rejects.toThrow("temporary projection failure");
    expect(publisher.messages).toHaveLength(0);

    const { manifest } = await loadCollabManifest(store, location);
    let publishProjection = "";
    expect(
      await projectCollabManifest(
        location,
        manifest,
        store,
        async (_location, doc) => {
          publishProjection = doc.getText("t").toString();
        },
      ),
    ).toBe(true);
    expect(publishProjection).toBe("projected");

    const retry = await compactCollabDoc(
      location,
      [log],
      dependenciesWithProjection,
    );

    expect(retry.merged).toBe(0);
    expect(attempts).toBe(2);
    const retriedManifest = (await loadCollabManifest(store, location)).manifest;
    expect(retriedManifest.segments).toHaveLength(1);
    expect(publisher.messages).toHaveLength(1);
    expect(decodeCollabFrame(publisher.messages[0].payload)).toEqual({
      type: "control",
      message: {
        kind: "persisted",
        stateVector: retriedManifest.stateVector,
      },
    });
  });

  it("does not project an empty manifest over a legacy draft", async () => {
    const store = new MemoryStore();
    const { manifest } = await loadCollabManifest(store, location);
    let projectCalls = 0;

    expect(
      await projectCollabManifest(
        location,
        manifest,
        store,
        async () => {
          projectCalls += 1;
        },
      ),
    ).toBe(false);
    expect(projectCalls).toBe(0);
  });

  async function expectLateLogCompacted(timestampMs: number) {
    const store = new MemoryStore();
    const first = await putLog(
      store,
      1_700_000_000_001,
      encodeSyncUpdate(textUpdate("a", 1)),
    );
    await compactCollabDoc(location, [first], dependencies(store));

    const late = await putLog(
      store,
      timestampMs,
      encodeSyncUpdate(textUpdate("b", 2)),
    );
    const result = await compactCollabDoc(location, [late], dependencies(store));

    expect(result.merged).toBe(1);
    const { manifest } = await loadCollabManifest(store, location);
    expect(manifest.segments).toHaveLength(2);
    expect(textOf((await store.get(manifest.segments[1].key))!.body)).toBe("b");
    const state = new Y.Doc();
    for (const segment of manifest.segments) {
      Y.applyUpdate(state, (await store.get(segment.key))!.body);
    }
    expect(state.getText("t").toString().split("").sort()).toEqual(["a", "b"]);
    state.destroy();
  }

  it("compacts a late log with the same millisecond timestamp", async () => {
    await expectLateLogCompacted(1_700_000_000_001);
  });

  it("compacts a late log with an earlier timestamp", async () => {
    await expectLateLogCompacted(1_700_000_000_000);
  });

  it("does not advance the manifest state vector past missing Yjs dependencies", async () => {
    const store = new MemoryStore();
    const source = new Y.Doc();
    source.clientID = 17;
    source.getText("t").insert(0, "a");
    const firstUpdate = Y.encodeStateAsUpdate(source);
    const firstStateVector = Y.encodeStateVector(source);
    source.getText("t").insert(1, "b");
    const dependentUpdate = Y.encodeStateAsUpdate(source, firstStateVector);
    source.destroy();

    const dependentLog = await putLog(
      store,
      1_700_000_000_002,
      encodeSyncUpdate(dependentUpdate),
    );
    await compactCollabDoc(location, [dependentLog], dependencies(store));
    expect(
      Y.decodeStateVector((await loadCollabManifest(store, location)).manifest.stateVector),
    ).toEqual(new Map());

    const firstLog = await putLog(
      store,
      1_700_000_000_001,
      encodeSyncUpdate(firstUpdate),
    );
    await compactCollabDoc(location, [firstLog], dependencies(store));
    const { manifest } = await loadCollabManifest(store, location);
    const state = new Y.Doc();
    for (const segment of manifest.segments) {
      Y.applyUpdate(state, (await store.get(segment.key))!.body);
    }
    expect(state.getText("t").toString()).toBe("ab");
    expect(manifest.stateVector).toEqual(Y.encodeStateVector(state));
    state.destroy();
  });

  it("quarantines invalid logs and resets the publishing client", async () => {
    const store = new MemoryStore();
    const publisher = new MemoryPublisher();
    const bad = await putLog(store, 1_700_000_000_001, new Uint8Array([0, 2, 5, 1, 2]));

    const result = await compactCollabDoc(location, [bad], dependencies(store, publisher));

    expect(result.quarantined).toBe(1);
    expect(store.objects.has(bad.key)).toBe(false);
    expect(store.objects.has(collabKeys.quarantine(location, bad.key))).toBe(true);
    expect((await loadCollabManifest(store, location)).manifest.quarantined).toEqual([bad.key]);
    expect(publisher.messages[0].topic).toBe(`hs/sandbox-1/c/${CLIENT}/i`);
    expect(decodeCollabFrame(publisher.messages[0].payload)).toMatchObject({
      type: "control",
      message: {
        kind: "reset",
        docKey: `${location.docType}:${location.docId}`,
      },
    });
  });

  it("reassembles chunked persist batches across log objects", async () => {
    const store = new MemoryStore();
    const big = textUpdate("x".repeat(300 * 1024), 9);
    const frames = encodeChunkFrames("m1", encodeSyncUpdate(big));
    expect(frames.length).toBeGreaterThan(2);
    const logs = [];
    for (const [index, frame] of frames.entries()) {
      logs.push(await putLog(store, 1_700_000_000_000 + index, frame));
    }

    // Only the first chunk's event arrives in this batch; siblings are listed.
    const result = await compactCollabDoc(location, [logs[0]], dependencies(store));

    expect(result.merged).toBe(1);
    const { manifest } = await loadCollabManifest(store, location);
    expect(textOf((await store.get(manifest.segments[0].key))!.body)).toHaveLength(300 * 1024);
  });

  it("asks for a retry while chunks are still arriving", async () => {
    const store = new MemoryStore();
    const frames = encodeChunkFrames("m1", encodeSyncUpdate(textUpdate("y".repeat(200 * 1024), 3)));
    const first = await putLog(store, 1_700_000_090_000, frames[0]);

    await expect(compactCollabDoc(location, [first], dependencies(store))).rejects.toBeInstanceOf(
      CollabRetryLaterError,
    );
  });

  it("writes a checkpoint after the segment limit and supports point-in-time replay", async () => {
    const store = new MemoryStore();
    const replayLogs: Array<{ timestampMs: number; update: Uint8Array }> = [];
    const doc = new Y.Doc();
    doc.clientID = 4;
    let lastResult;
    for (let index = 0; index < COMPACTION_SEGMENT_LIMIT; index++) {
      const before = Y.encodeStateVector(doc);
      doc.getText("t").insert(doc.getText("t").length, String(index % 10));
      const update = Y.encodeStateAsUpdate(doc, before);
      const timestampMs = 1_700_000_000_000 + index;
      replayLogs.push({ timestampMs, update });
      lastResult = await compactCollabDoc(
        location,
        [await putLog(store, timestampMs, encodeSyncUpdate(update))],
        dependencies(store),
      );
    }

    const { manifest } = await loadCollabManifest(store, location);
    expect(lastResult?.checkpointKey).toBe(manifest.checkpoint?.key);
    expect(manifest.checkpoint?.n).toBe(1);
    expect(manifest.segments).toEqual([]);
    const checkpoint = await store.get(manifest.checkpoint!.key);
    expect(textOf(checkpoint!.body)).toBe(doc.getText("t").toString());

    const atFive = replayCollabHistory(null, replayLogs, 1_700_000_000_004);
    expect(textOf(atFive)).toBe("01234");
  });
});

describe("groupCollabLogKeys", () => {
  it("groups log keys by document and ignores other objects", () => {
    const a = logKey(1);
    const groups = groupCollabLogKeys([a, a, "collab/sandbox-1/unit/u1/manifest.ybin"]);
    expect([...groups.values()].map((logs) => logs.length)).toEqual([1]);
  });
});

describe("getCollabHistory", () => {
  const repository = (allowed: boolean) =>
    ({
      getUnit: async () => (allowed ? { owner: "sub-1" } : { owner: "someone-else" }),
      listCollaboratorsForUnit: async () => [],
    }) as unknown as CollabAccessRepository;

  async function seededStore() {
    const store = new MemoryStore();
    await compactCollabDoc(
      location,
      [await putLog(store, 1_700_000_000_001, encodeSyncUpdate(textUpdate("a", 1)))],
      dependencies(store),
    );
    await putLog(store, 1_700_000_000_500, encodeSyncUpdate(textUpdate("b", 2)));
    return store;
  }

  function historyDependencies(store: MemoryStore, allowed = true) {
    return {
      repository: repository(allowed),
      groupsForSub: async () => [],
      getObject: async (key: string) => (await store.get(key))?.body ?? null,
      listKeys: (prefix: string, startAfter?: string) => store.listKeys(prefix, startAfter),
      presign: async (key: string, ttl: number) => `https://s3.test/${key}?ttl=${ttl}`,
      environment: location.env,
      now: () => 1_000,
    };
  }

  it("returns 15-second URLs for the manifest, segments, and recent logs", async () => {
    const store = await seededStore();
    const result = await getCollabHistory(
      { docType: "unit", docId: "u1" },
      { sub: "sub-1", liveGroups: [] },
      historyDependencies(store),
    );

    expect(result.manifestUrl).toContain("manifest.ybin?ttl=15");
    expect(result.checkpointUrl).toBeNull();
    expect(result.segmentUrls).toHaveLength(1);
    expect(result.logUrls.some((url) => url.includes("1700000000500-"))).toBe(true);
    expect(result.expiresAt).toBe(16_000);
  });

  it("returns the initial migration checkpoint when the client has none", async () => {
    const store = new MemoryStore();
    const checkpointKey = collabKeys.checkpoint(location, 1, uuid());
    const checkpoint = textUpdate("seeded", 30);
    await store.put(checkpointKey, checkpoint, { ifNoneMatch: true });
    const initialManifest = {
      ...emptyCollabManifest(),
      checkpoint: { n: 1, key: checkpointKey, uptoTs: 0 },
      checkpoints: [{ n: 1, key: checkpointKey, uptoTs: 0 }],
      stateVector: Y.encodeStateVectorFromUpdate(checkpoint),
    };
    await store.put(
      collabKeys.manifest(location),
      encodeCollabManifest(initialManifest),
      { ifNoneMatch: true },
    );

    const result = await getCollabHistory(
      { docType: "unit", docId: "u1", haveCheckpoint: 0, haveLogTs: 0 },
      { sub: "sub-1", liveGroups: [] },
      historyDependencies(store),
    );

    expect(result.checkpointUrl).toContain(`${checkpointKey}?ttl=15`);
  });

  it("paginates log keys and resumes strictly after the returned cursor", async () => {
    const store = new MemoryStore();
    const keys = Array.from({ length: COLLAB_HISTORY_MAX_LOGS + 1 }, (_, index) =>
      logKey(1_700_000_000_000 + index),
    );
    for (const key of keys) {
      store.objects.set(key, { body: new Uint8Array(), etag: "" });
    }

    const firstPage = await getCollabHistory(
      { docType: "unit", docId: "u1" },
      { sub: "sub-1", liveGroups: [] },
      historyDependencies(store),
    );
    expect(firstPage.logUrls).toHaveLength(COLLAB_HISTORY_MAX_LOGS);
    expect(firstPage.hasMoreLogs).toBe(true);
    expect(firstPage.nextLogCursor).toBe(keys[COLLAB_HISTORY_MAX_LOGS - 1]);

    const secondPage = await getCollabHistory(
      {
        docType: "unit",
        docId: "u1",
        logCursor: firstPage.nextLogCursor,
      },
      { sub: "sub-1", liveGroups: [] },
      historyDependencies(store),
    );
    expect(secondPage.logUrls).toHaveLength(1);
    expect(secondPage.hasMoreLogs).toBe(false);
    expect(secondPage.nextLogCursor).toBe(keys[COLLAB_HISTORY_MAX_LOGS]);
    expect(secondPage.checkpointUrl).toBeNull();
    expect(secondPage.segmentUrls).toEqual([]);
  });

  it("rejects a log cursor from another document", async () => {
    const store = new MemoryStore();
    const cursor = logKey(1_700_000_000_000).replace("/unit/u1/", "/unit/u2/");
    await expect(
      getCollabHistory(
        { docType: "unit", docId: "u1", logCursor: cursor },
        { sub: "sub-1", liveGroups: [] },
        historyDependencies(store),
      ),
    ).rejects.toThrow("logCursor does not belong to this collaboration document");
  });

  it("denies callers without live access", async () => {
    const store = await seededStore();
    await expect(
      getCollabHistory(
        { docType: "unit", docId: "u1" },
        { sub: "sub-1", liveGroups: [] },
        historyDependencies(store, false),
      ),
    ).rejects.toThrow("Not authorized");
  });
});

describe("handleCollabPresenceEvent", () => {
  it("ignores DUPLICATE_CLIENTID disconnects and removes other disconnects", async () => {
    const calls: Array<[string, number]> = [];
    const store = {
      removeDisconnectedClient: async (clientId: string, at: number) => {
        calls.push([clientId, at]);
        return 1;
      },
    };

    await handleCollabPresenceEvent(
      { eventType: "disconnected", clientId: "c", timestamp: 5, disconnectReason: "DUPLICATE_CLIENTID" },
      store,
    );
    await handleCollabPresenceEvent(
      { eventType: "disconnected", clientId: "c", timestamp: 6, disconnectReason: "CLIENT_INITIATED_DISCONNECT" },
      store,
    );

    expect(calls).toEqual([["c", 6]]);
  });
});
