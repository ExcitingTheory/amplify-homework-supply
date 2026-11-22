import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { loadCollabHistory } from "../collabHistoryClient";
import { encodeChunkFrame, encodeSyncUpdate } from "../mqttCodec";

const mocks = vi.hoisted(() => ({
  getHistory: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
}));

vi.mock("../../utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    queries: { getCollabHistory: mocks.getHistory },
  }),
}));

function history(overrides = {}) {
  return {
    data: {
      manifestUrl: "https://history.test/manifest",
      checkpointUrl: null,
      segmentUrls: [],
      logUrls: [],
      stateVector: [0],
      nextLogCursor: null,
      hasMoreLogs: false,
      expiresAt: Date.now() + 60_000,
      ...overrides,
    },
  };
}

function binary(bytes: Uint8Array): Response {
  return new Response(Uint8Array.from(bytes).buffer);
}

describe("loadCollabHistory", () => {
  let doc: Y.Doc;

  beforeEach(() => {
    doc = new Y.Doc();
    mocks.getHistory.mockReset().mockResolvedValue(history());
    mocks.fetch.mockReset();
    vi.stubGlobal("fetch", mocks.fetch);
    vi.stubEnv("NEXT_PUBLIC_COLLAB_LOCAL_ENDPOINT", undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {}).mockClear();
  });

  afterEach(() => {
    doc.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("replays checkpoints, segments, framed logs and out-of-order chunks without fetching the mutable manifest", async () => {
    const updates: Uint8Array[] = [];
    doc.on("update", (update: Uint8Array) => updates.push(update));
    for (const text of ["checkpoint ", "segment ", "log ", "chunked"]) {
      doc.getText("body").insert(doc.getText("body").length, text);
    }
    const chunked = encodeSyncUpdate(updates[3]);
    const split = Math.floor(chunked.length / 2);
    mocks.getHistory.mockResolvedValue(history({
      checkpointUrl: "https://history.test/checkpoint",
      segmentUrls: ["https://history.test/segment"],
      logUrls: [
        "https://history.test/log",
        "https://history.test/chunk-1",
        "https://history.test/chunk-0",
      ],
    }));
    const files = new Map([
      ["https://history.test/checkpoint", updates[0]],
      ["https://history.test/segment", updates[1]],
      ["https://history.test/log", encodeSyncUpdate(updates[2])],
      ["https://history.test/chunk-1",
        encodeChunkFrame("message-1", 1, 2, chunked.slice(split))],
      ["https://history.test/chunk-0",
        encodeChunkFrame("message-1", 0, 2, chunked.slice(0, split))],
    ]);
    mocks.fetch.mockImplementation(async (url) => {
      const bytes = files.get(String(url));
      if (!bytes) throw new Error("Unexpected history URL");
      return binary(bytes);
    });

    const result = await loadCollabHistory("unit:unit-1");
    const restored = new Y.Doc();
    try {
      for (const update of result.updates) Y.applyUpdate(restored, update);
      expect(restored.getText("body").toString()).toBe(
        "checkpoint segment log chunked",
      );
      expect(result.stateVector).toEqual(Y.encodeStateVector(restored));
      expect(result.stateVector).toEqual(Y.encodeStateVector(doc));
      expect(mocks.fetch).toHaveBeenCalledTimes(5);
      expect(mocks.fetch).not.toHaveBeenCalledWith(
        "https://history.test/manifest",
      );
    } finally {
      restored.destroy();
    }
  });

  it("returns an empty snapshot for a new document without stored objects", async () => {
    const result = await loadCollabHistory("unit:unit-1");
    expect(result).toEqual({
      updates: [],
      stateVector: Y.encodeStateVector(doc),
      logCursor: null,
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("loads every history page and returns the last applied log cursor", async () => {
    const updates: Uint8Array[] = [];
    doc.on("update", (update: Uint8Array) => updates.push(update));
    doc.getText("body").insert(0, "first");
    doc.getText("body").insert(5, " second");
    const files = new Map([
      ["https://history.test/page-1", encodeSyncUpdate(updates[0])],
      ["https://history.test/page-2", encodeSyncUpdate(updates[1])],
    ]);
    mocks.getHistory
      .mockResolvedValueOnce(history({
        logUrls: ["https://history.test/page-1"],
        nextLogCursor: "cursor-1",
        hasMoreLogs: true,
      }))
      .mockResolvedValueOnce(history({
        logUrls: ["https://history.test/page-2"],
        nextLogCursor: "cursor-2",
      }));
    mocks.fetch.mockImplementation(async (url) => {
      const bytes = files.get(String(url));
      if (!bytes) throw new Error("Unexpected history URL");
      return binary(bytes);
    });

    const result = await loadCollabHistory("unit:unit-1");
    const restored = new Y.Doc();
    try {
      for (const update of result.updates) Y.applyUpdate(restored, update);
      expect(restored.getText("body").toString()).toBe("first second");
      expect(result.logCursor).toBe("cursor-2");
      expect(result.stateVector).toEqual(Y.encodeStateVector(doc));
      expect(mocks.getHistory).toHaveBeenNthCalledWith(1, {
        docType: "unit", docId: "unit-1", haveCheckpoint: 0, haveLogTs: 0,
      });
      expect(mocks.getHistory).toHaveBeenNthCalledWith(2, {
        docType: "unit", docId: "unit-1", logCursor: "cursor-1",
      });
    } finally {
      restored.destroy();
    }
  });

  it("resumes from persisted cursor and merges its state vector", async () => {
    const persisted = new Y.Doc();
    persisted.clientID = 123;
    persisted.getText("body").insert(0, "persisted");
    const stateVector = Y.encodeStateVector(persisted);
    persisted.destroy();
    mocks.getHistory.mockResolvedValue(history({
      nextLogCursor: "cursor-1",
    }));

    const result = await loadCollabHistory("unit:unit-1", {
      logCursor: "cursor-0",
      stateVector,
    });

    expect(result.logCursor).toBe("cursor-1");
    expect(Y.decodeStateVector(result.stateVector).get(123)).toBe(9);
    expect(mocks.getHistory).toHaveBeenCalledWith({
      docType: "unit", docId: "unit-1", logCursor: "cursor-0",
    });
  });

  it.each([404, 403])("refreshes the entire snapshot after a missing or expired download (%s)", async (status) => {
    doc.getText("body").insert(0, "persisted lesson");
    const update = Y.encodeStateAsUpdate(doc);
    mocks.getHistory
      .mockResolvedValueOnce(history({
        logUrls: ["https://history.test/stale-log"],
        expiresAt: Date.now() - 1_000,
      }))
      .mockResolvedValueOnce(history({
        checkpointUrl: "https://history.test/new-checkpoint",
      }));
    mocks.fetch
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(binary(update));

    const result = await loadCollabHistory("unit:unit-1");
    expect(result.updates).toEqual([update]);
    expect(result.stateVector).toEqual(Y.encodeStateVector(doc));
    expect(mocks.getHistory).toHaveBeenCalledTimes(2);
    expect(mocks.getHistory).toHaveBeenLastCalledWith({
      docType: "unit", docId: "unit-1", haveCheckpoint: 0, haveLogTs: 0,
    });
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("surfaces a persistent missing object instead of skipping history or retrying indefinitely", async () => {
    mocks.getHistory.mockResolvedValue(history({
      checkpointUrl: "https://history.test/missing?signature=private",
    }));
    mocks.fetch.mockImplementation(async () =>
      new Response(null, { status: 404, statusText: "Not Found" }),
    );

    await expect(loadCollabHistory("unit:unit-1")).rejects.toThrow(
      "Unable to load collaboration history checkpoint/segment 0 (404 Not Found)",
    );
    expect(mocks.getHistory).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      "signature=private",
    );
  });

  it.each([403, 500])("does not retry unexpired authorization or server failures (%s)", async (status) => {
    mocks.getHistory.mockResolvedValue(history({
      logUrls: ["https://history.test/log"],
    }));
    mocks.fetch.mockResolvedValue(new Response(null, { status }));
    await expect(loadCollabHistory("unit:unit-1")).rejects.toThrow(
      `Unable to load collaboration history log 0 (${status}`,
    );
    expect(mocks.getHistory).toHaveBeenCalledTimes(1);
  });

  it("preserves network failures rather than returning an empty history", async () => {
    mocks.getHistory.mockResolvedValue(history({
      logUrls: ["https://history.test/log"],
    }));
    const error = new TypeError("Failed to fetch");
    mocks.fetch.mockRejectedValue(error);
    await expect(loadCollabHistory("unit:unit-1")).rejects.toBe(error);
    expect(mocks.getHistory).toHaveBeenCalledTimes(1);
  });

  it("rejects incomplete chunked history without applying partial updates", async () => {
    doc.getText("body").insert(0, "lesson");
    const frame = encodeSyncUpdate(Y.encodeStateAsUpdate(doc));
    mocks.getHistory.mockResolvedValue(history({
      logUrls: ["https://history.test/chunk"],
    }));
    mocks.fetch.mockResolvedValue(binary(
      encodeChunkFrame("incomplete", 0, 2, frame.slice(0, 5)),
    ));
    await expect(loadCollabHistory("unit:unit-1")).rejects.toThrow(
      "Incomplete collaboration history chunks for incomplete",
    );
    expect(mocks.getHistory).toHaveBeenCalledTimes(1);
  });

  it("preserves the local endpoint's raw-update contract", async () => {
    vi.stubEnv("NEXT_PUBLIC_COLLAB_LOCAL_ENDPOINT", "https://localhost:3001");
    vi.stubEnv("NEXT_PUBLIC_COLLAB_LOCAL_SUBJECT", "test-user");
    doc.getText("body").insert(0, "local lesson");
    const update = Y.encodeStateAsUpdate(doc);
    mocks.fetch.mockResolvedValue(binary(update));
    expect(await loadCollabHistory("unit:unit-1")).toEqual({
      updates: [update], stateVector: Y.encodeStateVector(doc), logCursor: null,
    });
    expect(mocks.fetch).toHaveBeenCalledWith(
      new URL("https://localhost:3001/history?docKey=unit%3Aunit-1"),
      { headers: { "x-collab-local-subject": "test-user" } },
    );
    expect(mocks.getHistory).not.toHaveBeenCalled();
  });
});
