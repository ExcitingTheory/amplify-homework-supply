import { createHash, randomUUID } from "node:crypto";
import { Y } from "../../../src/yjs/yjs";
import {
  collabKeys,
  decodeCollabManifest,
  encodeCollabManifest,
  emptyCollabManifest,
  type CollabDocLocation,
  type CollabManifest,
} from "./collabStorage";
import {
  CollabWriteConflictError,
  type CollabObjectStore,
} from "./collabCompactor";

export interface CollabMigrationSources {
  legacySnapshotBase64?: string | null;
  s3Snapshots?: Uint8Array[];
  jsonSeedUpdate?: Uint8Array | null;
}

export interface CollabMigrationResult {
  status: "migrated" | "already-initialized";
  source:
    | "legacy-and-s3"
    | "legacy"
    | "s3"
    | "json"
    | "legacy-and-json"
    | "s3-and-json"
    | "legacy-and-s3-and-json"
    | "existing";
  snapshotCount: number;
  checksum: string;
  manifest: CollabManifest;
}

export interface CollabMigrationDependencies {
  store: CollabObjectStore;
  createId?: () => string;
}

function decodeLegacySnapshot(value: string): Uint8Array {
  const bytes = Buffer.from(value, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== value) {
    throw new Error("Legacy collaboration snapshot is not canonical base64");
  }
  Y.decodeUpdate(bytes);
  return bytes;
}

function sourceOf(
  hasLegacySnapshot: boolean,
  s3SnapshotCount: number,
): CollabMigrationResult["source"] {
  if (hasLegacySnapshot && s3SnapshotCount > 0) return "legacy-and-s3";
  if (hasLegacySnapshot) return "legacy";
  if (s3SnapshotCount > 0) return "s3";
  return "json";
}

function addJsonSource(
  source: CollabMigrationResult["source"],
): CollabMigrationResult["source"] {
  if (source === "legacy-and-s3") return "legacy-and-s3-and-json";
  if (source === "legacy") return "legacy-and-json";
  if (source === "s3") return "s3-and-json";
  return source;
}

function makeResult(
  status: CollabMigrationResult["status"],
  source: CollabMigrationResult["source"],
  snapshotCount: number,
  checkpoint: Uint8Array,
  manifest: CollabManifest,
): CollabMigrationResult {
  return {
    status,
    source,
    snapshotCount,
    checksum: createHash("sha256").update(checkpoint).digest("hex"),
    manifest,
  };
}

/**
 * Seeds one document exactly once. Source adapters are responsible for
 * reading the legacy model field, existing S3 snapshots, or a single-writer
 * JSON seed before calling this function.
 */
export async function migrateCollabDocument(
  location: CollabDocLocation,
  sources: CollabMigrationSources,
  dependencies: CollabMigrationDependencies,
): Promise<CollabMigrationResult> {
  const manifestKey = collabKeys.manifest(location);
  const existingManifest = await dependencies.store.get(manifestKey);
  if (existingManifest) {
    const manifest = decodeCollabManifest(existingManifest.body);
    const checkpoint = manifest.checkpoint
      ? await dependencies.store.get(manifest.checkpoint.key)
      : null;
    return makeResult(
      "already-initialized",
      "existing",
      0,
      checkpoint?.body ?? manifest.stateVector,
      manifest,
    );
  }

  const legacySnapshot = sources.legacySnapshotBase64
    ? decodeLegacySnapshot(sources.legacySnapshotBase64)
    : null;
  const s3Snapshots = sources.s3Snapshots ?? [];
  const snapshotUpdates = [
    ...(legacySnapshot ? [legacySnapshot] : []),
    ...s3Snapshots,
  ];
  let source = sourceOf(Boolean(legacySnapshot), s3Snapshots.length);
  if (
    location.docType === "unit" &&
    snapshotUpdates.length > 0 &&
    sources.jsonSeedUpdate
  ) {
    const snapshotDoc = new Y.Doc();
    try {
      for (const update of snapshotUpdates) {
        Y.decodeUpdate(update);
        Y.applyUpdate(snapshotDoc, update);
      }
      if (snapshotDoc.get("root", Y.XmlText).length === 0) {
        Y.decodeUpdate(sources.jsonSeedUpdate);
        snapshotUpdates.push(sources.jsonSeedUpdate);
        source = addJsonSource(source);
      }
    } finally {
      snapshotDoc.destroy();
    }
  }
  if (snapshotUpdates.length === 0 && sources.jsonSeedUpdate) {
    Y.decodeUpdate(sources.jsonSeedUpdate);
    snapshotUpdates.push(sources.jsonSeedUpdate);
    source = "json";
  }
  if (snapshotUpdates.length === 0) {
    throw new Error(
      `No collaboration snapshots or JSON seed were provided for ${location.docType}:${location.docId}`,
    );
  }

  const doc = new Y.Doc();
  try {
    for (const update of snapshotUpdates) {
      Y.decodeUpdate(update);
      Y.applyUpdate(doc, update);
    }
    const checkpointBody = Y.encodeStateAsUpdate(doc);
    const createId = dependencies.createId ?? randomUUID;
    const checkpointKey = collabKeys.checkpoint(location, 1, createId());
    await dependencies.store.put(checkpointKey, checkpointBody, {
      ifNoneMatch: true,
    });

    const checkpoint = { n: 1, key: checkpointKey, uptoTs: 0 };
    const manifest: CollabManifest = {
      ...emptyCollabManifest(),
      checkpoint,
      checkpoints: [checkpoint],
      stateVector: Y.encodeStateVector(doc),
    };
    try {
      await dependencies.store.put(manifestKey, encodeCollabManifest(manifest), {
        ifNoneMatch: true,
      });
    } catch (error) {
      if (!(error instanceof CollabWriteConflictError)) throw error;
      const winner = await dependencies.store.get(manifestKey);
      if (!winner) throw error;
      const winningManifest = decodeCollabManifest(winner.body);
      const winningCheckpoint = winningManifest.checkpoint
        ? await dependencies.store.get(winningManifest.checkpoint.key)
        : null;
      return makeResult(
        "already-initialized",
        "existing",
        0,
        winningCheckpoint?.body ?? winningManifest.stateVector,
        winningManifest,
      );
    }

    return makeResult(
      "migrated",
      source,
      snapshotUpdates.length,
      checkpointBody,
      manifest,
    );
  } finally {
    doc.destroy();
  }
}
