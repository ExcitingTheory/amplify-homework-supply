import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  ScanCommand,
  type ScanCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {
  GetObjectCommand,
  NoSuchKey,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Handler } from "aws-lambda";
import {
  CollabWriteConflictError,
  type CollabObjectStore,
} from "../shared/collabCompactor";
import { S3CollabObjectStore } from "../shared/collabAws";
import { createCollabJsonSeedUpdate } from "../shared/collabMigrationSeed";
import { unitDraftKey } from "../../../src/utils/unitDraftPaths.js";
import {
  migrateCollabDocument,
  type CollabMigrationResult,
} from "../shared/collabMigrate";
import {
  parseCollabDocKey,
  type CollabDocType,
} from "../shared/collabTicket";

const MIGRATION_MODELS = [
  { name: "Unit", docType: "unit" },
  { name: "Word", docType: "word" },
  { name: "Question", docType: "question" },
  { name: "File", docType: "file" },
  { name: "Grade", docType: "workbook" },
  { name: "Document", docType: "document" },
  { name: "ParsedContent", docType: "parsedContent" },
] as const satisfies ReadonlyArray<{
  name: string;
  docType: CollabDocType;
}>;

const DEFAULT_MAX_RECORDS = 50;
const MAX_RECORDS = 250;
const EMPTY_LEXICAL_DRAFT = JSON.stringify({
  root: {
    children: [],
    direction: null,
    format: "",
    indent: 0,
    type: "root",
    version: 1,
  },
});

interface CollabMigrationEvent {
  maxRecords?: number;
}

export interface MigrationProgress {
  version: 1;
  modelIndex: number;
  exclusiveStartKey?: NonNullable<ScanCommandInput["ExclusiveStartKey"]>;
}

interface MigrationSummary {
  complete: boolean;
  processed: number;
  migrated: number;
  alreadyInitialized: number;
  skippedDeleted: number;
}

type MigrationModelName = (typeof MIGRATION_MODELS)[number]["name"];
type MigrationTables = Record<MigrationModelName, string>;

let dynamo: DynamoDBDocumentClient | undefined;
let s3: S3Client | undefined;

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function migrationTables(): MigrationTables {
  const parsed: unknown = JSON.parse(
    requiredEnvironmentVariable("COLLAB_MIGRATION_TABLES"),
  );
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("COLLAB_MIGRATION_TABLES must be a JSON object");
  }
  const tables = parsed as Record<string, unknown>;
  return Object.fromEntries(
    MIGRATION_MODELS.map(({ name }) => {
      const table = tables[name];
      if (typeof table !== "string" || !table) {
        throw new Error(`COLLAB_MIGRATION_TABLES is missing ${name}`);
      }
      return [name, table];
    }),
  ) as MigrationTables;
}

function getClients(): {
  dynamo: DynamoDBDocumentClient;
  s3: S3Client;
} {
  if (!dynamo || !s3) {
    const region = requiredEnvironmentVariable("AWS_REGION");
    dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
    s3 = new S3Client({ region });
  }
  if (!dynamo || !s3) {
    throw new Error("Could not initialize collaboration migration AWS clients");
  }
  return { dynamo, s3 };
}

export function migrationLimit(value: unknown): number {
  if (value === undefined) return DEFAULT_MAX_RECORDS;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_RECORDS
  ) {
    throw new Error(`maxRecords must be an integer from 1 to ${MAX_RECORDS}`);
  }
  return value;
}

export function decodeProgress(body: Uint8Array): MigrationProgress {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch (error) {
    throw new Error("Collaboration migration progress is malformed", {
      cause: error,
    });
  }
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (value as Record<string, unknown>).version !== 1 ||
    !Number.isSafeInteger((value as Record<string, unknown>).modelIndex)
  ) {
    throw new Error("Collaboration migration progress is malformed");
  }
  const progress = value as MigrationProgress;
  if (
    progress.modelIndex < 0 ||
    progress.modelIndex > MIGRATION_MODELS.length ||
    (progress.exclusiveStartKey !== undefined &&
      (typeof progress.exclusiveStartKey !== "object" ||
        progress.exclusiveStartKey === null ||
        Array.isArray(progress.exclusiveStartKey)))
  ) {
    throw new Error("Collaboration migration progress is out of range");
  }
  return progress;
}

