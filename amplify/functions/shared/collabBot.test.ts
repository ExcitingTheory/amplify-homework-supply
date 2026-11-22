import * as Y from "yjs";
import { describe, expect, it, vi } from "vitest";
import { decodeCollabPersistPayload, parseCollabLogKey } from "./collabStorage";
import {
  processCollabBotDocument,
  type CollabBotContext,
  type CollabBotIdempotencyStore,
} from "./collabBot";
import type {
  CollabObjectStore,
  CollabPublisher,
  CollabStoredObject,
} from "./collabCompactor";
import { encodeSyncUpdate } from "../../../src/yjs/mqttCodec";

class MemoryStore implements CollabObjectStore {
  readonly objects = new Map<string, Uint8Array>();

  async get(key: string): Promise<CollabStoredObject | null> {
    const body = this.objects.get(key);
    return body ? { body, etag: `"${key}"` } : null;
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    if (this.objects.has(key)) throw new Error(`Duplicate object ${key}`);
    this.objects.set(key, body);
  }

  async *listKeys(prefix: string, startAfter?: string): AsyncIterable<string> {
    for (const key of [...this.objects.keys()].sort()) {
      if (key.startsWith(prefix) && (!startAfter || key > startAfter)) {
        yield key;
      }
    }
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const body = this.objects.get(fromKey);
    if (!body) return;
    this.objects.set(toKey, body);
    this.objects.delete(fromKey);
  }
}

class MemoryIdempotencyStore implements CollabBotIdempotencyStore {
  private readonly claims = new Map<
    string,
    { ownerId: string; expiresAt: number }
  >();

  async claim(
    id: string,
    ownerId: string,
    expiresAt: number,
    now: number,
  ): Promise<boolean> {
    const current = this.claims.get(id);
    if (current && current.expiresAt >= now) return false;
    this.claims.set(id, { ownerId, expiresAt });
    return true;
  }

  async complete(id: string, ownerId: string, expiresAt: number): Promise<void> {
    const current = this.claims.get(id);
    if (!current || current.ownerId !== ownerId) {
      throw new Error("Claim owner changed");
    }
    this.claims.set(id, { ownerId, expiresAt });
  }

  async release(id: string, ownerId: string): Promise<void> {
    if (this.claims.get(id)?.ownerId === ownerId) this.claims.delete(id);
  }
}

function createLog(
  store: MemoryStore,
  docType: "chat" | "ichat",
  docId: string,
  message: Record<string, unknown>,
) {
  const doc = new Y.Doc();
  doc.getMap("topics").set("topic-1", {
    name: "Fractions",
    scope: "section",
  });
  doc.getArray("thread-topic-1").push([message]);

  const key =
    `collab/sandbox/${docType}/${docId}/log/0000000001000-client.1-` +
    "00000000-0000-4000-8000-000000000001.ybin";
  store.objects.set(key, encodeSyncUpdate(Y.encodeStateAsUpdate(doc)));
  doc.destroy();

  const log = parseCollabLogKey(key);
  if (!log) throw new Error("Test collaboration log key is invalid");
  return log;
}

