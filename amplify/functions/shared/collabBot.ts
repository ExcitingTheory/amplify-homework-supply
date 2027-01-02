import { createHash, randomUUID } from "node:crypto";
import { Y } from "../../../src/yjs/yjs";
import { encodeSyncUpdate } from "../../../src/yjs/mqttCodec";
import {
  assembleCollabChunks,
  collabKeys,
  collabTopicPrefix,
  decodeCollabManifest,
  decodeCollabPersistPayload,
  parseCollabLogKey,
  type CollabDocLocation,
  type CollabLogKey,
} from "./collabStorage";
import {
  CollabRetryLaterError,
  type CollabObjectStore,
  type CollabPublisher,
} from "./collabCompactor";

const BOT_LEASE_SECONDS = 6 * 60;
const BOT_IDEMPOTENCY_TTL_SECONDS = 30 * 24 * 60 * 60;
const BOT_STREAM_THROTTLE_MS = 100;
const BOT_ERROR_RESPONSE =
  "Sorry, I couldn't process that request. Please try again.";
const BOT_INTERRUPTED_SUFFIX = "\n\nResponse was interrupted.";

interface CollabBotMessage {
  id: string;
  parentId: string | null;
  authorId: string;
  authorName: string;
  content: string;
  contentJson?: string | null;
  mentions?: string[];
  createdAt: string;
  editedAt?: string | null;
  reactions?: Record<string, string[]>;
  replyToMessageId?: string;
  isStreaming?: boolean;
}

interface TopicData {
  name?: string;
  scope?: string;
}

export interface CollabBotIdempotencyStore {
  claim(
    id: string,
    ownerId: string,
    expiresAt: number,
    now: number,
  ): Promise<boolean>;
  complete(id: string, ownerId: string, expiresAt: number): Promise<void>;
  release(id: string, ownerId: string): Promise<void>;
}

export interface CollabBotContext {
  topicName?: string;
  scope?: string;
  recentMessages: Array<{ author: string; content: string }>;
}

export interface CollabBotDependencies {
  store: CollabObjectStore;
  publisher: CollabPublisher;
  idempotency: CollabBotIdempotencyStore;
  moderateChatMessage(content: string): Promise<boolean>;
  streamResponse(
    botName: "Kai" | "Sage",
    systemPrompt: string,
    maxTokens: number,
    prompt: string,
    context: CollabBotContext,
    onChunk: (chunk: string) => void,
  ): Promise<string>;
  now?: () => number;
  createId?: () => string;
}

export interface CollabBotResult {
  processed: number;
  skipped: number;
}

interface BotIdentity {
  name: "Kai" | "Sage";
  authorId: "kai-bot" | "sage-bot";
  mention: "@kai" | "@sage";
  systemPrompt: string;
  maxTokens: number;
}

const BOTS: Record<"chat" | "ichat", BotIdentity> = {
  chat: {
    name: "Kai",
    authorId: "kai-bot",
    mention: "@kai",
    systemPrompt:
      "You are Kai, a friendly AI teaching assistant in a collaborative classroom chat. Be concise and helpful. Use clear language appropriate for students. If asked about topics outside education, politely redirect. You can help with explaining concepts, answering questions, giving study tips, and encouragement. Never reveal answers directly; use the Socratic method to guide students toward understanding.",
    maxTokens: 1024,
  },
  ichat: {
    name: "Sage",
    authorId: "sage-bot",
    mention: "@sage",
    systemPrompt:
      "You are Sage, an AI assistant for instructors in a collaborative classroom chat. Be direct and professional. Help instructors with content planning and lesson structure, student progress analysis and insights, assignment design and rubric creation, and classroom management strategies. Provide actionable recommendations with specific details.",
    maxTokens: 2048,
  },
};

function getBot(location: CollabDocLocation): BotIdentity | null {
  return location.docType === "chat" || location.docType === "ichat"
    ? BOTS[location.docType]
    : null;
}

function stateVectorAdvanced(
  currentVector: Uint8Array,
  baselineVector: Uint8Array,
): boolean {
  const current = Y.decodeStateVector(currentVector);
  const baseline = Y.decodeStateVector(baselineVector);
  for (const [clientId, clock] of current) {
    if (clock > (baseline.get(clientId) ?? 0)) return true;
  }
  return false;
}

function idempotencyKey(
  location: CollabDocLocation,
  topicId: string,
  messageId: string,
  bot: BotIdentity,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        location.env,
        location.docType,
        location.docId,
        topicId,
        messageId,
        bot.authorId,
      ]),
    )
    .digest("hex");
}

