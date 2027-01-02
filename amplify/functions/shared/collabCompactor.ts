import { randomUUID } from "node:crypto";
import { Y } from "../../../src/yjs/yjs";
import {
  encodeControlFrame,
  encodeSyncUpdate,
} from "../../../src/yjs/mqttCodec";
import {
  assembleCollabChunks,
  collabInboxTopic,
  collabKeys,
  collabTopicPrefix,
  decodeCollabManifest,
  decodeCollabPersistPayload,
  emptyCollabManifest,
  encodeCollabManifest,
  mergeStateVectors,
  parseCollabLogKey,
  type CollabDocLocation,
  type CollabLogKey,
  type CollabManifest,
  type CollabPersistPayload,
} from "./collabStorage";
import type { CollabDocType } from "./collabTicket";

export const COMPACTION_SEGMENT_LIMIT = 50;
export const COMPACTION_BYTE_LIMIT = 2 * 1024 * 1024;
/** Chunks are published back to back; siblings are searched within this window. */
export const CHUNK_SIBLING_WINDOW_MS = 60_000;
/** Incomplete chunk sets older than this are quarantined instead of retried. */
export const CHUNK_ABANDON_AFTER_MS = 5 * 60_000;
const MAX_MANIFEST_ATTEMPTS = 8;

export class CollabWriteConflictError extends Error {
  constructor() {
    super("Conditional collaboration write conflicted");
    this.name = "CollabWriteConflictError";
  }
}

/** Thrown when a doc must be retried later (for example, chunks still arriving). */
export class CollabRetryLaterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollabRetryLaterError";
  }
}

export interface CollabStoredObject {
  body: Uint8Array;
  etag: string;
}

export interface CollabObjectStore {
  get(key: string): Promise<CollabStoredObject | null>;
  /** Throws CollabWriteConflictError when a precondition fails. */
  put(
    key: string,
    body: Uint8Array,
    condition: { ifMatch: string } | { ifNoneMatch: true },
  ): Promise<void>;
  listKeys(prefix: string, startAfter?: string): AsyncIterable<string>;
  /** Copies then deletes; used only to quarantine invalid log objects. */
  move(fromKey: string, toKey: string): Promise<void>;
}

export interface CollabPublisher {
  publish(topic: string, payload: Uint8Array): Promise<void>;
}

export interface CollabCompactorDependencies {
  store: CollabObjectStore;
  publisher: CollabPublisher;
  moderateChatMessage?: (content: string) => Promise<boolean>;
  project?: {
    docTypes: readonly CollabDocType[];
    run: (location: CollabDocLocation, doc: Y.Doc) => Promise<void>;
  };
  now?: () => number;
  createId?: () => string;
  wait?: (milliseconds: number) => Promise<void>;
}

export interface CompactDocResult {
  merged: number;
  quarantined: number;
  retractedMessageIds: string[];
  segmentKey: string | null;
  checkpointKey: string | null;
}

interface LoadedLog {
  log: CollabLogKey;
  payload: CollabPersistPayload;
}

interface ChatMessageSnapshot {
  key: string;
  topicId: string;
  id: string;
  content: string;
}

const CHAT_MODERATION_ORIGIN = Symbol("collab-chat-moderation");

function snapshotChatMessages(doc: Y.Doc): Map<string, ChatMessageSnapshot> {
  const messages = new Map<string, ChatMessageSnapshot>();
  doc.getMap("topics").forEach((_topic, topicId) => {
    const thread = doc.getArray<Record<string, unknown>>(`thread-${topicId}`);
    thread.forEach((value) => {
      if (
        !value ||
        typeof value.id !== "string" ||
        typeof value.content !== "string"
      ) {
        return;
      }
      const key = JSON.stringify([topicId, value.id]);
      messages.set(key, {
        key,
        topicId,
        id: value.id,
        content: value.content,
      });
    });
  });
  return messages;
}

