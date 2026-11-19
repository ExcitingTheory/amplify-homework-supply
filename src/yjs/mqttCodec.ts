import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import type { Awareness } from "y-protocols/awareness";
import type { Doc } from "yjs";

export const COLLAB_FRAME_TYPE = {
  sync: 0,
  awareness: 1,
  syncRequest: 2,
  syncResponse: 3,
  chunk: 100,
  control: 101,
} as const;

export const COLLAB_CONTROL_KIND = {
  retract: 0,
  reset: 1,
  persisted: 2,
  revoked: 3,
} as const;

export const DEFAULT_CHUNK_BYTES = 120 * 1024;
export const MAX_REASSEMBLED_MESSAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IN_FLIGHT_CHUNK_MESSAGES = 4;
export const CHUNK_ASSEMBLY_TIMEOUT_MS = 15_000;

export type CollabControlMessage =
  | { kind: "retract"; messageId: string }
  | { kind: "reset"; reason: string; docKey: string }
  | { kind: "persisted"; stateVector: Uint8Array }
  | { kind: "revoked"; docKey: string };

export type DecodedCollabFrame =
  | { type: "sync"; message: Uint8Array }
  | { type: "awareness"; update: Uint8Array }
  | { type: "syncRequest"; requestId: string; stateVector: Uint8Array }
  | { type: "syncResponse"; requestId: string; update: Uint8Array }
  | {
      type: "chunk";
      messageId: string;
      index: number;
      total: number;
      payload: Uint8Array;
    }
  | { type: "control"; message: CollabControlMessage };

function finishFrame(
  encoder: ReturnType<typeof encoding.createEncoder>,
): Uint8Array {
  return encoding.toUint8Array(encoder);
}

function writeString(
  encoder: ReturnType<typeof encoding.createEncoder>,
  value: string,
  field: string,
) {
  if (!value) {
    throw new Error(`${field} must not be empty`);
  }
  encoding.writeVarString(encoder, value);
}

function assertNoTrailingBytes(
  decoder: ReturnType<typeof decoding.createDecoder>,
  frameType: string,
) {
  if (decoding.hasContent(decoder)) {
    throw new Error(`Unexpected trailing bytes in ${frameType} frame`);
  }
}

function encodeControlBody(
  encoder: ReturnType<typeof encoding.createEncoder>,
  message: CollabControlMessage,
) {
  switch (message.kind) {
    case "retract":
      encoding.writeVarUint(encoder, COLLAB_CONTROL_KIND.retract);
      writeString(encoder, message.messageId, "messageId");
      return;
    case "reset":
      encoding.writeVarUint(encoder, COLLAB_CONTROL_KIND.reset);
      writeString(encoder, message.reason, "reason");
      writeString(encoder, message.docKey, "docKey");
      return;
    case "persisted":
      if (message.stateVector.length === 0) {
        throw new Error("stateVector must not be empty");
      }
      encoding.writeVarUint(encoder, COLLAB_CONTROL_KIND.persisted);
      encoding.writeVarUint8Array(encoder, message.stateVector);
      return;
    case "revoked":
      encoding.writeVarUint(encoder, COLLAB_CONTROL_KIND.revoked);
      writeString(encoder, message.docKey, "docKey");
      return;
  }
}

export function encodeSyncStep1(doc: Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.sync);
  syncProtocol.writeSyncStep1(encoder, doc);
  return finishFrame(encoder);
}

export function encodeSyncStep2(
  doc: Doc,
  stateVector?: Uint8Array,
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.sync);
  syncProtocol.writeSyncStep2(encoder, doc, stateVector);
  return finishFrame(encoder);
}

export function encodeSyncUpdate(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.sync);
  syncProtocol.writeUpdate(encoder, update);
  return finishFrame(encoder);
}

export function encodeAwarenessFrame(
  awareness: Awareness,
  clientIds: number[],
): Uint8Array {
  if (clientIds.length === 0) {
    throw new Error("At least one awareness client ID is required");
  }

  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.awareness);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(awareness, clientIds),
  );
  return finishFrame(encoder);
}

export function encodeSyncRequestFrame(
  requestId: string,
  stateVector: Uint8Array,
): Uint8Array {
  if (!requestId) throw new Error("requestId must not be empty");
  if (stateVector.length === 0) {
    throw new Error("stateVector must not be empty");
  }
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.syncRequest);
  encoding.writeVarString(encoder, requestId);
  encoding.writeVarUint8Array(encoder, stateVector);
  return finishFrame(encoder);
}

export function encodeSyncResponseFrame(
  requestId: string,
  update: Uint8Array,
): Uint8Array {
  if (!requestId) throw new Error("requestId must not be empty");
  if (update.length === 0) throw new Error("update must not be empty");
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.syncResponse);
  encoding.writeVarString(encoder, requestId);
  encoding.writeVarUint8Array(encoder, update);
  return finishFrame(encoder);
}

