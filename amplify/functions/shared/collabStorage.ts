import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { Y } from "../../../src/yjs/yjs";
import { parseCollabDocKey, type CollabDocumentRef } from "./collabTicket";

export {
  assembleCollabChunks,
  decodeCollabPersistPayload,
  type CollabPersistPayload,
} from "../../../src/yjs/collabPersist";

/** Binary history layout (plan §5.1). Every object body is raw Yjs/lib0 bytes. */
export const COLLAB_ROOT_PREFIX = "collab/";
export const COLLAB_OBJECT_SUFFIX = ".ybin";
export const COLLAB_MANIFEST_VERSION = 1;

const UUID_LENGTH = 36;
const ENV_PATTERN = /^[A-Za-z0-9._-]+$/;

export interface CollabDocLocation extends CollabDocumentRef {
  env: string;
}

export interface CollabLogKey extends CollabDocLocation {
  key: string;
  timestampMs: number;
  clientId: string;
  uuid: string;
}

export function collabDocPrefix(location: CollabDocLocation): string {
  if (!ENV_PATTERN.test(location.env)) {
    throw new Error("Collaboration environment contains unsupported characters");
  }
  // Validates docType and docId with the same rules used for tickets.
  parseCollabDocKey(`${location.docType}:${location.docId}`);
  return `${COLLAB_ROOT_PREFIX}${location.env}/${location.docType}/${location.docId}/`;
}

export function collabTopicPrefix(location: CollabDocLocation): string {
  return `hs/${location.env}/d/${location.docType}/${location.docId}`;
}

export function collabInboxTopic(env: string, clientId: string): string {
  return `hs/${env}/c/${clientId}/i`;
}

export const collabKeys = {
  manifest: (location: CollabDocLocation) =>
    `${collabDocPrefix(location)}manifest${COLLAB_OBJECT_SUFFIX}`,
  logPrefix: (location: CollabDocLocation) => `${collabDocPrefix(location)}log/`,
  logStartAfter: (location: CollabDocLocation, timestampMs: number) =>
    // `{ts}-` sorts after every key with a smaller 13-digit timestamp.
    `${collabDocPrefix(location)}log/${padTimestamp(Math.max(0, timestampMs))}`,
  segment: (
    location: CollabDocLocation,
    fromTs: number,
    toTs: number,
    uuid: string,
  ) =>
    `${collabDocPrefix(location)}seg/${padTimestamp(fromTs)}-${padTimestamp(toTs)}-${uuid}${COLLAB_OBJECT_SUFFIX}`,
  // The unique suffix keeps an orphaned checkpoint from a crashed writer from
  // blocking every later attempt at the same n.
  checkpoint: (location: CollabDocLocation, n: number, uuid: string) =>
    `${collabDocPrefix(location)}ckpt/${n}-${uuid}${COLLAB_OBJECT_SUFFIX}`,
  quarantine: (location: CollabDocLocation, logKey: string) =>
    `${collabDocPrefix(location)}quarantine/${logKey.slice(logKey.lastIndexOf("/") + 1)}`,
};

function padTimestamp(timestampMs: number): string {
  if (!Number.isSafeInteger(timestampMs) || timestampMs < 0) {
    throw new Error("Collaboration timestamps must be non-negative integers");
  }
  return String(timestampMs).padStart(13, "0");
}

/**
 * Parses `collab/{env}/{docType}/{docId}/log/{tsMs}-{clientId}-{uuid}.ybin`,
 * the key template used by the collabPersist IoT rule.
 */
export function parseCollabLogKey(key: string): CollabLogKey | null {
  if (!key.startsWith(COLLAB_ROOT_PREFIX) || !key.endsWith(COLLAB_OBJECT_SUFFIX)) {
    return null;
  }
  const parts = key.slice(COLLAB_ROOT_PREFIX.length).split("/");
  if (parts.length !== 5 || parts[3] !== "log") return null;
  const [env, docType, docId, , fileName] = parts;
  if (!ENV_PATTERN.test(env)) return null;

  let document: CollabDocumentRef;
  try {
    document = parseCollabDocKey(`${docType}:${docId}`);
  } catch {
    return null;
  }

  const name = fileName.slice(0, -COLLAB_OBJECT_SUFFIX.length);
  const separator = name.indexOf("-");
  if (separator <= 0 || name.length < separator + UUID_LENGTH + 3) return null;
  const timestamp = name.slice(0, separator);
  const uuid = name.slice(-UUID_LENGTH);
  const clientId = name.slice(separator + 1, -(UUID_LENGTH + 1));
  if (
    !/^\d+$/.test(timestamp) ||
    name[name.length - UUID_LENGTH - 1] !== "-" ||
    !/^[0-9a-f-]{36}$/i.test(uuid) ||
    !/^[A-Za-z0-9._-]+$/.test(clientId)
  ) {
    return null;
  }

  return {
    key,
    env,
    ...document,
    timestampMs: Number(timestamp),
    clientId,
    uuid,
  };
}

export interface CollabManifestSegment {
  key: string;
  fromTs: number;
  toTs: number;
  bytes: number;
}