async function retractFlaggedChatMessages(
  doc: Y.Doc,
  previousMessages: Map<string, ChatMessageSnapshot>,
  dependencies: CollabCompactorDependencies,
): Promise<{ update: Uint8Array | null; messageIds: string[] }> {
  const nextMessages = snapshotChatMessages(doc);
  const changedMessages = [...nextMessages.values()].filter(
    (message) => previousMessages.get(message.key)?.content !== message.content,
  );
  if (changedMessages.length === 0) {
    return { update: null, messageIds: [] };
  }
  if (!dependencies.moderateChatMessage) {
    throw new Error("Chat compaction requires a message moderation function");
  }

  const updates: Uint8Array[] = [];
  const messageIds: string[] = [];
  const onUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === CHAT_MODERATION_ORIGIN) updates.push(update.slice());
  };
  doc.on("update", onUpdate);
  try {
    for (const message of changedMessages) {
      if (
        !message.content.trim() ||
        !(await dependencies.moderateChatMessage(message.content))
      ) {
        continue;
      }
      const thread = doc.getArray<Record<string, unknown>>(
        `thread-${message.topicId}`,
      );
      const index = thread
        .toArray()
        .findIndex((candidate) => candidate.id === message.id);
      if (index < 0) continue;
      doc.transact(
        () => thread.delete(index, 1),
        CHAT_MODERATION_ORIGIN,
      );
      messageIds.push(message.id);
    }
  } finally {
    doc.off("update", onUpdate);
  }
  return {
    update: updates.length > 0 ? Y.mergeUpdates(updates) : null,
    messageIds,
  };
}

function docKeyOf(location: CollabDocLocation): string {
  return `${location.env}/${location.docType}/${location.docId}`;
}

/** Groups S3 object keys from log-created events by document. */
export function groupCollabLogKeys(keys: Iterable<string>): Map<string, CollabLogKey[]> {
  const groups = new Map<string, CollabLogKey[]>();
  for (const key of keys) {
    const log = parseCollabLogKey(key);
    if (!log) continue;
    const id = docKeyOf(log);
    const group = groups.get(id) ?? [];
    if (!group.some((existing) => existing.key === log.key)) group.push(log);
    groups.set(id, group);
  }
  return groups;
}

export async function loadCollabManifest(
  store: CollabObjectStore,
  location: CollabDocLocation,
): Promise<{ manifest: CollabManifest; etag: string | null }> {
  const object = await store.get(collabKeys.manifest(location));
  if (!object) return { manifest: emptyCollabManifest(), etag: null };
  return { manifest: decodeCollabManifest(object.body), etag: object.etag };
}

export function manifestHasPersistedState(manifest: CollabManifest): boolean {
  return (
    manifest.checkpoint !== null ||
    manifest.segments.length > 0 ||
    manifest.stateVector.length > 1
  );
}

export async function projectCollabManifest(
  location: CollabDocLocation,
  manifest: CollabManifest,
  store: CollabObjectStore,
  project: (location: CollabDocLocation, doc: Y.Doc) => Promise<void>,
): Promise<boolean> {
  if (!manifestHasPersistedState(manifest)) return false;

  const doc = await loadCompactedDoc(manifest, store);
  try {
    await project(location, doc);
  } finally {
    doc.destroy();
  }
  return true;
}

async function quarantine(
  dependencies: CollabCompactorDependencies,
  log: CollabLogKey,
  reason: string,
): Promise<void> {
  await dependencies.store.move(log.key, collabKeys.quarantine(log, log.key));
  await dependencies.publisher.publish(
    collabInboxTopic(log.env, log.clientId),
    encodeControlFrame({
      kind: "reset",
      reason,
      docKey: `${log.docType}:${log.docId}`,
    }),
  );
}