export function encodeChunkFrame(
  messageId: string,
  index: number,
  total: number,
  payload: Uint8Array,
): Uint8Array {
  if (!messageId) {
    throw new Error("messageId must not be empty");
  }
  if (
    !Number.isSafeInteger(total) ||
    total < 1 ||
    total > MAX_REASSEMBLED_MESSAGE_BYTES ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= total
  ) {
    throw new Error("Chunk index and total are invalid");
  }
  if (payload.length === 0) {
    throw new Error("Chunk payload must not be empty");
  }
  if (payload.length > DEFAULT_CHUNK_BYTES) {
    throw new Error(`Chunk payload exceeds ${DEFAULT_CHUNK_BYTES} bytes`);
  }

  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.chunk);
  encoding.writeVarString(encoder, messageId);
  encoding.writeVarUint(encoder, index);
  encoding.writeVarUint(encoder, total);
  encoding.writeVarUint8Array(encoder, payload);
  return finishFrame(encoder);
}

export function encodeChunkFrames(
  messageId: string,
  payload: Uint8Array,
): Uint8Array[] {
  if (!messageId) {
    throw new Error("messageId must not be empty");
  }
  if (payload.length === 0) {
    throw new Error("Payload must not be empty");
  }
  if (payload.length > MAX_REASSEMBLED_MESSAGE_BYTES) {
    throw new Error(
      `Payload exceeds ${MAX_REASSEMBLED_MESSAGE_BYTES} bytes`,
    );
  }

  const total = Math.ceil(payload.length / DEFAULT_CHUNK_BYTES);
  return Array.from({ length: total }, (_, index) => {
    const start = index * DEFAULT_CHUNK_BYTES;
    return encodeChunkFrame(
      messageId,
      index,
      total,
      payload.subarray(
        start,
        Math.min(start + DEFAULT_CHUNK_BYTES, payload.length),
      ),
    );
  });
}

export function encodeControlFrame(
  message: CollabControlMessage,
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.control);
  encodeControlBody(encoder, message);
  return finishFrame(encoder);
}

function decodeControlMessage(
  decoder: ReturnType<typeof decoding.createDecoder>,
): CollabControlMessage {
  const kind = decoding.readVarUint(decoder);
  switch (kind) {
    case COLLAB_CONTROL_KIND.retract: {
      const messageId = decoding.readVarString(decoder);
      if (!messageId) throw new Error("retract messageId must not be empty");
      return { kind: "retract", messageId };
    }
    case COLLAB_CONTROL_KIND.reset: {
      const reason = decoding.readVarString(decoder);
      if (!reason) throw new Error("reset reason must not be empty");
      const docKey = decoding.readVarString(decoder);
      if (!docKey) throw new Error("reset docKey must not be empty");
      return { kind: "reset", reason, docKey };
    }
    case COLLAB_CONTROL_KIND.persisted: {
      const stateVector = decoding.readVarUint8Array(decoder);
      if (stateVector.length === 0) {
        throw new Error("persisted stateVector must not be empty");
      }
      return { kind: "persisted", stateVector };
    }
    case COLLAB_CONTROL_KIND.revoked: {
      const docKey = decoding.readVarString(decoder);
      if (!docKey) throw new Error("revoked docKey must not be empty");
      return { kind: "revoked", docKey };
    }
    default:
      throw new Error(`Unknown control message kind: ${kind}`);
  }
}

export function decodeCollabFrame(frame: Uint8Array): DecodedCollabFrame {
  if (!(frame instanceof Uint8Array) || frame.length === 0) {
    throw new Error("Collaboration frame must be a non-empty Uint8Array");
  }

  const decoder = decoding.createDecoder(frame);
  const type = decoding.readVarUint(decoder);

  switch (type) {
    case COLLAB_FRAME_TYPE.sync: {
      const message = decoding.readTailAsUint8Array(decoder).slice();
      if (message.length === 0) {
        throw new Error("Sync frame must contain a y-protocol message");
      }
      return { type: "sync", message };
    }
    case COLLAB_FRAME_TYPE.awareness: {
      const update = decoding.readVarUint8Array(decoder).slice();
      assertNoTrailingBytes(decoder, "awareness");
      return { type: "awareness", update };
    }
    case COLLAB_FRAME_TYPE.syncRequest: {
      const requestId = decoding.readVarString(decoder);
      const stateVector = decoding.readVarUint8Array(decoder).slice();
      assertNoTrailingBytes(decoder, "sync request");
      if (!requestId || stateVector.length === 0) {
        throw new Error("Sync request fields must not be empty");
      }
      return { type: "syncRequest", requestId, stateVector };
    }
    case COLLAB_FRAME_TYPE.syncResponse: {
      const requestId = decoding.readVarString(decoder);
      const update = decoding.readVarUint8Array(decoder).slice();
      assertNoTrailingBytes(decoder, "sync response");
      if (!requestId || update.length === 0) {
        throw new Error("Sync response fields must not be empty");
      }
      return { type: "syncResponse", requestId, update };
    }
    case COLLAB_FRAME_TYPE.chunk: {
      const messageId = decoding.readVarString(decoder);
      const index = decoding.readVarUint(decoder);
      const total = decoding.readVarUint(decoder);
      const payload = decoding.readVarUint8Array(decoder).slice();
      assertNoTrailingBytes(decoder, "chunk");
      if (!messageId) throw new Error("Chunk messageId must not be empty");
      if (
        total < 1 ||
        total > MAX_REASSEMBLED_MESSAGE_BYTES ||
        index >= total
      ) {
        throw new Error("Chunk index and total are invalid");
      }
      if (payload.length === 0) {
        throw new Error("Chunk payload must not be empty");
      }
      if (payload.length > DEFAULT_CHUNK_BYTES) {
        throw new Error(`Chunk payload exceeds ${DEFAULT_CHUNK_BYTES} bytes`);
      }
      return { type: "chunk", messageId, index, total, payload };
    }
    case COLLAB_FRAME_TYPE.control: {
      const message = decodeControlMessage(decoder);
      assertNoTrailingBytes(decoder, "control");
      return { type: "control", message };
    }
    default:
      throw new Error(`Unknown collaboration frame type: ${type}`);
  }
}