export async function loadProgress(
  store: CollabObjectStore,
  key: string,
): Promise<{ progress: MigrationProgress; etag: string | null }> {
  const existing = await store.get(key);
  return existing
    ? { progress: decodeProgress(existing.body), etag: existing.etag }
    : { progress: { version: 1, modelIndex: 0 }, etag: null };
}

export async function saveProgress(
  store: CollabObjectStore,
  key: string,
  progress: MigrationProgress,
  etag: string | null,
): Promise<string> {
  try {
    await store.put(
      key,
      new TextEncoder().encode(JSON.stringify(progress)),
      etag ? { ifMatch: etag } : { ifNoneMatch: true },
    );
  } catch (error) {
    if (error instanceof CollabWriteConflictError) {
      throw new Error(
        "Another collaboration migration invocation advanced the cursor; invoke again to resume",
        { cause: error },
      );
    }
    throw error;
  }
  const saved = await store.get(key);
  if (!saved) throw new Error("Collaboration migration cursor was not persisted");
  return saved.etag;
}

function isMissingS3Object(error: unknown): boolean {
  if (error instanceof NoSuchKey) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "$metadata" in error &&
    typeof error.$metadata === "object" &&
    error.$metadata !== null &&
    "httpStatusCode" in error.$metadata &&
    error.$metadata.httpStatusCode === 404
  );
}

async function readS3Object(key: string): Promise<Uint8Array | null> {
  try {
    const response = await getClients().s3.send(
      new GetObjectCommand({
        Bucket: requiredEnvironmentVariable("COLLAB_BUCKET_NAME"),
        Key: key,
      }),
    );
    if (!response.Body) throw new Error(`S3 object ${key} has no response body`);
    return await response.Body.transformToByteArray();
  } catch (error) {
    if (isMissingS3Object(error)) return null;
    throw error;
  }
}

