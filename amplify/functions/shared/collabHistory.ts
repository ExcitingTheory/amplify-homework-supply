import {
  evaluateCollabAccess,
  type CollabAccessRepository,
  type CollabIdentity,
} from "./collabAccess";
import { parseCollabDocKey } from "./collabTicket";
import {
  collabKeys,
  decodeCollabManifest,
  parseCollabLogKey,
  type CollabDocLocation,
} from "./collabStorage";

export const COLLAB_HISTORY_URL_TTL_SECONDS = 15;
/**
 * Logs newer than (watermark - grace) are returned as raw logs, covering S3
 * write lag and logs whose compaction is still in flight. Overlap with segments
 * is harmless because Yjs updates are idempotent.
 */
export const COLLAB_HISTORY_LOG_GRACE_MS = 60_000;
export const COLLAB_HISTORY_MAX_LOGS = 1_000;

export interface GetCollabHistoryArguments {
  docType: string;
  docId: string;
  /** Checkpoint number the client already applied (0 when none). */
  haveCheckpoint?: number | null;
  /** logWatermarkTs of the manifest the client last applied (0 when none). */
  haveLogTs?: number | null;
  /** Last S3 log key already applied by the client. */
  logCursor?: string | null;
}

export interface CollabHistoryResult {
  manifestUrl: string | null;
  checkpointUrl: string | null;
  segmentUrls: string[];
  logUrls: string[];
  stateVector: number[];
  nextLogCursor: string | null;
  hasMoreLogs: boolean;
  expiresAt: number;
}

export interface CollabHistoryDependencies {
  repository: CollabAccessRepository;
  groupsForSub(sub: string): Promise<string[]>;
  getObject(key: string): Promise<Uint8Array | null>;
  listKeys(prefix: string, startAfter?: string): AsyncIterable<string>;
  presign(key: string, expiresInSeconds: number): Promise<string>;
  environment: string;
  now?: () => number;
}

function nonNegative(value: number | null | undefined, label: string): number {
  if (value === null || value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative number`);
  }
  return value;
}

export async function getCollabHistory(
  args: GetCollabHistoryArguments,
  caller: CollabIdentity,
  dependencies: CollabHistoryDependencies,
): Promise<CollabHistoryResult> {
  if (!caller.sub) {
    throw new Error("A Cognito subject is required to read collaboration history");
  }
  const document = parseCollabDocKey(`${args.docType}:${args.docId}`);
  const haveCheckpoint = nonNegative(args.haveCheckpoint, "haveCheckpoint");
  const haveLogTs = nonNegative(args.haveLogTs, "haveLogTs");
  const logCursor = args.logCursor ?? null;
  const hasLogCursor = logCursor !== null;

  const liveGroups = await dependencies.groupsForSub(caller.sub);
  const mode = await evaluateCollabAccess(
    dependencies.repository,
    { ...caller, liveGroups },
    document,
  );
  if (!mode) {
    throw new Error("Not authorized to read this collaboration document");
  }

  const location: CollabDocLocation = { env: dependencies.environment, ...document };
  if (logCursor !== null) {
    const parsedCursor = parseCollabLogKey(logCursor);
    if (
      !parsedCursor ||
      parsedCursor.env !== location.env ||
      parsedCursor.docType !== location.docType ||
      parsedCursor.docId !== location.docId
    ) {
      throw new Error("logCursor does not belong to this collaboration document");
    }
  }
  const manifestKey = collabKeys.manifest(location);
  const manifestBytes = await dependencies.getObject(manifestKey);
  const manifest = manifestBytes ? decodeCollabManifest(manifestBytes) : null;

  const needsCheckpoint =
    !hasLogCursor &&
    manifest?.checkpoint != null &&
    manifest.checkpoint.n > haveCheckpoint;
  const segmentKeys = (hasLogCursor ? [] : manifest?.segments ?? [])
    .filter(
      (segment) =>
        needsCheckpoint ||
        segment.toTs > haveLogTs - COLLAB_HISTORY_LOG_GRACE_MS,
    )
    .map((segment) => segment.key);

  const logFloor = Math.max(
    0,
    Math.min(manifest?.logWatermarkTs ?? 0, haveLogTs || Number.MAX_SAFE_INTEGER) -
      COLLAB_HISTORY_LOG_GRACE_MS,
  );
  const logKeys: string[] = [];
  let hasMoreLogs = false;
  let nextLogCursor = logCursor;
  const startAfter =
    (hasLogCursor ? logCursor : null) ??
    (manifest ? collabKeys.logStartAfter(location, logFloor) : undefined);
  for await (const key of dependencies.listKeys(collabKeys.logPrefix(location), startAfter)) {
    const parsedKey = parseCollabLogKey(key);
    if (
      !parsedKey ||
      parsedKey.env !== location.env ||
      parsedKey.docType !== location.docType ||
      parsedKey.docId !== location.docId
    ) continue;
    if (logKeys.length === COLLAB_HISTORY_MAX_LOGS) {
      hasMoreLogs = true;
      break;
    }
    logKeys.push(key);
    nextLogCursor = key;
  }

  const ttl = COLLAB_HISTORY_URL_TTL_SECONDS;
  const sign = (key: string) => dependencies.presign(key, ttl);
  const now = dependencies.now ? dependencies.now() : Date.now();
  const [manifestUrl, checkpointUrl, segmentUrls, logUrls] = await Promise.all([
    manifest ? sign(manifestKey) : Promise.resolve(null),
    needsCheckpoint && manifest?.checkpoint
      ? sign(manifest.checkpoint.key)
      : Promise.resolve(null),
    Promise.all(segmentKeys.map(sign)),
    Promise.all(logKeys.map(sign)),
  ]);

  return {
    manifestUrl,
    checkpointUrl,
    segmentUrls,
    logUrls,
    stateVector: Array.from(manifest?.stateVector ?? new Uint8Array([0])),
    nextLogCursor,
    hasMoreLogs,
    expiresAt: now + ttl * 1000,
  };
}
