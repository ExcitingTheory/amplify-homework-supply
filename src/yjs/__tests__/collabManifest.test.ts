import { describe, expect, it } from "vitest";
import * as encoding from "lib0/encoding";
import { decodeCollabManifestSummary } from "../collabManifest";

function manifestBytes(stateVector: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeUint8(encoder, 1);
  encoding.writeVarUint(encoder, 4);
  encoding.writeVarString(encoder, "checkpoint");
  encoding.writeFloat64(encoder, 100);
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint(encoder, 3);
  encoding.writeVarString(encoder, "checkpoint-old");
  encoding.writeFloat64(encoder, 90);
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarString(encoder, "segment");
  encoding.writeFloat64(encoder, 10);
  encoding.writeFloat64(encoder, 20);
  encoding.writeVarUint(encoder, 128);
  encoding.writeFloat64(encoder, 30);
  encoding.writeVarUint8Array(encoder, stateVector);
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarString(encoder, "quarantine");
  return encoding.toUint8Array(encoder);
}

describe("collaboration manifest summary", () => {
  it("extracts the persisted checkpoint and state vector", () => {
    const stateVector = Uint8Array.from([1, 2, 3]);
    expect(
      decodeCollabManifestSummary(manifestBytes(stateVector)),
    ).toEqual({
      checkpointNumber: 4,
      stateVector,
    });
  });

  it("rejects unsupported manifest versions", () => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 2);
    expect(() =>
      decodeCollabManifestSummary(encoding.toUint8Array(encoder)),
    ).toThrow("Unsupported collaboration manifest version: 2");
  });
});
