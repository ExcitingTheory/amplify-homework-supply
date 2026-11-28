/**
 * YjsProvider - MQTT Yjs provider with IndexedDB persistence.
 */

import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import { Awareness } from "y-protocols/awareness";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
  COLLAB_FRAME_TYPE,
  ChunkAssembler,
  DEFAULT_CHUNK_BYTES,
  decodeCollabFrame,
  encodeAwarenessFrame,
  encodeChunkFrames,
  encodeSyncRequestFrame,
  encodeSyncResponseFrame,
  encodeSyncUpdate,
  type CollabControlMessage,
} from "./mqttCodec";
import {
  getCollabMqttConnectionManager,
  type CollabMqttStatus,
  type CollabTransport,
} from "./mqttConnectionManager";
import {
  loadCollabHistory,
  type CollabHistoryProgress,
} from "./collabHistoryClient";

const MQTT_REMOTE_ORIGIN = Symbol("collab-mqtt-remote");
const MQTT_HISTORY_CURSOR_KEY = "mqttHistoryLogCursor";
const MQTT_HISTORY_STATE_VECTOR_KEY = "mqttHistoryStateVector";
const MQTT_LIVE_FLUSH_MS = 50;
const MQTT_LIVE_FLUSH_BYTES = 64 * 1024;
const MQTT_PERSIST_FLUSH_MS = 2000;
const MQTT_AWARENESS_FLUSH_MS = 100;
const MQTT_AWARENESS_INTERVAL_MS = 15_000;
const MQTT_SYNC_TIMEOUT_MS = 1500;
const MQTT_MAX_SYNC_REPLIES = 3;
const MQTT_PERSIST_ACK_TIMEOUT_MS = 30_000;
// A shard reconnects when its room set changes, when its ticket refreshes and
// after a dropped socket. Publishing waits this long for it to come back.
const MQTT_RECONNECT_WAIT_MS = 20_000;
const MQTT_PERSIST_ATTEMPTS = 3;

class CollabInterruptedError extends Error {}

function transactionError(transaction: IDBTransaction): Error {
  return transaction.error ?? new Error("IndexedDB transaction failed");
}

async function loadHistoryProgress(
  persistence: IndexeddbPersistence,
): Promise<CollabHistoryProgress> {
  const database = persistence.db;
  if (!database) {
    throw new Error("IndexedDB is unavailable after persistence synchronization");
  }
  const transaction = database.transaction(["custom"], "readonly");
  const store = transaction.objectStore("custom");
  let cursor: unknown;
  let stateVector: unknown;

  return new Promise((resolve, reject) => {
    const cursorRequest = store.get(MQTT_HISTORY_CURSOR_KEY);
    const stateVectorRequest = store.get(MQTT_HISTORY_STATE_VECTOR_KEY);
    cursorRequest.onsuccess = () => {
      cursor = cursorRequest.result;
    };
    stateVectorRequest.onsuccess = () => {
      stateVector = stateVectorRequest.result;
    };
    transaction.oncomplete = () => {
      if (
        cursor !== undefined &&
        (typeof cursor !== "string" || cursor.length === 0)
      ) {
        reject(new Error("Stored collaboration history cursor is invalid"));
        return;
      }
      if (
        stateVector !== undefined &&
        !(stateVector instanceof Uint8Array)
      ) {
        reject(new Error("Stored collaboration history state vector is invalid"));
        return;
      }
      if (cursor && stateVector === undefined) {
        reject(new Error("Stored collaboration history progress is incomplete"));
        return;
      }
      resolve({
        logCursor: typeof cursor === "string" ? cursor : null,
        stateVector:
          stateVector instanceof Uint8Array
            ? stateVector
            : new Uint8Array([0]),
      });
    };
    transaction.onerror = () => reject(transactionError(transaction));
    transaction.onabort = () => reject(transactionError(transaction));
  });
}

async function saveHistoryProgress(
  persistence: IndexeddbPersistence,
  doc: Y.Doc,
  progress: CollabHistoryProgress,
): Promise<void> {
  const database = persistence.db;
  if (!database) {
    throw new Error("IndexedDB is unavailable after persistence synchronization");
  }
  const snapshot = Y.encodeStateAsUpdate(doc);
  const transaction = database.transaction(
    ["updates", "custom"],
    "readwrite",
  );
  const updates = transaction.objectStore("updates");
  const custom = transaction.objectStore("custom");
  updates.clear();
  updates.add(snapshot);
  custom.put(progress.stateVector, MQTT_HISTORY_STATE_VECTOR_KEY);
  if (progress.logCursor) {
    custom.put(progress.logCursor, MQTT_HISTORY_CURSOR_KEY);
  } else {
    custom.delete(MQTT_HISTORY_CURSOR_KEY);
  }

  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transactionError(transaction));
    transaction.onabort = () => reject(transactionError(transaction));
  });
}