describe("collaboration bot worker", () => {
  it("writes a mention reply to live MQTT and durable S3 history", async () => {
    const store = new MemoryStore();
    const log = createLog(store, "chat", "section-1", {
      id: "message-1",
      parentId: null,
      authorId: "student-1",
      authorName: "Student",
      content: "@kai explain fractions",
      mentions: ["@kai"],
      createdAt: new Date(1_000).toISOString(),
    });
    const publish = vi.fn().mockResolvedValue(undefined);
    const publisher: CollabPublisher = { publish };
    const idempotency = new MemoryIdempotencyStore();
    const streamResponse = vi.fn(
      async (
        _botName: "Kai" | "Sage",
        _systemPrompt: string,
        _maxTokens: number,
        _prompt: string,
        _context: CollabBotContext,
        onChunk: (chunk: string) => void,
      ) => {
        onChunk("A fraction");
        return "A fraction represents part of a whole.";
      },
    );
    let id = 0;
    const createId = () =>
      `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`;

    const result = await processCollabBotDocument(
      { env: "sandbox", docType: "chat", docId: "section-1" },
      [log],
      {
        store,
        publisher,
        idempotency,
        moderateChatMessage: async () => false,
        streamResponse,
        now: () => 1_800_000_000_000,
        createId,
      },
    );

    expect(result).toEqual({ processed: 1, skipped: 0 });
    expect(streamResponse).toHaveBeenCalledWith(
      "Kai",
      expect.stringContaining("You are Kai"),
      1024,
      "explain fractions",
      expect.objectContaining({
        topicName: "Fractions",
        recentMessages: [
          { author: "Student", content: "@kai explain fractions" },
        ],
      }),
      expect.any(Function),
    );
    expect(publish).toHaveBeenCalledWith(
      "hs/sandbox/d/chat/section-1/u",
      expect.any(Uint8Array),
    );

    const botLogs = [...store.objects.entries()]
      .filter(
        ([key]) =>
          key.includes("/log/") &&
          !key.endsWith("00000000-0000-4000-8000-000000000001.ybin"),
      )
      .map(([, body]) => decodeCollabPersistPayload(body));
    expect(botLogs).toHaveLength(2);

    const resultDoc = new Y.Doc();
    const sourceDoc = createSourceDoc(log, store);
    Y.applyUpdate(resultDoc, Y.encodeStateAsUpdate(sourceDoc));
    sourceDoc.destroy();
    for (const persisted of botLogs) {
      expect(persisted.type).toBe("update");
      if (persisted.type !== "update") throw new Error("Expected Yjs update");
      Y.applyUpdate(resultDoc, persisted.update);
    }
    const messages = resultDoc
      .getArray<Record<string, unknown>>("thread-topic-1")
      .toArray();
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          authorId: "kai-bot",
          content: "A fraction represents part of a whole.",
          parentId: "message-1",
          replyToMessageId: "message-1",
          isStreaming: false,
        }),
      ]),
    );
    resultDoc.destroy();
  });

  it("does not generate duplicate replies for a repeated log event", async () => {
    const store = new MemoryStore();
    const log = createLog(store, "ichat", "section-1", {
      id: "message-2",
      parentId: null,
      authorId: "instructor-1",
      authorName: "Instructor",
      content: "@sage suggest a lesson outline",
      mentions: ["@sage"],
      createdAt: new Date(1_000).toISOString(),
    });
    const publisher: CollabPublisher = {
      publish: vi.fn().mockResolvedValue(undefined),
    };
    const idempotency = new MemoryIdempotencyStore();
    const streamResponse = vi.fn().mockResolvedValue("A lesson outline.");
    let id = 0;
    const createId = () =>
      `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`;
    const dependencies = {
      store,
      publisher,
      idempotency,
      moderateChatMessage: async () => false,
      streamResponse,
      now: () => 1_800_000_000_000,
      createId,
    };
    const location = {
      env: "sandbox",
      docType: "ichat",
      docId: "section-1",
    } as const;

    const first = await processCollabBotDocument(location, [log], dependencies);
    const second = await processCollabBotDocument(location, [log], dependencies);

    expect(first.processed).toBe(1);
    expect(second.processed).toBe(0);
    expect(streamResponse).toHaveBeenCalledTimes(1);
    expect(streamResponse).toHaveBeenCalledWith(
      "Sage",
      expect.stringContaining("You are Sage"),
      2048,
      "suggest a lesson outline",
      expect.objectContaining({ topicName: "Fractions" }),
      expect.any(Function),
    );
  });

  it("does not respond to messages flagged by moderation", async () => {
    const store = new MemoryStore();
    const content = "@kai explain fractions";
    const log = createLog(store, "chat", "section-1", {
      id: "message-flagged",
      parentId: null,
      authorId: "student-1",
      authorName: "Student",
      content,
      mentions: ["@kai"],
      createdAt: new Date(1_000).toISOString(),
    });
    const idempotency = new MemoryIdempotencyStore();
    const moderateChatMessage = vi.fn(async () => true);
    const streamResponse = vi.fn(async () => "unexpected response");

    const result = await processCollabBotDocument(
      { env: "sandbox", docType: "chat", docId: "section-1" },
      [log],
      {
        store,
        publisher: { publish: vi.fn().mockResolvedValue(undefined) },
        idempotency,
        moderateChatMessage,
        streamResponse,
      },
    );

    expect(result).toEqual({ processed: 1, skipped: 0 });
    expect(moderateChatMessage).toHaveBeenCalledWith(content);
    expect(streamResponse).not.toHaveBeenCalled();
  });

  it("resumes a persisted streaming reply after MQTT publish fails", async () => {
    const store = new MemoryStore();
    const log = createLog(store, "chat", "section-1", {
      id: "message-3",
      parentId: null,
      authorId: "student-1",
      authorName: "Student",
      content: "@kai explain fractions",
      mentions: ["@kai"],
      createdAt: new Date(1_000).toISOString(),
    });
    const publish = vi
      .fn()
      .mockRejectedValueOnce(new Error("MQTT unavailable"))
      .mockResolvedValue(undefined);
    const publisher: CollabPublisher = { publish };
    const idempotency = new MemoryIdempotencyStore();
    const streamResponse = vi
      .fn()
      .mockImplementationOnce(
        async (
          _botName: "Kai" | "Sage",
          _systemPrompt: string,
          _maxTokens: number,
          _prompt: string,
          _context: CollabBotContext,
          onChunk: (chunk: string) => void,
        ) => {
          onChunk("Part of a response");
          await new Promise((resolve) => setTimeout(resolve, 120));
          return "Part of a response";
        },
      )
      .mockImplementationOnce(
        async (
          _botName: "Kai" | "Sage",
          _systemPrompt: string,
          _maxTokens: number,
          _prompt: string,
          _context: CollabBotContext,
          onChunk: (chunk: string) => void,
        ) => {
          onChunk("A fraction represents part of a whole.");
          return "A fraction represents part of a whole.";
        },
      );
    let id = 0;
    const createId = () =>
      `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`;
    const location = {
      env: "sandbox",
      docType: "chat",
      docId: "section-1",
    } as const;
    const dependencies = {
      store,
      publisher,
      idempotency,
      moderateChatMessage: async () => false,
      streamResponse,
      now: () => 1_800_000_000_000,
      createId,
    };

    await expect(
      processCollabBotDocument(location, [log], dependencies),
    ).rejects.toThrow("MQTT unavailable");
    const firstBotLog = [...store.objects.keys()].find(
      (key) =>
        key.includes("/log/") &&
        !key.endsWith("00000000-0000-4000-8000-000000000001.ybin"),
    );
    expect(firstBotLog).toBeDefined();

    const result = await processCollabBotDocument(location, [log], dependencies);
    expect(result).toEqual({ processed: 1, skipped: 0 });
    expect(streamResponse).toHaveBeenCalledTimes(2);

    const replay = new Y.Doc();
    for (const [key, body] of store.objects) {
      if (!key.includes("/log/")) continue;
      const payload = decodeCollabPersistPayload(body);
      if (payload.type !== "update") throw new Error("Expected Yjs update");
      Y.applyUpdate(replay, payload.update);
    }
    const replies = replay
      .getArray<Record<string, unknown>>("thread-topic-1")
      .toArray()
      .filter((message) => message.authorId === "kai-bot");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      content: "A fraction represents part of a whole.",
      isStreaming: false,
    });
    replay.destroy();
  });

  it("retries final persistence without creating another reply", async () => {
    class FailFinalMarkerStore extends MemoryStore {
      private logPuts = 0;

      async put(key: string, body: Uint8Array): Promise<void> {
        if (key.includes("/log/") && ++this.logPuts === 2) {
          throw new Error("S3 unavailable");
        }
        await super.put(key, body);
      }
    }

    const store = new FailFinalMarkerStore();
    const log = createLog(store, "chat", "section-1", {
      id: "message-4",
      parentId: null,
      authorId: "student-1",
      authorName: "Student",
      content: "@kai explain fractions",
      mentions: ["@kai"],
      createdAt: new Date(1_000).toISOString(),
    });
    const publisher: CollabPublisher = {
      publish: vi.fn().mockResolvedValue(undefined),
    };
    const idempotency = new MemoryIdempotencyStore();
    const streamResponse = vi.fn().mockResolvedValue("A fraction is part of a whole.");
    let id = 0;
    const createId = () =>
      `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`;
    const location = {
      env: "sandbox",
      docType: "chat",
      docId: "section-1",
    } as const;
    const dependencies = {
      store,
      publisher,
      idempotency,
      moderateChatMessage: async () => false,
      streamResponse,
      now: () => 1_800_000_000_000,
      createId,
    };

    await expect(
      processCollabBotDocument(location, [log], dependencies),
    ).rejects.toThrow("S3 unavailable");
    const result = await processCollabBotDocument(location, [log], dependencies);
    expect(result).toEqual({ processed: 1, skipped: 0 });

    const replay = new Y.Doc();
    for (const [key, body] of store.objects) {
      if (!key.includes("/log/")) continue;
      const payload = decodeCollabPersistPayload(body);
      if (payload.type !== "update") throw new Error("Expected Yjs update");
      Y.applyUpdate(replay, payload.update);
    }
    const replies = replay
      .getArray<Record<string, unknown>>("thread-topic-1")
      .toArray()
      .filter((message) => message.authorId === "kai-bot");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      content: "A fraction is part of a whole.",
      isStreaming: false,
    });
    replay.destroy();
  });
});

function createSourceDoc(
  log: ReturnType<typeof parseCollabLogKey>,
  store: MemoryStore,
) {
  if (!log) throw new Error("Expected a valid log");
  const source = new Y.Doc();
  const body = store.objects.get(log.key);
  if (!body) throw new Error("Test source log is missing");
  const payload = decodeCollabPersistPayload(body);
  if (payload.type !== "update") throw new Error("Expected test update");
  Y.applyUpdate(source, payload.update);
  return source;
}