type ChunkFrame = Extract<DecodedCollabFrame, { type: "chunk" }>;

interface PendingChunkAssembly {
  total: number;
  chunks: Map<number, Uint8Array>;
  byteLength: number;
}

export class ChunkAssembler {
  private readonly pending = new Map<
    string,
    {
      assembly: PendingChunkAssembly;
      timeout: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(private readonly onTimeout: (messageId: string) => void) {}

  add(chunk: ChunkFrame): Uint8Array | null {
    if (
      !chunk.messageId ||
      !Number.isSafeInteger(chunk.total) ||
      chunk.total < 1 ||
      chunk.total > MAX_REASSEMBLED_MESSAGE_BYTES ||
      !Number.isSafeInteger(chunk.index) ||
      chunk.index < 0 ||
      chunk.index >= chunk.total ||
      chunk.payload.length === 0 ||
      chunk.payload.length > DEFAULT_CHUNK_BYTES
    ) {
      throw new Error("Invalid chunk frame");
    }

    let pending = this.pending.get(chunk.messageId);
    if (!pending) {
      if (this.pending.size >= MAX_IN_FLIGHT_CHUNK_MESSAGES) {
        throw new Error("Too many chunk messages are being assembled");
      }
      const assembly: PendingChunkAssembly = {
        total: chunk.total,
        chunks: new Map(),
        byteLength: 0,
      };
      pending = {
        assembly,
        timeout: setTimeout(
          () => this.expire(chunk.messageId, assembly),
          CHUNK_ASSEMBLY_TIMEOUT_MS,
        ),
      };
      this.pending.set(chunk.messageId, pending);
    } else if (pending.assembly.total !== chunk.total) {
      this.remove(chunk.messageId, pending.assembly);
      throw new Error("Chunk total changed during assembly");
    }

    const assembly = pending.assembly;
    const previous = assembly.chunks.get(chunk.index);
    if (previous) {
      if (this.hasSameBytes(previous, chunk.payload)) return null;
      this.remove(chunk.messageId, assembly);
      throw new Error("Conflicting duplicate chunk");
    }

    if (
      assembly.byteLength + chunk.payload.length >
      MAX_REASSEMBLED_MESSAGE_BYTES
    ) {
      this.remove(chunk.messageId, assembly);
      throw new Error("Reassembled message exceeds the configured limit");
    }

    assembly.chunks.set(chunk.index, chunk.payload.slice());
    assembly.byteLength += chunk.payload.length;
    if (assembly.chunks.size !== assembly.total) return null;

    const message = new Uint8Array(assembly.byteLength);
    let offset = 0;
    for (let index = 0; index < assembly.total; index++) {
      const part = assembly.chunks.get(index);
      if (!part) {
        this.remove(chunk.messageId, assembly);
        throw new Error("Chunk assembly is missing a part");
      }
      message.set(part, offset);
      offset += part.length;
    }
    this.remove(chunk.messageId, assembly);
    return message;
  }

  clear(): void {
    for (const [messageId, pending] of this.pending) {
      this.remove(messageId, pending.assembly);
    }
  }

  private expire(messageId: string, assembly: PendingChunkAssembly): void {
    if (this.pending.get(messageId)?.assembly !== assembly) return;
    this.pending.delete(messageId);
    this.onTimeout(messageId);
  }

  private remove(messageId: string, assembly: PendingChunkAssembly): void {
    const pending = this.pending.get(messageId);
    if (pending?.assembly === assembly) {
      clearTimeout(pending.timeout);
      this.pending.delete(messageId);
    }
  }

  private hasSameBytes(left: Uint8Array, right: Uint8Array): boolean {
    return (
      left.length === right.length &&
      left.every((value, index) => value === right[index])
    );
  }
}