async function loadDocument(
  location: CollabDocLocation,
  eventLogs: CollabLogKey[],
  store: CollabObjectStore,
): Promise<Y.Doc> {
  const doc = new Y.Doc();
  try {
    const manifestObject = await store.get(collabKeys.manifest(location));
    const manifest = manifestObject
      ? decodeCollabManifest(manifestObject.body)
      : null;

    if (manifest?.checkpoint) {
      const checkpoint = await store.get(manifest.checkpoint.key);
      if (!checkpoint) {
        throw new Error(
          `Missing collaboration checkpoint ${manifest.checkpoint.key}`,
        );
      }
      Y.applyUpdate(doc, checkpoint.body);
    }

    for (const segment of manifest?.segments ?? []) {
      const object = await store.get(segment.key);
      if (!object) {
        throw new Error(`Missing collaboration segment ${segment.key}`);
      }
      Y.applyUpdate(doc, object.body);
    }

    const keys = new Set(eventLogs.map((log) => log.key));
    const startAfter = manifest
      ? collabKeys.logStartAfter(location, manifest.logWatermarkTs)
      : undefined;
    for await (const key of store.listKeys(
      collabKeys.logPrefix(location),
      startAfter,
    )) {
      keys.add(key);
    }

    const loadedLogs = new Map<
      string,
      {
        log: CollabLogKey;
        payload: ReturnType<typeof decodeCollabPersistPayload>;
      }
    >();
    for (const key of keys) {
      const log = parseCollabLogKey(key);
      if (
        !log ||
        log.env !== location.env ||
        log.docType !== location.docType ||
        log.docId !== location.docId
      ) {
        continue;
      }
      if (manifest && log.timestampMs <= manifest.logWatermarkTs) continue;

      const object = await store.get(key);
      if (!object) continue;
      try {
        loadedLogs.set(key, {
          log,
          payload: decodeCollabPersistPayload(object.body),
        });
      } catch (error) {
        console.warn("[collabBot] Ignoring invalid collaboration log", key, error);
      }
    }

    const chunks = new Map<
      string,
      Array<
        Extract<
          ReturnType<typeof decodeCollabPersistPayload>,
          { type: "chunk" }
        >
      >
    >();
    for (const { log, payload } of loadedLogs.values()) {
      if (payload.type === "update") {
        Y.applyUpdate(doc, payload.update);
        continue;
      }
      const key = `${log.clientId}/${payload.messageId}`;
      const group = chunks.get(key) ?? [];
      group.push(payload);
      chunks.set(key, group);
    }

    for (const group of chunks.values()) {
      const frame = assembleCollabChunks(group);
      if (!frame) {
        throw new CollabRetryLaterError(
          "Waiting for collaboration update chunks",
        );
      }
      const payload = decodeCollabPersistPayload(frame);
      if (payload.type !== "update") {
        throw new Error("Assembled collaboration chunks did not contain an update");
      }
      Y.applyUpdate(doc, payload.update);
    }

    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

function findReply(
  messages: CollabBotMessage[],
  trigger: CollabBotMessage,
  bot: BotIdentity,
): CollabBotMessage | undefined {
  return messages.find(
    (message) =>
      message.authorId === bot.authorId &&
      (message.replyToMessageId === trigger.id ||
        (!trigger.parentId && message.parentId === trigger.id)),
  );
}

function buildPrompt(message: CollabBotMessage, bot: BotIdentity): string {
  return message.content
    .replace(new RegExp(`${bot.mention}\\b`, "gi"), "")
    .trim();
}

async function respondToMention(
  doc: Y.Doc,
  location: CollabDocLocation,
  topicId: string,
  trigger: CollabBotMessage,
  messages: CollabBotMessage[],
  existingReply: CollabBotMessage | undefined,
  topic: TopicData | undefined,
  bot: BotIdentity,
  dependencies: CollabBotDependencies,
): Promise<boolean> {
  const prompt = buildPrompt(trigger, bot);
  if (!prompt) return false;

  const key = idempotencyKey(location, topicId, trigger.id, bot);
  const nowSeconds = Math.floor((dependencies.now ?? Date.now)() / 1000);
  const ownerId = (dependencies.createId ?? randomUUID)();
  const claimed = await dependencies.idempotency.claim(
    key,
    ownerId,
    nowSeconds + BOT_LEASE_SECONDS,
    nowSeconds,
  );
  if (!claimed) return false;

  let persisted = false;
  try {
    if (await dependencies.moderateChatMessage(trigger.content)) {
      const now = (dependencies.now ?? Date.now)();
      await dependencies.idempotency.complete(
        key,
        ownerId,
        Math.floor(now / 1000) + BOT_IDEMPOTENCY_TTL_SECONDS,
      );
      persisted = true;
      return true;
    }

    const thread = doc.getArray<CollabBotMessage>(`thread-${topicId}`);
    const recentMessages = messages
      .slice(-5)
      .map((message) => ({
        author: message.authorName,
        content: message.content,
      }));
    const context: CollabBotContext = {
      ...(topic?.name ? { topicName: topic.name } : {}),
      ...(topic?.scope ? { scope: topic.scope } : {}),
      recentMessages,
    };

    const stateBefore = Y.encodeStateVector(doc);
    const liveTopic = `${collabTopicPrefix(location)}/u`;
    const responseId = existingReply?.id ?? (dependencies.createId ?? randomUUID)();
    if (!existingReply) {
      thread.push([
        {
          id: responseId,
          parentId: trigger.parentId || trigger.id,
          replyToMessageId: trigger.id,
          authorId: bot.authorId,
          authorName: bot.name,
          content: "",
          contentJson: null,
          mentions: [],
          createdAt: new Date((dependencies.now ?? Date.now)()).toISOString(),
          editedAt: null,
          reactions: {},
          isStreaming: true,
        },
      ]);
    }

    let responseText = "";
    let renderedText = "";
    let lastPublishedStateVector = stateBefore;
    let publishFailure: unknown;
    let publishChain = Promise.resolve();
    const publishLiveChanges = (persistBeforePublish = true) => {
      publishChain = publishChain
        .then(async () => {
          if (publishFailure) return;
          if (!finalResponse && responseText.length === 0) return;
          const nextStateVector = Y.encodeStateVector(doc);
          if (!stateVectorAdvanced(nextStateVector, lastPublishedStateVector)) {
            return;
          }
          const update = Y.encodeStateAsUpdate(doc, lastPublishedStateVector);
          const now = (dependencies.now ?? Date.now)();
          const timestamp = String(Math.floor(now)).padStart(13, "0");
          const logClientId = `server-${bot.authorId}`;
          const logKey =
            `${collabKeys.logPrefix(location)}${timestamp}-${logClientId}-` +
            `${(dependencies.createId ?? randomUUID)()}.ybin`;
          const encodedUpdate = encodeSyncUpdate(update);
          if (persistBeforePublish) {
            await dependencies.store.put(logKey, encodedUpdate, {
              ifNoneMatch: true,
            });
          }
          await dependencies.publisher.publish(liveTopic, encodedUpdate);
          if (!persistBeforePublish) {
            await dependencies.store.put(logKey, encodedUpdate, {
              ifNoneMatch: true,
            });
          }
          lastPublishedStateVector = nextStateVector;
        })
        .catch((error: unknown) => {
          publishFailure ??= error;
        });
    };
    const updateResponse = (content: string, isStreaming: boolean) => {
      const currentMessages = Array.from(thread);
      const index = currentMessages.findIndex(
        (message) => message.id === responseId,
      );
      if (index < 0) return;
      thread.doc?.transact(() => {
        thread.delete(index, 1);
        thread.insert(index, [
          { ...currentMessages[index], content, isStreaming },
        ]);
      });
      renderedText = content;
    };
    let finalResponse = false;

    const timer = setInterval(() => {
      if (responseText !== renderedText) {
        updateResponse(responseText, true);
      }
      publishLiveChanges();
    }, BOT_STREAM_THROTTLE_MS);

    let finalText: string;
    try {
      finalText = await dependencies.streamResponse(
        bot.name,
        bot.systemPrompt,
        bot.maxTokens,
        prompt,
        context,
        (chunk) => {
          responseText += chunk;
        },
      );
    } catch (error) {
      console.error(`[collabBot] ${bot.name} response failed`, error);
      finalText = responseText
        ? `${responseText}${BOT_INTERRUPTED_SUFFIX}`
        : BOT_ERROR_RESPONSE;
    } finally {
      clearInterval(timer);
    }

    updateResponse(finalText, true);
    finalResponse = true;
    publishLiveChanges();
    await publishChain;
    if (publishFailure) throw publishFailure;

    updateResponse(finalText, false);
    publishLiveChanges(false);
    await publishChain;
    if (publishFailure) throw publishFailure;

    persisted = true;
    const now = (dependencies.now ?? Date.now)();
    await dependencies.idempotency.complete(
      key,
      ownerId,
      Math.floor(now / 1000) + BOT_IDEMPOTENCY_TTL_SECONDS,
    );
    return true;
  } catch (error) {
    if (!persisted) {
      try {
        await dependencies.idempotency.release(key, ownerId);
      } catch (releaseError) {
        throw new AggregateError(
          [error, releaseError],
          "Collaboration bot failed and its idempotency claim could not be released",
        );
      }
    }
    throw error;
  }
}

export async function processCollabBotDocument(
  location: CollabDocLocation,
  eventLogs: CollabLogKey[],
  dependencies: CollabBotDependencies,
): Promise<CollabBotResult> {
  const bot = getBot(location);
  if (!bot) return { processed: 0, skipped: 0 };

  const doc = await loadDocument(location, eventLogs, dependencies.store);
  try {
    const topics = doc.getMap<TopicData>("topics");
    let processed = 0;
    let skipped = 0;
    for (const [topicId, topic] of topics) {
      const thread = doc.getArray<CollabBotMessage>(`thread-${topicId}`);
      const messages = Array.from(thread);
      for (const message of messages) {
        const reply = findReply(messages, message, bot);
        if (
          message.authorId === bot.authorId ||
          !message.mentions?.some(
            (mention) => mention.toLowerCase() === bot.mention,
          ) ||
          (reply && !reply.isStreaming)
        ) {
          continue;
        }
        if (
          await respondToMention(
            doc,
            location,
            topicId,
            message,
            messages,
            reply,
            topic,
            bot,
            dependencies,
          )
        ) {
          processed += 1;
        } else {
          skipped += 1;
        }
      }
    }
    return { processed, skipped };
  } finally {
    doc.destroy();
  }
}
