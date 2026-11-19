import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import { Awareness } from "y-protocols/awareness";
import {
  CHUNK_ASSEMBLY_TIMEOUT_MS,
  COLLAB_FRAME_TYPE,
  COLLAB_CONTROL_KIND,
  ChunkAssembler,
  DEFAULT_CHUNK_BYTES,
  decodeCollabFrame,
  encodeAwarenessFrame,
  encodeChunkFrame,
  encodeChunkFrames,
  encodeControlFrame,
  encodeSyncStep1,
  encodeSyncStep2,
  encodeSyncUpdate,
  encodeSyncRequestFrame,
  encodeSyncResponseFrame,
  MAX_IN_FLIGHT_CHUNK_MESSAGES,
  MAX_REASSEMBLED_MESSAGE_BYTES,
  type CollabControlMessage,
} from "../mqttCodec";

describe("MQTT collaboration codec", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("encodes Yjs sync steps and updates with the standard outer message type", () => {
    const sender = new Y.Doc();
    const receiver = new Y.Doc();
    sender.getText("body").insert(0, "sync");

    const step1 = decodeCollabFrame(encodeSyncStep1(receiver));
    expect(step1.type).toBe("sync");
    if (step1.type === "sync") {
      const step1Response = encoding.createEncoder();
      syncProtocol.readSyncMessage(
        decoding.createDecoder(step1.message),
        step1Response,
        sender,
        null,
      );
      expect(encoding.length(step1Response)).toBeGreaterThan(0);
    }

    const step2 = decodeCollabFrame(
      encodeSyncStep2(sender, Y.encodeStateVector(receiver)),
    );
    expect(step2.type).toBe("sync");
    if (step2.type === "sync") {
      syncProtocol.readSyncMessage(
        decoding.createDecoder(step2.message),
        encoding.createEncoder(),
        receiver,
        null,
      );
    }
    expect(receiver.getText("body").toString()).toBe("sync");

    sender.getText("body").insert(4, " update");
    const update = decodeCollabFrame(
      encodeSyncUpdate(
        Y.encodeStateAsUpdate(sender, Y.encodeStateVector(receiver)),
      ),
    );
    expect(update.type).toBe("sync");
    if (update.type === "sync") {
      syncProtocol.readSyncMessage(
        decoding.createDecoder(update.message),
        encoding.createEncoder(),
        receiver,
        null,
      );
    }
    expect(receiver.getText("body").toString()).toBe("sync update");

    sender.destroy();
    receiver.destroy();
  });

  it("frames awareness updates without changing their binary payload", () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const receiverDoc = new Y.Doc();
    const receiverAwareness = new Awareness(receiverDoc);
    awareness.setLocalState({ user: { name: "Ada" } });

    const frame = decodeCollabFrame(
      encodeAwarenessFrame(awareness, [doc.clientID]),
    );

    expect(frame.type).toBe("awareness");
    if (frame.type !== "awareness") {
      throw new Error("Expected an awareness frame");
    }
    expect(frame.update.length).toBeGreaterThan(0);
    awarenessProtocol.applyAwarenessUpdate(
      receiverAwareness,
      frame.update,
      "test",
    );
    expect(receiverAwareness.getStates().get(doc.clientID)).toEqual({
      user: { name: "Ada" },
    });

    awareness.destroy();
    doc.destroy();
    receiverAwareness.destroy();
    receiverDoc.destroy();
  });

  it("encodes request-correlated sync frames for bounded peer responses", () => {
    const stateVector = Uint8Array.from([1, 2, 3]);
    const update = Uint8Array.from([4, 5, 6]);

    expect(
      decodeCollabFrame(encodeSyncRequestFrame("request-1", stateVector)),
    ).toEqual({
      type: "syncRequest",
      requestId: "request-1",
      stateVector,
    });
    expect(
      decodeCollabFrame(encodeSyncResponseFrame("request-1", update)),
    ).toEqual({
      type: "syncResponse",
      requestId: "request-1",
      update,
    });
  });

  it("splits binary payloads at the configured chunk boundary", () => {
    const payload = Uint8Array.from(
      { length: DEFAULT_CHUNK_BYTES + 3 },
      (_, index) => index % 256,
    );
    const frames = encodeChunkFrames("message-1", payload);
    const chunks = frames.map((frame) => decodeCollabFrame(frame));

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({
      type: "chunk",
      messageId: "message-1",
      index: 0,
      total: 2,
    });
    expect(chunks[1]).toMatchObject({
      type: "chunk",
      messageId: "message-1",
      index: 1,
      total: 2,
    });
    expect(
      chunks.map((chunk) =>
        chunk.type === "chunk" ? chunk.payload.length : 0,
      ),
    ).toEqual([DEFAULT_CHUNK_BYTES, 3]);
  });

  it("reassembles chunks out of order and ignores identical duplicates", () => {
    const payload = Uint8Array.of(0, 0xff, 2, 3);
    const first = decodeCollabFrame(
      encodeChunkFrame("message-2", 0, 2, payload.subarray(0, 2)),
    );
    const second = decodeCollabFrame(
      encodeChunkFrame("message-2", 1, 2, payload.subarray(2)),
    );
    if (first.type !== "chunk" || second.type !== "chunk") {
      throw new Error("Expected chunk frames");
    }

    const assembler = new ChunkAssembler(() => {});
    expect(assembler.add(second)).toBeNull();
    expect(assembler.add(second)).toBeNull();
    expect(assembler.add(first)).toEqual(payload);
    assembler.clear();
  });

  it("discards timed-out assemblies and enforces in-flight and size limits", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const assembler = new ChunkAssembler(onTimeout);
    const first = decodeCollabFrame(
      encodeChunkFrame("timed", 0, 2, Uint8Array.of(1)),
    );
    const late = decodeCollabFrame(
      encodeChunkFrame("timed", 1, 2, Uint8Array.of(2)),
    );
    if (first.type !== "chunk" || late.type !== "chunk") {
      throw new Error("Expected chunk frames");
    }

    expect(assembler.add(first)).toBeNull();
    vi.advanceTimersByTime(CHUNK_ASSEMBLY_TIMEOUT_MS);
    expect(onTimeout).toHaveBeenCalledWith("timed");
    expect(assembler.add(late)).toBeNull();
    assembler.clear();

    const inFlight = new ChunkAssembler(() => {});
    for (let index = 0; index < MAX_IN_FLIGHT_CHUNK_MESSAGES; index++) {
      const chunk = decodeCollabFrame(
        encodeChunkFrame(`pending-${index}`, 0, 2, Uint8Array.of(index)),
      );
      if (chunk.type === "chunk") inFlight.add(chunk);
    }
    const overflow = decodeCollabFrame(
      encodeChunkFrame("pending-overflow", 0, 2, Uint8Array.of(1)),
    );
    if (overflow.type !== "chunk") {
      throw new Error("Expected a chunk frame");
    }
    expect(() => inFlight.add(overflow)).toThrow(
      "Too many chunk messages are being assembled",
    );
    inFlight.clear();

    const oversizedTotal = {
      type: "chunk" as const,
      messageId: "oversized",
      index: 0,
      total: MAX_REASSEMBLED_MESSAGE_BYTES + 1,
      payload: Uint8Array.of(1),
    };
    expect(() => new ChunkAssembler(() => {}).add(oversizedTotal)).toThrow(
      "Invalid chunk frame",
    );
  });

  it("discards an assembly when a duplicate index carries different bytes", () => {
    const assembler = new ChunkAssembler(() => {});
    const first = decodeCollabFrame(
      encodeChunkFrame("conflict", 0, 2, Uint8Array.of(1)),
    );
    const conflicting = decodeCollabFrame(
      encodeChunkFrame("conflict", 0, 2, Uint8Array.of(2)),
    );
    if (first.type !== "chunk" || conflicting.type !== "chunk") {
      throw new Error("Expected chunk frames");
    }

    expect(assembler.add(first)).toBeNull();
    expect(() => assembler.add(conflicting)).toThrow(
      "Conflicting duplicate chunk",
    );
    assembler.clear();
  });

  it("rejects a reassembled message that exceeds the byte limit", () => {
    const assembler = new ChunkAssembler(() => {});
    const total = Math.ceil(
      (MAX_REASSEMBLED_MESSAGE_BYTES + 1) / DEFAULT_CHUNK_BYTES,
    );
    let remainingBytes = MAX_REASSEMBLED_MESSAGE_BYTES + 1;

    for (let index = 0; index < total; index++) {
      const length = Math.min(DEFAULT_CHUNK_BYTES, remainingBytes);
      const frame = decodeCollabFrame(
        encodeChunkFrame(
          "over-limit",
          index,
          total,
          new Uint8Array(length),
        ),
      );
      if (frame.type !== "chunk") {
        throw new Error("Expected a chunk frame");
      }

      if (remainingBytes > length) {
        expect(assembler.add(frame)).toBeNull();
      } else {
        expect(() => assembler.add(frame)).toThrow(
          "Reassembled message exceeds the configured limit",
        );
      }
      remainingBytes -= length;
    }

    assembler.clear();
  });

  const controlMessages: CollabControlMessage[] = [
    { kind: "retract", messageId: "message-1" },
    {
      kind: "reset",
      reason: "corrupt update",
      docKey: "unit:unit-1",
    },
    { kind: "persisted", stateVector: Uint8Array.of(0, 1, 2) },
    { kind: "revoked", docKey: "unit.unit-1" },
  ];

  it.each(controlMessages)("round-trips a control message", (message) => {
    const frame = decodeCollabFrame(encodeControlFrame(message));
    expect(frame).toEqual({ type: "control", message });
  });

  it("rejects unknown message types and malformed chunk metadata", () => {
    const unknownFrame = encoding.encode((encoder) => {
      encoding.writeVarUint(encoder, 4);
    });
    const malformedChunk = encoding.encode((encoder) => {
      encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.chunk);
      encoding.writeVarString(encoder, "message-1");
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint8Array(encoder, Uint8Array.of(1));
    });
    const unknownControl = encoding.encode((encoder) => {
      encoding.writeVarUint(encoder, COLLAB_FRAME_TYPE.control);
      encoding.writeVarUint(encoder, 4);
    });

    expect(() => decodeCollabFrame(unknownFrame)).toThrow(
      "Unknown collaboration frame type",
    );
    expect(() => decodeCollabFrame(malformedChunk)).toThrow(
      "Chunk index and total are invalid",
    );
    expect(() => decodeCollabFrame(unknownControl)).toThrow(
      `Unknown control message kind: ${COLLAB_CONTROL_KIND.revoked + 1}`,
    );
  });
});
