import * as decoding from "lib0/decoding";

const COLLAB_MANIFEST_VERSION = 1;

export interface CollabManifestSummary {
  checkpointNumber: number | null;
  stateVector: Uint8Array;
}

export function decodeCollabManifestSummary(
  bytes: Uint8Array,
): CollabManifestSummary {
  const decoder = decoding.createDecoder(bytes);
  const version = decoding.readVarUint(decoder);
  if (version !== COLLAB_MANIFEST_VERSION) {
    throw new Error(`Unsupported collaboration manifest version: ${version}`);
  }

  const checkpointNumber =
    decoding.readUint8(decoder) === 1
      ? decoding.readVarUint(decoder)
      : null;
  if (checkpointNumber !== null) {
    decoding.readVarString(decoder);
    decoding.readFloat64(decoder);
  }

  const checkpointCount = decoding.readVarUint(decoder);
  for (let index = 0; index < checkpointCount; index++) {
    decoding.readVarUint(decoder);
    decoding.readVarString(decoder);
    decoding.readFloat64(decoder);
  }

  const segmentCount = decoding.readVarUint(decoder);
  for (let index = 0; index < segmentCount; index++) {
    decoding.readVarString(decoder);
    decoding.readFloat64(decoder);
    decoding.readFloat64(decoder);
    decoding.readVarUint(decoder);
  }

  decoding.readFloat64(decoder);
  const stateVector = decoding.readVarUint8Array(decoder).slice();
  const quarantinedCount = decoding.readVarUint(decoder);
  for (let index = 0; index < quarantinedCount; index++) {
    decoding.readVarString(decoder);
  }
  if (decoding.hasContent(decoder)) {
    throw new Error("Unexpected trailing bytes in collaboration manifest");
  }
  if (stateVector.length === 0) {
    throw new Error("Collaboration manifest has an empty state vector");
  }

  return { checkpointNumber, stateVector };
}