export interface CollabManifestCheckpoint {
  n: number;
  key: string;
  uptoTs: number;
}

export interface CollabManifest {
  version: number;
  checkpoint: CollabManifestCheckpoint | null;
  /** All checkpoints, oldest first; used for point-in-time restore. */
  checkpoints: CollabManifestCheckpoint[];
  segments: CollabManifestSegment[];
  logWatermarkTs: number;
  stateVector: Uint8Array;
  quarantined: string[];
}

export function emptyCollabManifest(): CollabManifest {
  return {
    version: COLLAB_MANIFEST_VERSION,
    checkpoint: null,
    checkpoints: [],
    segments: [],
    logWatermarkTs: 0,
    stateVector: Y.encodeStateVector(new Y.Doc()),
    quarantined: [],
  };
}

function writeCheckpoint(
  encoder: encoding.Encoder,
  checkpoint: CollabManifestCheckpoint,
) {
  encoding.writeVarUint(encoder, checkpoint.n);
  encoding.writeVarString(encoder, checkpoint.key);
  encoding.writeFloat64(encoder, checkpoint.uptoTs);
}

function readCheckpoint(decoder: decoding.Decoder): CollabManifestCheckpoint {
  return {
    n: decoding.readVarUint(decoder),
    key: decoding.readVarString(decoder),
    uptoTs: decoding.readFloat64(decoder),
  };
}

export function encodeCollabManifest(manifest: CollabManifest): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_MANIFEST_VERSION);
  encoding.writeUint8(encoder, manifest.checkpoint ? 1 : 0);
  if (manifest.checkpoint) writeCheckpoint(encoder, manifest.checkpoint);
  encoding.writeVarUint(encoder, manifest.checkpoints.length);
  for (const checkpoint of manifest.checkpoints) writeCheckpoint(encoder, checkpoint);
  encoding.writeVarUint(encoder, manifest.segments.length);
  for (const segment of manifest.segments) {
    encoding.writeVarString(encoder, segment.key);
    encoding.writeFloat64(encoder, segment.fromTs);
    encoding.writeFloat64(encoder, segment.toTs);
    encoding.writeVarUint(encoder, segment.bytes);
  }
  encoding.writeFloat64(encoder, manifest.logWatermarkTs);
  encoding.writeVarUint8Array(encoder, manifest.stateVector);
  encoding.writeVarUint(encoder, manifest.quarantined.length);
  for (const key of manifest.quarantined) encoding.writeVarString(encoder, key);
  return encoding.toUint8Array(encoder);
}

export function decodeCollabManifest(bytes: Uint8Array): CollabManifest {
  const decoder = decoding.createDecoder(bytes);
  const version = decoding.readVarUint(decoder);
  if (version !== COLLAB_MANIFEST_VERSION) {
    throw new Error(`Unsupported collaboration manifest version: ${version}`);
  }
  const checkpoint = decoding.readUint8(decoder) === 1 ? readCheckpoint(decoder) : null;
  const checkpoints = Array.from({ length: decoding.readVarUint(decoder) }, () =>
    readCheckpoint(decoder),
  );
  const segments = Array.from({ length: decoding.readVarUint(decoder) }, () => ({
    key: decoding.readVarString(decoder),
    fromTs: decoding.readFloat64(decoder),
    toTs: decoding.readFloat64(decoder),
    bytes: decoding.readVarUint(decoder),
  }));
  const logWatermarkTs = decoding.readFloat64(decoder);
  const stateVector = decoding.readVarUint8Array(decoder).slice();
  const quarantined = Array.from({ length: decoding.readVarUint(decoder) }, () =>
    decoding.readVarString(decoder),
  );
  if (decoding.hasContent(decoder)) {
    throw new Error("Unexpected trailing bytes in collaboration manifest");
  }
  return {
    version,
    checkpoint,
    checkpoints,
    segments,
    logWatermarkTs,
    stateVector,
    quarantined,
  };
}

/** Max-merges two encoded state vectors. */
export function mergeStateVectors(left: Uint8Array, right: Uint8Array): Uint8Array {
  const merged = Y.decodeStateVector(left);
  for (const [client, clock] of Y.decodeStateVector(right)) {
    merged.set(client, Math.max(clock, merged.get(client) ?? 0));
  }
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, merged.size);
  for (const [client, clock] of [...merged].sort(([a], [b]) => b - a)) {
    encoding.writeVarUint(encoder, client);
    encoding.writeVarUint(encoder, clock);
  }
  return encoding.toUint8Array(encoder);
}

/**
 * Point-in-time restore: newest checkpoint with uptoTs <= T plus every log with
 * ts <= T. Updates are idempotent, so overlap between them is harmless.
 */
export function replayCollabHistory(
  checkpoint: Uint8Array | null,
  logs: Array<{ timestampMs: number; update: Uint8Array }>,
  uptoTs: number,
): Uint8Array {
  const updates = logs
    .filter((log) => log.timestampMs <= uptoTs)
    .map((log) => log.update);
  if (checkpoint) updates.unshift(checkpoint);
  const doc = new Y.Doc();
  for (const update of updates) Y.applyUpdate(doc, update);
  return Y.encodeStateAsUpdate(doc);
}