async function findChunkSiblings(
  dependencies: CollabCompactorDependencies,
  anchor: CollabLogKey,
  messageId: string,
  known: Map<string, LoadedLog>,
): Promise<LoadedLog[]> {
  const siblings: LoadedLog[] = [];
  const startAfter = collabKeys.logStartAfter(
    anchor,
    anchor.timestampMs - CHUNK_SIBLING_WINDOW_MS,
  );
  for await (const key of dependencies.store.listKeys(
    collabKeys.logPrefix(anchor),
    startAfter,
  )) {
    const log = parseCollabLogKey(key);
    if (!log) continue;
    if (log.timestampMs > anchor.timestampMs + CHUNK_SIBLING_WINDOW_MS) break;
    if (log.clientId !== anchor.clientId) continue;
    let loaded = known.get(key);
    if (!loaded) {
      const object = await dependencies.store.get(key);
      if (!object) continue;
      try {
        loaded = { log, payload: decodeCollabPersistPayload(object.body) };
      } catch {
        continue;
      }
      known.set(key, loaded);
    }
    if (loaded.payload.type === "chunk" && loaded.payload.messageId === messageId) {
      siblings.push(loaded);
    }
  }
  return siblings;
}

/**
 * Merges new log objects for one document into an immutable segment, then
 * records it in the manifest with a conditional write and announces the new
 * persisted state vector. Safe to repeat: Yjs updates are idempotent.
 */
