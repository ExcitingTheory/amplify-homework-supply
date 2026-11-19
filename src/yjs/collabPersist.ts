import * as decoding from "lib0/decoding";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { decodeCollabFrame } from "./mqttCodec";

export type CollabPersistPayload =
  | { type: "update"; update: Uint8Array }
  | {
      type: "chunk";
      messageId: string;
      index: number;
      total: number;
      payload: Uint8Array;
    };

/**
 * Decodes a `p` payload: a sync frame carrying one Yjs update, or one chunk of
 * such a frame. Throws on anything else, including invalid Yjs updates.
 */
export function decodeCollabPersistPayload(bytes: Uint8Array): CollabPersistPayload {
  const frame = decodeCollabFrame(bytes);
  if (frame.type === "chunk") {
    return frame;
  }
  if (frame.type !== "sync") {
    throw new Error(`Persist payload must be a sync frame, received ${frame.type}`);
  }
  const decoder = decoding.createDecoder(frame.message);
  const messageType = decoding.readVarUint(decoder);
  if (
    messageType !== syncProtocol.messageYjsUpdate &&
    messageType !== syncProtocol.messageYjsSyncStep2
  ) {
    throw new Error("Persist payload must contain a Yjs update");
  }
  const update = decoding.readVarUint8Array(decoder).slice();
  if (decoding.hasContent(decoder)) {
    throw new Error("Unexpected trailing bytes in persist payload");
  }
  Y.decodeUpdate(update);
  return { type: "update", update };
}

/** Reassembles chunk payloads (already decoded) into the original frame bytes. */
export function assembleCollabChunks(
  chunks: Array<Extract<CollabPersistPayload, { type: "chunk" }>>,
): Uint8Array | null {
  if (chunks.length === 0) return null;
  const total = chunks[0].total;
  const parts = new Map<number, Uint8Array>();
  for (const chunk of chunks) {
    if (chunk.total !== total || chunk.messageId !== chunks[0].messageId) {
      throw new Error("Chunk set is inconsistent");
    }
    parts.set(chunk.index, chunk.payload);
  }
  if (parts.size !== total) return null;
  const length = [...parts.values()].reduce((sum, part) => sum + part.length, 0);
  const assembled = new Uint8Array(length);
  let offset = 0;
  for (let index = 0; index < total; index++) {
    const part = parts.get(index)!;
    assembled.set(part, offset);
    offset += part.length;
  }
  return assembled;
}