async function readS3Text(key: string): Promise<string | null> {
  const bytes = await readS3Object(key);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

function s3PathSegment(value: unknown, label: string): string | null {
  if (typeof value !== "string" || !value) return null;
  if (
    value === "." ||
    value === ".." ||
    /[\/\\\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error(`${label} contains characters not allowed in an S3 key`);
  }
  return value;
}

function identityForSnapshot(record: Record<string, unknown>): string | null {
  return s3PathSegment(record.identityId, "identityId");
}

function modelSnapshotKey(
  modelName: MigrationModelName,
  identityId: string,
  docId: string,
): string | null {
  switch (modelName) {
    case "Word":
      return `private/${identityId}/words/${docId}/yjs-snapshot.bin`;
    case "Question":
      return `private/${identityId}/questions/${docId}/yjs-snapshot.bin`;
    case "File":
      return `private/${identityId}/files/${docId}/yjs-snapshot.bin`;
    default:
      return null;
  }
}

async function s3SnapshotsFor(
  modelName: MigrationModelName,
  record: Record<string, unknown>,
  docId: string,
): Promise<Uint8Array[]> {
  const identityId = identityForSnapshot(record);
  if (modelName !== "Unit" && !identityId) return [];
  const key =
    modelName === "Unit" && identityId
      ? `protected/${identityId}/units/${docId}/yjs-snapshot.bin`
      : modelSnapshotKey(modelName, identityId ?? "", docId);
  if (!key) return [];
  const snapshot = await readS3Object(key);
  return snapshot ? [snapshot] : [];
}

async function unitDraftFor(
  record: Record<string, unknown>,
  unitId: string,
): Promise<string> {
  const identityId = s3PathSegment(record.identityId, "identityId");
  if (identityId) {
    const draft = await readS3Text(unitDraftKey(identityId, unitId));
    if (draft !== null) return draft;
  }
  const published = await readS3Text(`protected/units/${unitId}/published.json`);
  return published ?? EMPTY_LEXICAL_DRAFT;
}

function isDeleted(record: Record<string, unknown>): boolean {
  return (
    record._deleted === true ||
    (typeof record.deletedAt === "string" && record.deletedAt.length > 0)
  );
}

async function migrateRecord(
  store: CollabObjectStore,
  environment: string,
  modelName: MigrationModelName,
  docType: CollabDocType,
  record: Record<string, unknown>,
): Promise<CollabMigrationResult> {
  if (typeof record.id !== "string" || !record.id) {
    throw new Error(`${modelName} migration row has no id`);
  }
  const docId = record.id;
  parseCollabDocKey(`${docType}:${docId}`);
  const legacySnapshotBase64 =
    typeof record.yjsSnapshot === "string" && record.yjsSnapshot.length > 0
      ? record.yjsSnapshot
      : null;
  const s3Snapshots = await s3SnapshotsFor(modelName, record, docId);
  const hasSnapshots = Boolean(legacySnapshotBase64) || s3Snapshots.length > 0;
  const unitDraft =
    modelName === "Unit"
      ? await unitDraftFor(record, docId)
      : undefined;
  const jsonSeedUpdate = hasSnapshots && modelName !== "Unit"
    ? null
    : createCollabJsonSeedUpdate(docType, record, unitDraft);

  return migrateCollabDocument(
    { env: environment, docType, docId },
    {
      legacySnapshotBase64,
      s3Snapshots,
      jsonSeedUpdate,
    },
    { store },
  );
}

export const handler: Handler<
  CollabMigrationEvent,
  MigrationSummary
> = async (event) => {
  const limit = migrationLimit(event?.maxRecords);
  const environment = requiredEnvironmentVariable("COLLAB_ENV");
  const tables = migrationTables();
  const clients = getClients();
  const store = new S3CollabObjectStore(
    clients.s3,
    requiredEnvironmentVariable("COLLAB_BUCKET_NAME"),
  );
  const progressKey = `collab/${environment}/migration/progress.json`;
  const state = await loadProgress(store, progressKey);
  const progress = state.progress;
  let etag = state.etag;
  const summary: MigrationSummary = {
    complete: progress.modelIndex >= MIGRATION_MODELS.length,
    processed: 0,
    migrated: 0,
    alreadyInitialized: 0,
    skippedDeleted: 0,
  };

  while (
    progress.modelIndex < MIGRATION_MODELS.length &&
    summary.processed < limit
  ) {
    const model = MIGRATION_MODELS[progress.modelIndex];
    const page = await clients.dynamo.send(
      new ScanCommand({
        TableName: tables[model.name],
        Limit: Math.min(100, limit - summary.processed),
        ...(progress.exclusiveStartKey
          ? { ExclusiveStartKey: progress.exclusiveStartKey }
          : {}),
      }),
    );
    for (const item of page.Items ?? []) {
      const record = item as Record<string, unknown>;
      summary.processed += 1;
      if (isDeleted(record)) {
        summary.skippedDeleted += 1;
        continue;
      }
      const result = await migrateRecord(
        store,
        environment,
        model.name,
        model.docType,
        record,
      );
      if (result.status === "migrated") summary.migrated += 1;
      else summary.alreadyInitialized += 1;
    }

    if (page.LastEvaluatedKey) {
      progress.exclusiveStartKey = page.LastEvaluatedKey;
    } else {
      progress.modelIndex += 1;
      delete progress.exclusiveStartKey;
    }
    etag = await saveProgress(store, progressKey, progress, etag);
  }

  summary.complete = progress.modelIndex >= MIGRATION_MODELS.length;
  console.log("[collabMigrate] Progress", {
    ...summary,
    model: MIGRATION_MODELS[progress.modelIndex]?.name ?? null,
  });
  return summary;
};