export async function compactCollabDoc(
  location: CollabDocLocation,
  logs: CollabLogKey[],
  dependencies: CollabCompactorDependencies,
): Promise<CompactDocResult> {
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  const startingManifest = (
    await loadCollabManifest(dependencies.store, location)
  ).manifest;
  const loaded = new Map<string, LoadedLog>();
  const updates: Array<{ log: CollabLogKey; update: Uint8Array }> = [];
  let mergedUpdate: Uint8Array | null = null;
  let mergedFromTs: number | null = null;
  let mergedToTs: number | null = null;
  let moderationUpdate: Uint8Array | null = null;
  let retractedMessageIds: string[] = [];
  let quarantined = 0;
  const quarantinedKeys: string[] = [];
  let retryLater: string | null = null;

  for (const log of [...logs].sort((a, b) => a.timestampMs - b.timestampMs)) {
    const object = await dependencies.store.get(log.key);
    if (!object) continue; // Already quarantined by another worker.
    try {
      loaded.set(log.key, { log, payload: decodeCollabPersistPayload(object.body) });
    } catch (error) {
      await quarantine(dependencies, log, "invalid-update");
      quarantined += 1;
      quarantinedKeys.push(log.key);
      console.warn("[collabCompactor] Quarantined invalid log", log.key, error);
    }
  }

  const assembledMessages = new Set<string>();
  for (const { log, payload } of [...loaded.values()]) {
    if (payload.type === "update") {
      updates.push({ log, update: payload.update });
      continue;
    }
    const messageKey = `${log.clientId}/${payload.messageId}`;
    if (assembledMessages.has(messageKey)) continue;
    const siblings = await findChunkSiblings(dependencies, log, payload.messageId, loaded);
    const chunks = siblings.flatMap((sibling) =>
      sibling.payload.type === "chunk" ? [sibling.payload] : [],
    );
    let frame: Uint8Array | null;
    try {
      frame = assembleCollabChunks(chunks);
    } catch {
      frame = null;
    }
    if (!frame) {
      if (now() - log.timestampMs < CHUNK_ABANDON_AFTER_MS) {
        retryLater = `Waiting for chunks of ${payload.messageId}`;
        continue;
      }
      for (const sibling of siblings) {
        await quarantine(dependencies, sibling.log, "incomplete-chunks");
        quarantined += 1;
        quarantinedKeys.push(sibling.log.key);
      }
      assembledMessages.add(messageKey);
      continue;
    }
    assembledMessages.add(messageKey);
    try {
      const decoded = decodeCollabPersistPayload(frame);
      if (decoded.type !== "update") throw new Error("Nested chunk frame");
      const update = decoded.update;
      updates.push({ log: siblings[siblings.length - 1].log, update });
    } catch {
      for (const sibling of siblings) {
        await quarantine(dependencies, sibling.log, "invalid-update");
        quarantined += 1;
        quarantinedKeys.push(sibling.log.key);
      }
    }
  }

  if (updates.length > 0) {
    const doc = await loadCompactedDoc(startingManifest, dependencies.store);
    try {
      const stateVector = Y.encodeStateVector(doc);
      const previousMessages =
        location.docType === "chat" || location.docType === "ichat"
          ? snapshotChatMessages(doc)
          : new Map<string, ChatMessageSnapshot>();
      let documentChanged = false;
      const onUpdate = () => {
        documentChanged = true;
      };
      doc.on("update", onUpdate);
      const candidateUpdate = Y.mergeUpdates(
        updates.map((entry) => entry.update),
      );
      try {
        Y.applyUpdate(doc, candidateUpdate);
      } finally {
        doc.off("update", onUpdate);
      }

      if (location.docType === "chat" || location.docType === "ichat") {
        const moderation = await retractFlaggedChatMessages(
          doc,
          previousMessages,
          dependencies,
        );
        moderationUpdate = moderation.update;
        retractedMessageIds = moderation.messageIds;
        documentChanged ||= moderation.messageIds.length > 0;
      }

      const existingState = Y.decodeStateVector(stateVector);
      const hasUnseenStructs = Y.decodeUpdate(candidateUpdate).structs.some(
        ({ id, length }) =>
          id.clock + length > (existingState.get(id.client) ?? 0),
      );
      if (documentChanged || hasUnseenStructs) {
        mergedUpdate = Y.mergeUpdates([
          Y.encodeStateAsUpdate(doc, stateVector),
          Y.diffUpdate(candidateUpdate, stateVector),
        ]);
        mergedFromTs = Math.min(
          ...updates.map((entry) => entry.log.timestampMs),
        );
        mergedToTs = Math.max(
          ...updates.map((entry) => entry.log.timestampMs),
        );
      }
    } finally {
      doc.destroy();
    }
  }

  if (moderationUpdate) {
    const liveTopic = `${collabTopicPrefix(location)}/u`;
    await dependencies.publisher.publish(
      liveTopic,
      encodeSyncUpdate(moderationUpdate),
    );
    const controlTopic = `${collabTopicPrefix(location)}/e`;
    for (const messageId of retractedMessageIds) {
      await dependencies.publisher.publish(
        controlTopic,
        encodeControlFrame({ kind: "retract", messageId }),
      );
    }
  }

  let segmentKey: string | null = null;
  let checkpointKey: string | null = null;
  const withQuarantined = (current: CollabManifest): string[] => [
    ...new Set([...current.quarantined, ...quarantinedKeys]),
  ];
  let manifest: CollabManifest | undefined;
  if (updates.length === 0 && quarantinedKeys.length > 0) {
    manifest = await updateManifest(location, dependencies, async (current) => ({
      ...current,
      quarantined: withQuarantined(current),
    }));
  }
  if (mergedUpdate && mergedFromTs !== null && mergedToTs !== null) {
    const fromTs = mergedFromTs;
    const toTs = mergedToTs;
    segmentKey = collabKeys.segment(location, fromTs, toTs, createId());
    await dependencies.store.put(segmentKey, mergedUpdate, { ifNoneMatch: true });
    const segment = {
      key: segmentKey,
      fromTs,
      toTs,
      bytes: mergedUpdate.length,
    };
    manifest = await updateManifest(location, dependencies, async (current) => {
      const currentDoc = await loadCompactedDoc(current, dependencies.store);
      let stateVector: Uint8Array;
      try {
        Y.applyUpdate(currentDoc, mergedUpdate);
        stateVector = Y.encodeStateVector(currentDoc);
      } finally {
        currentDoc.destroy();
      }
      const next: CollabManifest = {
        ...current,
        segments: [...current.segments, segment],
        logWatermarkTs: Math.max(current.logWatermarkTs, toTs),
        stateVector,
        quarantined: withQuarantined(current),
      };
      const totalBytes = next.segments.reduce((sum, entry) => sum + entry.bytes, 0);
      if (
        next.segments.length < COMPACTION_SEGMENT_LIMIT &&
        totalBytes < COMPACTION_BYTE_LIMIT
      ) {
        checkpointKey = null;
        return next;
      }
      checkpointKey = await writeCheckpoint(location, next, dependencies, createId());
      const checkpoint = {
        n: (next.checkpoint?.n ?? 0) + 1,
        key: checkpointKey,
        uptoTs: next.logWatermarkTs,
      };
      return {
        ...next,
        checkpoint,
        checkpoints: [...next.checkpoints, checkpoint],
        segments: [],
      };
    });

  }

  manifest ??= (await loadCollabManifest(dependencies.store, location)).manifest;
  const hasPersistedState = manifestHasPersistedState(manifest);
  if (dependencies.project?.docTypes.includes(location.docType)) {
    await projectCollabManifest(
      location,
      manifest,
      dependencies.store,
      dependencies.project.run,
    );
  }

  if (hasPersistedState) {
    await dependencies.publisher.publish(
      `${collabTopicPrefix(location)}/e`,
      encodeControlFrame({ kind: "persisted", stateVector: manifest.stateVector }),
    );
  }

  if (retryLater) {
    throw new CollabRetryLaterError(retryLater);
  }
  return {
    merged: mergedUpdate ? updates.length : 0,
    quarantined,
    retractedMessageIds,
    segmentKey,
    checkpointKey,
  };
}