function stateVectorHasChanges(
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

function getClientClock(stateVector: Uint8Array, clientId: number): number {
  return Y.decodeStateVector(stateVector).get(clientId) ?? 0;
}

function stateVectorForOwnChanges(
  doc: Y.Doc,
  persistedStateVector: Uint8Array,
): Uint8Array {
  const stateVector = Y.decodeStateVector(Y.encodeStateVector(doc));
  const persistedClock = getClientClock(persistedStateVector, doc.clientID);
  stateVector.set(
    doc.clientID,
    Math.min(stateVector.get(doc.clientID) ?? 0, persistedClock),
  );
  return Y.encodeStateVector(stateVector);
}

export interface YjsProviderConfig {
  collabDocKey?: string;
  docName: string;
  resyncInterval?: number;
  maxBackoffTime?: number;
  connect?: boolean;
  persistence?: boolean;
}

export class YjsDocProvider {
  private ydoc: Y.Doc;
  private docName: string;
  private indexeddb: IndexeddbPersistence | null = null;
  private awareness: Awareness;
  private config: Required<YjsProviderConfig>;
  private listeners: Map<string, Set<(...args: any[]) => void>> = new Map();
  private readonly updateEventHandler = (update: Uint8Array) =>
    this.emit("update", update);
  private mqttTransport: CollabTransport | null = null;
  private mqttUnsubscribe: (() => void) | null = null;
  private mqttDocUpdateHandler:
    | ((update: Uint8Array, origin: unknown) => void)
    | null = null;
  private mqttAwarenessUpdateHandler: (() => void) | null = null;
  private mqttPendingUpdates: Uint8Array[] = [];
  private mqttPendingUpdateBytes = 0;
  private mqttLiveFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private mqttPersistTimer: ReturnType<typeof setInterval> | null = null;
  private mqttAwarenessTimer: ReturnType<typeof setTimeout> | null = null;
  private mqttAwarenessInterval: ReturnType<typeof setInterval> | null = null;
  private mqttSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private mqttHistoryLoad: Promise<void> | null = null;
  private mqttHistoryLoaded = false;
  private mqttConnected = false;
  private mqttLastStatus: CollabMqttStatus | null = null;
  private mqttSynced = false;
  private mqttSyncRequestId: string | null = null;
  private mqttSyncReplyCount = 0;
  private mqttSyncedAt = 0;
  private mqttPersistedStateVector: Uint8Array<ArrayBufferLike> =
    new Uint8Array([0]);
  private mqttLastPublishedOwnClock: number | null = null;
  // Deleting content adds no new Yjs items, so it leaves the state vector
  // (and this client's clock) unchanged. These count local transactions that
  // deleted something, and how many of them a published `p` frame covers, so
  // a change that only deletes (removing a block, undoing an insert) is still
  // persisted.
  private mqttLocalDeletes = 0;
  private mqttPublishedLocalDeletes = 0;
  private mqttAfterTransactionHandler: ((transaction: Y.Transaction) => void) | null = null;
  private mqttPeerReplyCounts = new Map<string, number>();
  private mqttPersistenceInFlight = false;
  private mqttChunkAssembler = new ChunkAssembler((messageId) => {
    this.emit(
      "connection-error",
      new Error(`Timed out assembling MQTT collaboration message ${messageId}`),
    );
  });
  private mqttPageHideHandler: (() => void) | null = null;
  private mqttVisibilityHandler: (() => void) | null = null;

  private defaultConfig: Required<Omit<YjsProviderConfig, "docName">> = {
    resyncInterval: 5000,
    maxBackoffTime: 30000,
    connect: false,
    persistence: true,
    collabDocKey: "",
  };

  constructor(config: YjsProviderConfig) {
    this.docName = config.docName;
    this.ydoc = new Y.Doc();
    this.ydoc.on("update", this.updateEventHandler);
    // Filter out undefined values so they don't override defaults
    const definedConfig = Object.fromEntries(
      Object.entries(config).filter(([, v]) => v !== undefined),
    );
    this.config = {
      ...this.defaultConfig,
      ...definedConfig,
    } as Required<YjsProviderConfig>;

    // Awareness remains available while offline.
    this.awareness = new Awareness(this.ydoc);

    // Set up IndexedDB persistence (only in browser environments)
    if (this.config.persistence && typeof indexedDB !== "undefined") {
      this.indexeddb = new IndexeddbPersistence(this.docName, this.ydoc);
    }

    if (this.config.connect) this.setupMqtt();
  }

  private setupMqtt(): void {
    if (this.mqttUnsubscribe) return;
    if (!this.config.collabDocKey) {
      throw new Error(
        `MQTT transport requires collabDocKey for ${this.docName}`,
      );
    }

    this.mqttTransport = getCollabMqttConnectionManager();
    this.attachMqttDocumentListeners();
    this.mqttUnsubscribe = this.mqttTransport.openRoom(
      this.config.collabDocKey,
      {
        onMessage: (topic, payload) => this.handleMqttMessage(topic, payload),
        onStatus: (status) => this.handleMqttStatus(status),
        onError: (error) => this.emit("connection-error", error),
        onAccessRevoked: (docKey) => this.handleMqttRevocation(docKey),
      },
    );

    this.mqttPersistTimer = setInterval(
      () => void this.flushMqttPersistence(),
      MQTT_PERSIST_FLUSH_MS,
    );
    this.mqttAwarenessInterval = setInterval(
      () => this.publishMqttAwareness(),
      MQTT_AWARENESS_INTERVAL_MS,
    );
    if (typeof window !== "undefined") {
      this.mqttPageHideHandler = () => void this.flushMqttPersistence();
      window.addEventListener("pagehide", this.mqttPageHideHandler);
    }
    if (typeof document !== "undefined") {
      this.mqttVisibilityHandler = () => {
        if (document.visibilityState === "hidden") {
          void this.flushMqttPersistence();
        }
      };
      document.addEventListener("visibilitychange", this.mqttVisibilityHandler);
    }
  }

  private attachMqttDocumentListeners(): void {
    this.mqttDocUpdateHandler = (update, origin) => {
      if (origin === MQTT_REMOTE_ORIGIN) return;
      this.mqttPendingUpdates.push(update.slice());
      this.mqttPendingUpdateBytes += update.byteLength;
      if (this.mqttPendingUpdateBytes >= MQTT_LIVE_FLUSH_BYTES) {
        if (this.mqttLiveFlushTimer) clearTimeout(this.mqttLiveFlushTimer);
        this.mqttLiveFlushTimer = null;
        void this.flushMqttLiveUpdates();
        return;
      }
      if (this.mqttLiveFlushTimer) return;
      this.mqttLiveFlushTimer = setTimeout(
        () => void this.flushMqttLiveUpdates(),
        MQTT_LIVE_FLUSH_MS,
      );
    };
    this.ydoc.on("update", this.mqttDocUpdateHandler);
    this.mqttAfterTransactionHandler = (transaction) => {
      if (transaction.origin === MQTT_REMOTE_ORIGIN) return;
      if (transaction.deleteSet.clients.size > 0) this.mqttLocalDeletes += 1;
    };
    this.ydoc.on("afterTransaction", this.mqttAfterTransactionHandler);
    this.mqttAwarenessUpdateHandler = () => this.scheduleMqttAwareness();
    this.awareness.on("update", this.mqttAwarenessUpdateHandler);
  }

  private detachMqttDocumentListeners(): void {
    if (this.mqttDocUpdateHandler) {
      this.ydoc.off("update", this.mqttDocUpdateHandler);
      this.mqttDocUpdateHandler = null;
    }
    if (this.mqttAfterTransactionHandler) {
      this.ydoc.off("afterTransaction", this.mqttAfterTransactionHandler);
      this.mqttAfterTransactionHandler = null;
    }
    if (this.mqttAwarenessUpdateHandler) {
      this.awareness.off("update", this.mqttAwarenessUpdateHandler);
      this.mqttAwarenessUpdateHandler = null;
    }
  }

  private handleMqttStatus(status: CollabMqttStatus): void {
    if (process.env.NODE_ENV !== "production" && status !== this.mqttLastStatus) {
      console.info(`[Collab] ${this.docName} ${status}`);
    }
    this.mqttLastStatus = status;
    this.mqttConnected = status === "connected";
    if (!this.mqttConnected) {
      this.mqttSynced = false;
      if (this.mqttSyncTimer) clearTimeout(this.mqttSyncTimer);
      this.mqttSyncTimer = null;
      this.emit("sync", false);
    }
    this.emit("status", status);
    if (this.mqttConnected) void this.prepareMqttSync();
  }

  private async prepareMqttSync(): Promise<void> {
    if (!this.mqttHistoryLoaded) {
      if (this.mqttHistoryLoad) return this.mqttHistoryLoad;
      this.mqttHistoryLoad = (async () => {
        await this.indexeddb?.whenSynced;
        const progress = this.indexeddb
          ? await loadHistoryProgress(this.indexeddb)
          : undefined;
        const history = await loadCollabHistory(
          this.config.collabDocKey,
          progress,
        );
        for (const update of history.updates) {
          Y.applyUpdate(this.ydoc, update, MQTT_REMOTE_ORIGIN);
        }
        if (this.indexeddb) {
          await saveHistoryProgress(this.indexeddb, this.ydoc, {
            logCursor: history.logCursor,
            stateVector: history.stateVector,
          });
        }
        this.mqttPersistedStateVector = history.stateVector;
        this.mqttLastPublishedOwnClock = null;
        this.mqttHistoryLoaded = true;
      })();
      try {
        await this.mqttHistoryLoad;
      } catch (error) {
        this.emit(
          "connection-error",
          error instanceof Error ? error : new Error(String(error)),
        );
        return;
      } finally {
        this.mqttHistoryLoad = null;
      }
    }
    if (!this.mqttConnected || !this.mqttTransport) return;
    this.startMqttSyncRequest();
    this.publishMqttAwareness();
    void this.flushMqttLiveUpdates();
    void this.flushMqttPersistence();
  }

  private async publishMqttFrame(
    channel: "u" | "p" | "a" | "q",
    payload: Uint8Array,
  ): Promise<void> {
    const transport = this.mqttTransport;
    const docKey = this.config.collabDocKey;
    if (!transport || !docKey) {
      throw new Error("MQTT collaboration is not configured");
    }
    const frames =
      payload.length > DEFAULT_CHUNK_BYTES
        ? encodeChunkFrames(globalThis.crypto.randomUUID(), payload)
        : [payload];
    await Promise.all(
      frames.map((frame) =>
        transport.publish(docKey, channel, frame),
      ),
    );
  }

  private startMqttSyncRequest(): void {
    if (!this.mqttTransport || !this.config.collabDocKey) return;
    if (this.mqttSyncTimer) clearTimeout(this.mqttSyncTimer);
    this.mqttSyncRequestId = globalThis.crypto.randomUUID();
    this.mqttSyncReplyCount = 0;
    const request = encodeSyncRequestFrame(
      this.mqttSyncRequestId,
      Y.encodeStateVector(this.ydoc),
    );
    void this.publishMqttFrame("q", request)
      .catch((error: unknown) => this.emitMqttError(error));
    this.mqttSyncTimer = setTimeout(
      () => this.markMqttSynced(),
      MQTT_SYNC_TIMEOUT_MS,
    );
  }

  private markMqttSynced(): void {
    if (this.mqttSynced) return;
    if (this.mqttSyncTimer) clearTimeout(this.mqttSyncTimer);
    this.mqttSyncTimer = null;
    this.mqttSynced = true;
    this.mqttSyncedAt = Date.now();
    this.emit("sync", true);
  }

  private handleMqttMessage(topic: string, payload: Uint8Array): void {
    try {
      this.processMqttFrame(topic, decodeCollabFrame(payload));
    } catch (error) {
      this.emitMqttError(error);
    }
  }

  private processMqttFrame(
    topic: string,
    frame: ReturnType<typeof decodeCollabFrame>,
  ): void {
    if (frame.type === "chunk") {
      const assembled = this.mqttChunkAssembler.add(frame);
      if (assembled) {
        this.processMqttFrame(topic, decodeCollabFrame(assembled));
      }
      return;
    }
    if (frame.type === "awareness") {
      awarenessProtocol.applyAwarenessUpdate(
        this.awareness,
        frame.update,
        MQTT_REMOTE_ORIGIN,
      );
      return;
    }
    if (frame.type === "sync") {
      const decoder = decoding.createDecoder(frame.message);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.sync);
      syncProtocol.readSyncMessage(
        decoder,
        encoder,
        this.ydoc,
        MQTT_REMOTE_ORIGIN,
      );
      if (encoding.length(encoder) > 1) {
        const channel = topic.endsWith("/q") ? "q" : "u";
        void this.publishMqttFrame(channel, encoding.toUint8Array(encoder))
          .catch((error: unknown) => this.emitMqttError(error));
      }
      return;
    }
    if (frame.type === "syncRequest") {
      this.handleMqttSyncRequest(frame.requestId, frame.stateVector);
      return;
    }
    if (frame.type === "syncResponse") {
      const observedReplies =
        this.mqttPeerReplyCounts.get(frame.requestId) ?? 0;
      this.mqttPeerReplyCounts.set(frame.requestId, observedReplies + 1);
      if (this.mqttPeerReplyCounts.size > 128) {
        const oldest = this.mqttPeerReplyCounts.keys().next().value;
        if (oldest) this.mqttPeerReplyCounts.delete(oldest);
      }
      if (frame.requestId !== this.mqttSyncRequestId) return;
      if (this.mqttSyncReplyCount >= MQTT_MAX_SYNC_REPLIES) return;
      this.mqttSyncReplyCount++;
      Y.applyUpdate(this.ydoc, frame.update, MQTT_REMOTE_ORIGIN);
      this.markMqttSynced();
      return;
    }
    this.handleMqttControl(frame.message);
  }

  private handleMqttSyncRequest(
    requestId: string,
    stateVector: Uint8Array,
  ): void {
    if (
      !this.mqttTransport ||
      !this.config.collabDocKey ||
      requestId === this.mqttSyncRequestId ||
      !this.mqttSynced ||
      Date.now() - this.mqttSyncedAt < 2000 ||
      (this.mqttPeerReplyCounts.get(requestId) ?? 0) >= MQTT_MAX_SYNC_REPLIES
    ) {
      return;
    }
    const delay = Math.floor(Math.random() * 251);
    setTimeout(() => {
      if (
        !this.mqttConnected ||
        (this.mqttPeerReplyCounts.get(requestId) ?? 0) >=
          MQTT_MAX_SYNC_REPLIES
      ) {
        return;
      }
      const update = Y.encodeStateAsUpdate(this.ydoc, stateVector);
      if (!stateVectorHasChanges(Y.encodeStateVector(this.ydoc), stateVector)) {
        return;
      }
      const response = encodeSyncResponseFrame(requestId, update);
      this.mqttPeerReplyCounts.set(
        requestId,
        (this.mqttPeerReplyCounts.get(requestId) ?? 0) + 1,
      );
      if (this.mqttPeerReplyCounts.size > 128) {
        const oldest = this.mqttPeerReplyCounts.keys().next().value;
        if (oldest) this.mqttPeerReplyCounts.delete(oldest);
      }
      void this.publishMqttFrame("q", response)
        .catch((error: unknown) => this.emitMqttError(error));
    }, delay);
  }

  private handleMqttControl(message: CollabControlMessage): void {
    if (message.kind === "persisted") {
      this.mqttPersistedStateVector = message.stateVector;
      this.mqttLastPublishedOwnClock = null;
    }
    this.emit("control", message);
    if (
      message.kind === "reset" &&
      message.docKey === this.config.collabDocKey
    ) {
      this.resetMqttDocument(message.reason);
    } else if (
      message.kind === "revoked" &&
      message.docKey === this.config.collabDocKey
    ) {
      this.handleMqttRevocation(message.docKey);
    }
  }

  private handleMqttRevocation(docKey: string): void {
    if (docKey !== this.config.collabDocKey) return;
    this.emit("access-revoked", docKey);
    this.disconnect();
    void this.clearLocalPersistence()
      .then(() => this.clear())
      .catch((error: unknown) => this.emitMqttError(error));
  }

  private resetMqttDocument(reason: string): void {
    this.emit("sync", false);
    void this.clearLocalPersistence()
      .then(() => {
        this.clear();
        this.mqttPersistedStateVector = new Uint8Array([0]);
        this.mqttLastPublishedOwnClock = null;
        this.mqttHistoryLoaded = false;
        this.emit("doc-reset", this.ydoc);
        console.warn(`[YjsProvider] ${this.docName} reset by server: ${reason}`);
        if (this.mqttConnected) void this.prepareMqttSync();
      })
      .catch((error: unknown) => this.emitMqttError(error));
  }

  private async flushMqttLiveUpdates(): Promise<void> {
    if (this.mqttLiveFlushTimer) clearTimeout(this.mqttLiveFlushTimer);
    this.mqttLiveFlushTimer = null;
    if (!this.mqttConnected || !this.mqttTransport || !this.config.collabDocKey) {
      return;
    }
    if (this.mqttPendingUpdates.length === 0) return;

    const updates = this.mqttPendingUpdates.splice(0);
    const updateBytes = this.mqttPendingUpdateBytes;
    this.mqttPendingUpdateBytes = 0;
    const merged = Y.mergeUpdates(updates);
    const message = encodeSyncUpdate(merged);
    try {
      await this.publishMqttFrame("u", message);
    } catch (error) {
      this.mqttPendingUpdates.unshift(...updates);
      this.mqttPendingUpdateBytes += updateBytes;
      this.emitMqttError(error);
      return;
    }
    if (this.mqttPendingUpdates.length > 0) {
      this.mqttLiveFlushTimer = setTimeout(
        () => void this.flushMqttLiveUpdates(),
        MQTT_LIVE_FLUSH_MS,
      );
    }
  }

  private scheduleMqttAwareness(): void {
    if (this.mqttAwarenessTimer) return;
    this.mqttAwarenessTimer = setTimeout(() => {
      this.mqttAwarenessTimer = null;
      this.publishMqttAwareness();
    }, MQTT_AWARENESS_FLUSH_MS);
  }

  private publishMqttAwareness(): void {
    if (
      !this.mqttConnected ||
      !this.mqttTransport ||
      !this.config.collabDocKey
    ) {
      return;
    }
    const frame = encodeAwarenessFrame(this.awareness, [
      this.awareness.clientID,
    ]);
    void this.publishMqttFrame("a", frame)
      .catch((error: unknown) => this.emitMqttError(error));
  }

  protected async flushMqttPersistence(): Promise<void> {
    if (
      !this.mqttConnected ||
      !this.mqttHistoryLoaded ||
      !this.mqttTransport ||
      !this.config.collabDocKey
    ) {
      return;
    }
    const ownClock = getClientClock(
      Y.encodeStateVector(this.ydoc),
      this.ydoc.clientID,
    );
    if (
      !this.hasUnpublishedLocalDeletes() &&
      (ownClock <=
        getClientClock(this.mqttPersistedStateVector, this.ydoc.clientID) ||
        (this.mqttLastPublishedOwnClock !== null &&
          ownClock <= this.mqttLastPublishedOwnClock))
    ) {
      return;
    }
    if (this.mqttPersistenceInFlight) return;
    const localDeletes = this.mqttLocalDeletes;
    const ownChangesStateVector = stateVectorForOwnChanges(
      this.ydoc,
      this.mqttPersistedStateVector,
    );
    const update = Y.encodeStateAsUpdate(this.ydoc, ownChangesStateVector);
    this.mqttPersistenceInFlight = true;
    try {
      // The persist rule and compactor read `p` payloads as sync frames, like
      // live `u` updates. A bare Yjs update is rejected there and the server
      // answers with a reset that clears the document.
      await this.publishMqttFrame("p", encodeSyncUpdate(update));
      this.mqttLastPublishedOwnClock = ownClock;
      // The update carries the document's whole delete set.
      this.mqttPublishedLocalDeletes = Math.max(this.mqttPublishedLocalDeletes, localDeletes);
    } catch (error) {
      this.emitMqttError(error);
    } finally {
      this.mqttPersistenceInFlight = false;
    }
  }

  private hasUnpublishedLocalDeletes(): boolean {
    return this.mqttLocalDeletes > this.mqttPublishedLocalDeletes;
  }

  async waitForPersistence(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.persistOnce();
        return;
      } catch (error) {
        if (
          !(error instanceof CollabInterruptedError) ||
          attempt >= MQTT_PERSIST_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  private waitForMqttConnection(): Promise<void> {
    if (this.mqttConnected) return Promise.resolve();
    if (!this.mqttUnsubscribe) {
      return Promise.reject(
        new Error("Cannot publish while collaboration is disconnected"),
      );
    }
    return new Promise<void>((resolve, reject) => {
      const onStatus = (status: CollabMqttStatus) => {
        if (status !== "connected") return;
        clearTimeout(timeout);
        this.off("status", onStatus);
        resolve();
      };
      const timeout = setTimeout(() => {
        this.off("status", onStatus);
        reject(new Error("Cannot publish while collaboration is disconnected"));
      }, MQTT_RECONNECT_WAIT_MS);
      this.on("status", onStatus);
    });
  }

  private async persistOnce(): Promise<void> {
    await this.waitForMqttConnection();
    if (!this.mqttHistoryLoaded) {
      await this.prepareMqttSync();
    }
    if (!this.mqttConnected || !this.mqttHistoryLoaded) {
      throw new Error("Collaboration history is not ready to publish");
    }

    const targetStateVector = Y.encodeStateVector(this.ydoc);
    // Deletions made so far must be in a published frame before the
    // acknowledgement that follows it counts.
    const targetLocalDeletes = this.mqttLocalDeletes;
    const deletesPersisted = () => this.mqttPublishedLocalDeletes >= targetLocalDeletes;
    if (
      !stateVectorHasChanges(targetStateVector, this.mqttPersistedStateVector) &&
      deletesPersisted()
    ) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timeout);
        this.off("control", onControl);
        this.off("status", onStatus);
        this.off("connection-error", onConnectionError);
      };
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const onControl = (message: CollabControlMessage) => {
        if (
          message.kind === "persisted" &&
          !stateVectorHasChanges(targetStateVector, message.stateVector) &&
          deletesPersisted()
        ) {
          finish();
        }
      };
      const onStatus = (status: CollabMqttStatus) => {
        if (status !== "connected") {
          finish(
            new CollabInterruptedError(
              "Collaboration disconnected before publish completed",
            ),
          );
        }
      };
      const onConnectionError = (error: Error) =>
        finish(new CollabInterruptedError(error.message));
      const timeout = setTimeout(
        () =>
          finish(
            new Error(
              `Timed out waiting for collaboration changes to persist for ${this.docName}`,
            ),
          ),
        MQTT_PERSIST_ACK_TIMEOUT_MS,
      );

      this.on("control", onControl);
      this.on("status", onStatus);
      this.on("connection-error", onConnectionError);

      if (
        !stateVectorHasChanges(targetStateVector, this.mqttPersistedStateVector) &&
        deletesPersisted()
      ) {
        finish();
        return;
      }

      void this.flushMqttPersistence();
    });
  }

  private emitMqttError(error: unknown): void {
    this.emit(
      "connection-error",
      error instanceof Error ? error : new Error(String(error)),
    );
  }

  private stopMqtt(): void {
    const wasConnected = this.mqttConnected;
    const wasSynced = this.mqttSynced;
    this.mqttUnsubscribe?.();
    this.mqttUnsubscribe = null;
    this.detachMqttDocumentListeners();
    for (const timer of [
      this.mqttLiveFlushTimer,
      this.mqttAwarenessTimer,
      this.mqttSyncTimer,
    ]) {
      if (timer) clearTimeout(timer);
    }
    for (const timer of [
      this.mqttPersistTimer,
      this.mqttAwarenessInterval,
    ]) {
      if (timer) clearInterval(timer);
    }
    this.mqttLiveFlushTimer = null;
    this.mqttAwarenessTimer = null;
    this.mqttSyncTimer = null;
    this.mqttPersistTimer = null;
    this.mqttAwarenessInterval = null;
    if (this.mqttPageHideHandler) {
      window.removeEventListener("pagehide", this.mqttPageHideHandler);
      this.mqttPageHideHandler = null;
    }
    if (this.mqttVisibilityHandler) {
      document.removeEventListener(
        "visibilitychange",
        this.mqttVisibilityHandler,
      );
      this.mqttVisibilityHandler = null;
    }
    this.mqttChunkAssembler.clear();
    this.mqttConnected = false;
    this.mqttSynced = false;
    if (wasConnected) this.emit("status", "disconnected");
    if (wasSynced) this.emit("sync", false);
  }

  /**
   * Get the underlying Y.Doc
   */
  getDoc(): Y.Doc {
    return this.ydoc;
  }

  /**
   * Get a Y.Map from the document
   */
  getMap(name: string): Y.Map<any> {
    return this.ydoc.getMap(name);
  }

  /**
   * Get a Y.Array from the document
   */
  getArray(name: string): Y.Array<any> {
    return this.ydoc.getArray(name);
  }

  /**
   * Get a Y.Text from the document
   */
  getText(name: string): Y.Text {
    return this.ydoc.getText(name);
  }

  /**
   * Get awareness for presence tracking
   */
  getAwareness(): Awareness {
    return this.awareness;
  }

  /**
   * Set local awareness state (user presence, cursor position, etc.)
   */
  setAwareness(state: Record<string, any>): void {
    this.awareness.setLocalState(state);
  }

  /**
   * Get awareness state for a specific client
   */
  getClientState(clientId: number): Record<string, any> | null {
    return this.awareness.getStates().get(clientId) || null;
  }

  /**
   * Get all connected clients
   */
  getConnectedClients(): number[] {
    return Array.from(this.awareness.getStates().keys());
  }

  /**
   * Check if synced with server
   */
  isSynced(): boolean {
    return this.mqttSynced;
  }

  isConnected(): boolean {
    return this.mqttConnected;
  }

  /**
   * Manually trigger reconnection
   */
  reconnect(): void {
    this.setupMqtt();
  }

  /**
   * Disconnect from MQTT
   */
  disconnect(): void {
    this.stopMqtt();
  }

  /**
   * Get the encoded state (snapshot) for persistence
   */
  getState(): Uint8Array {
    return Y.encodeStateAsUpdate(this.ydoc);
  }

  /**
   * Get state vector for diff updates
   */
  getStateVector(): Uint8Array {
    return Y.encodeStateVector(this.ydoc);
  }

  /**
   * Apply an update from another client.
   * Guarded against corrupt data — returns false if the update failed to apply.
   */
  applyUpdate(update: Uint8Array): boolean {
    try {
      Y.applyUpdate(this.ydoc, update);
      return true;
    } catch (err) {
      console.warn(
        `[YjsProvider] ${this.docName} failed to apply update (corrupt data):`,
        (err as Error).message,
      );
      return false;
    }
  }

  /**
   * Subscribe to awareness changes
   */
  onAwarenessChange(callback: (changes: any) => void): () => void {
    this.awareness.on("change", callback);
    return () => {
      this.awareness.off("change", callback);
    };
  }

  /**
   * Subscribe to update events
   */
  onUpdate(callback: (update: Uint8Array, origin: any) => void): () => void {
    const updateHandler = (update: Uint8Array, origin: any) => {
      callback(update, origin);
    };
    this.ydoc.on("update", updateHandler);
    return () => {
      this.ydoc.off("update", updateHandler);
    };
  }

  /**
   * Clear all data locally
   */
  clear(): void {
    Y.transact(
      this.ydoc,
      () => {
      // Remove all maps and arrays
      this.ydoc.share.forEach((value) => {
        if (value instanceof Y.Map) {
          Array.from(value.keys()).forEach((k) => value.delete(k));
        } else if (value instanceof Y.Array) {
          value.delete(0, value.length);
        } else if (value instanceof Y.Text) {
          value.delete(0, value.length);
        } else if (value instanceof Y.XmlFragment) {
          value.delete(0, value.length);
        }
      });
      },
      MQTT_REMOTE_ORIGIN,
    );
  }

  /**
   * Clear local IndexedDB persistence for this document.
   * Used to recover from corrupt state without replaying bad data on reconnect.
   */
  async clearLocalPersistence(): Promise<void> {
    if (this.indexeddb) {
      await this.indexeddb.clearData();
      console.log(
        `[YjsProvider] Cleared IndexedDB persistence for "${this.docName}"`,
      );
    }
  }

  /**
   * Subscribe to provider events (e.g., 'doc-reset' when Y.Doc is replaced)
   */
  on(event: string, callback: (...args: any[]) => void): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
  }

  /**
   * Unsubscribe from provider events
   */
  off(event: string, callback: (...args: any[]) => void): void {
    this.listeners.get(event)?.delete(callback);
  }

  private emit(event: string, ...args: any[]): void {
    this.listeners.get(event)?.forEach((cb) => {
      try {
        cb(...args);
      } catch (e) {
        console.warn(`[YjsProvider] Error in ${event} listener:`, e);
      }
    });
  }

  /**
   * Destroy provider and clean up resources
   */
  destroy(): void {
    this.stopMqtt();
    this.ydoc.off("update", this.updateEventHandler);
    if (this.indexeddb) {
      this.indexeddb.destroy();
    }
    this.awareness.destroy();
    this.ydoc.destroy();
    this.listeners.clear();
  }
}

export default YjsDocProvider;