async function loadCompactedDoc(
  manifest: CollabManifest,
  store: CollabObjectStore,
): Promise<Y.Doc> {
  const doc = new Y.Doc();
  try {
    if (manifest.checkpoint) {
      const checkpoint = await store.get(manifest.checkpoint.key);
      if (!checkpoint) {
        throw new Error(`Missing checkpoint ${manifest.checkpoint.key}`);
      }
      Y.applyUpdate(doc, checkpoint.body);
    }
    for (const segment of manifest.segments) {
      const object = await store.get(segment.key);
      if (!object) throw new Error(`Missing segment ${segment.key}`);
      Y.applyUpdate(doc, object.body);
    }
    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

async function writeCheckpoint(
  location: CollabDocLocation,
  manifest: CollabManifest,
  dependencies: CollabCompactorDependencies,
  uniqueId: string,
): Promise<string> {
  const doc = new Y.Doc();
  if (manifest.checkpoint) {
    const checkpoint = await dependencies.store.get(manifest.checkpoint.key);
    if (!checkpoint) throw new Error(`Missing checkpoint ${manifest.checkpoint.key}`);
    Y.applyUpdate(doc, checkpoint.body);
  }
  for (const segment of manifest.segments) {
    const object = await dependencies.store.get(segment.key);
    if (!object) throw new Error(`Missing segment ${segment.key}`);
    Y.applyUpdate(doc, object.body);
  }
  const n = (manifest.checkpoint?.n ?? 0) + 1;
  const key = collabKeys.checkpoint(location, n, uniqueId);
  await dependencies.store.put(key, Y.encodeStateAsUpdate(doc), { ifNoneMatch: true });
  return key;
}

async function updateManifest(
  location: CollabDocLocation,
  dependencies: CollabCompactorDependencies,
  change: (current: CollabManifest) => Promise<CollabManifest>,
): Promise<CollabManifest> {
  const wait =
    dependencies.wait ??
    ((milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  for (let attempt = 1; ; attempt++) {
    const { manifest, etag } = await loadCollabManifest(dependencies.store, location);
    try {
      const next = await change(manifest);
      await dependencies.store.put(
        collabKeys.manifest(location),
        encodeCollabManifest(next),
        etag ? { ifMatch: etag } : { ifNoneMatch: true },
      );
      return next;
    } catch (error) {
      if (!(error instanceof CollabWriteConflictError) || attempt >= MAX_MANIFEST_ATTEMPTS) {
        throw error;
      }
      console.warn("[collabCompactor] Manifest conflict; retrying", {
        doc: collabKeys.manifest(location),
        attempt,
      });
      await wait(Math.floor(Math.random() * 50 * 2 ** attempt));
    }
  }
}
