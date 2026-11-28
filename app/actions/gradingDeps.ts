/**
 * Real dependencies for server-side grading (gradingSubmit.ts): the signed-in
 * caller, the published unit with its words, questions and files (cached per
 * published version), and the OpenAI graders. Plain server module, loaded
 * lazily by the submitAnswer Server Action.
 */

import { cookies } from "next/headers";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { getServerClient } from "@/utils/amplifyServerClient";
import { collectAll, mapWithConcurrency } from "@/utils/importBatch";
import { buildDrillEditorState } from "@/components/PracticeDrill/buildDrillEditorState";
import type {
  QuestionRecord,
  UnitGradingData,
  WordRecord,
} from "@/utils/grading/core";
import outputs from "../../amplify_outputs.json";
import { isSignedDrillContent } from "@/utils/gradingSignature";
import { unitDraftKey } from "@/utils/unitDraftPaths";
import {
  gradeDefinition,
  gradeShortAnswer,
  gradeVocabularyWord,
  verifySketchImage,
} from "./grading";
import {
  compareSpokenAnswer,
  gradeCustomAIAnswer,
  transcribeRecording,
} from "./gradingAI";
import type { GradingCaller, GradingDeps } from "./gradingSubmit";

/** How long a unit's published version is trusted before it is checked again. */
const UNIT_VERSION_TTL_MS = 30 * 1000;
/** How long a published unit (content and records) stays cached. */
const PUBLISHED_TTL_MS = 30 * 60 * 1000;
const PUBLISHED_MAX = 50;
const RECORD_CONCURRENCY = 8;

interface UnitMeta {
  id: string;
  owner?: string | null;
  identityId?: string | null;
  publishedContentVersion?: number | null;
}

interface UnitRecords {
  words: Record<string, WordRecord>;
  questions: Record<string, QuestionRecord>;
  files: Record<string, unknown>;
}

interface PublishedUnit extends UnitRecords {
  content: string;
}

const unitMetaCache = new Map<string, { meta: UnitMeta | null; at: number }>();
const publishedCache = new Map<string, { unit: PublishedUnit; at: number }>();
/** Loads in flight, so concurrent answers on a cold unit load it once. */
const publishedLoads = new Map<string, Promise<PublishedUnit | null>>();

let s3: S3Client | undefined;
function storage(): S3Client {
  s3 ??= new S3Client({});
  return s3;
}

function bucketName(): string | undefined {
  return (
    process.env.AMPLIFY_STORAGE_BUCKET_NAME ||
    process.env.STORAGE_BUCKET_NAME ||
    (outputs as any)?.storage?.bucket_name ||
    undefined
  );
}

/** The signed-in caller from the session cookies, never from arguments. */
export async function getGradingCaller(): Promise<GradingCaller | null> {
  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    const idPayload = session?.tokens?.idToken?.payload;
    const sub = idPayload?.sub as string | undefined;
    if (!sub) return null;
    const rawGroups =
      session?.tokens?.accessToken?.payload?.["cognito:groups"] ??
      idPayload?.["cognito:groups"];
    return {
      sub,
      identityId: session?.identityId || undefined,
      groups: Array.isArray(rawGroups) ? rawGroups.map(String) : [],
    };
  } catch {
    return null;
  }
}

async function readObject(key: string): Promise<string | null> {
  const bucket = bucketName();
  if (!bucket) return null;
  try {
    const response = await storage().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return (await response.Body?.transformToString()) ?? null;
  } catch {
    return null;
  }
}

function ownedBy(owner: unknown, sub: string): boolean {
  return typeof owner === "string" && (owner === sub || owner.startsWith(`${sub}::`));
}

/**
 * Object key of a signed S3 URL for our storage bucket, or null for any other
 * URL. Accepts virtual-hosted (bucket.s3[.region].amazonaws.com/key) and
 * path-style (s3[.region].amazonaws.com/bucket/key) URLs.
 */
export function storageKeyOfUrl(url: string, bucket = bucketName()): string | null {
  if (!bucket) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  const path = decodeURIComponent(parsed.pathname);
  const escaped = bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (
    host === `${bucket}.s3.amazonaws.com` ||
    new RegExp(`^${escaped}\\.s3[.-][a-z0-9-]+\\.amazonaws\\.com$`).test(host)
  ) {
    return path.replace(/^\//, "") || null;
  }
  if (host === "s3.amazonaws.com" || /^s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(host)) {
    const prefix = `/${bucket}/`;
    return path.startsWith(prefix) ? path.slice(prefix.length) || null : null;
  }
  return null;
}

async function unitMeta(client: any, unitId: string): Promise<UnitMeta | null> {
  const hit = unitMetaCache.get(unitId);
  if (hit && Date.now() - hit.at < UNIT_VERSION_TTL_MS) return hit.meta;
  const { data } = await client.models.Unit.get(
    { id: unitId },
    { selectionSet: ["id", "owner", "identityId", "publishedContentVersion"] },
  );
  const meta = (data as UnitMeta | null) ?? null;
  unitMetaCache.set(unitId, { meta, at: Date.now() });
  return meta;
}

/** The unit's linked words, questions and files (as the workbook loads them). */
async function unitRecords(client: any, unitId: string): Promise<UnitRecords> {
  const filter = { unitID: { eq: unitId }, deletedAt: { attributeExists: false } };
  const [wordLinks, questionLinks, fileLinks] = await Promise.all([
    collectAll<{ wordID?: string | null }>(
      (nextToken) =>
        client.models.UnitWord.list({ filter, nextToken, selectionSet: ["wordID"] }),
      "load unit words",
    ),
    collectAll<{ questionID?: string | null }>(
      (nextToken) =>
        client.models.QuestionUnit.list({ filter, nextToken, selectionSet: ["questionID"] }),
      "load unit questions",
    ),
    collectAll<{ fileID?: string | null }>(
      (nextToken) =>
        client.models.UnitFile.list({ filter, nextToken, selectionSet: ["fileID"] }),
      "load unit files",
    ),
  ]);
  const ids = (links: Array<Record<string, any>>, key: string) => [
    ...new Set(links.map((link) => link?.[key]).filter((id): id is string => typeof id === "string")),
  ];
  const load = async <T>(model: string, list: string[], selectionSet: string[]) => {
    const records = await mapWithConcurrency(list, RECORD_CONCURRENCY, async (id) => {
      try {
        const { data } = await client.models[model].get({ id }, { selectionSet });
        return (data as T | null) ?? null;
      } catch {
        return null;
      }
    });
    const out: Record<string, T> = {};
    records.forEach((record: any) => {
      if (record?.id) out[record.id] = record;
    });
    return out;
  };
  const [words, questions, files] = await Promise.all([
    load<WordRecord>("Word", ids(wordLinks, "wordID"), ["id", "phrase", "definition"]),
    load<QuestionRecord>("Question", ids(questionLinks, "questionID"), ["id", "prompt", "answer"]),
    load<Record<string, unknown>>("File", ids(fileLinks, "fileID"), ["id", "path", "name", "mimeType"]),
  ]);
  return { words, questions, files };
}

/** The published unit with its records, cached per published version. */
async function publishedUnit(client: any, unitId: string, version: number): Promise<PublishedUnit | null> {
  const key = `${unitId}@${version}`;
  const hit = publishedCache.get(key);
  if (hit && Date.now() - hit.at < PUBLISHED_TTL_MS) return hit.unit;
  const inFlight = publishedLoads.get(key);
  if (inFlight) return inFlight;
  const load = (async () => {
    const content = await readObject(`protected/units/${unitId}/published.json`);
    if (!content) return null;
    const unit: PublishedUnit = { content, ...(await unitRecords(client, unitId)) };
    for (const cached of publishedCache.keys()) {
      if (cached.startsWith(`${unitId}@`)) publishedCache.delete(cached);
    }
    if (publishedCache.size >= PUBLISHED_MAX) {
      const oldest = publishedCache.keys().next().value;
      if (oldest) publishedCache.delete(oldest);
    }
    publishedCache.set(key, { unit, at: Date.now() });
    return unit;
  })().finally(() => publishedLoads.delete(key));
  publishedLoads.set(key, load);
  return load;
}

/**
 * A practice drill, graded against the drill content and the unit's words.
 * Drills are kept on the student's own PracticeSession, which the student can
 * write, so only content the server generated (signed in contentToken, see
 * app/actions/drill.ts) is graded.
 */
async function drillGradingData(
  client: any,
  sessionId: string,
  caller: GradingCaller,
): Promise<UnitGradingData | null> {
  const { data: session } = await client.models.PracticeSession.get(
    { id: sessionId },
    { selectionSet: ["id", "owner", "unitID", "generatedContent", "contentToken"] },
  );
  if (!session || !ownedBy(session.owner, caller.sub)) return null;
  let blocks: unknown;
  try {
    blocks =
      typeof session.generatedContent === "string"
        ? JSON.parse(session.generatedContent)
        : session.generatedContent;
  } catch {
    return null;
  }
  if (!Array.isArray(blocks)) return null;
  if (!isSignedDrillContent(session.contentToken, session.unitID, blocks)) {
    console.warn("[grading] Drill content is not signed by the server:", sessionId);
    return null;
  }
  const meta = session.unitID ? await unitMeta(client, session.unitID) : null;
  const records = meta?.publishedContentVersion
    ? await publishedUnit(client, meta.id, meta.publishedContentVersion)
    : null;
  const words = records?.words ?? {};
  return {
    contents: [buildDrillEditorState(blocks, words as any)],
    words,
    questions: records?.questions ?? {},
    files: records?.files ?? {},
  };
}

export async function loadUnitGradingData(
  unitId: string,
  caller: GradingCaller,
): Promise<UnitGradingData | null> {
  const client = getServerClient() as any;
  if (unitId.startsWith("drill-")) {
    return drillGradingData(client, unitId.slice("drill-".length), caller);
  }
  const meta = await unitMeta(client, unitId);
  if (!meta) return null;
  const contents: unknown[] = [];
  let records: UnitRecords = { words: {}, questions: {}, files: {} };
  if (meta.publishedContentVersion) {
    const published = await publishedUnit(client, unitId, meta.publishedContentVersion);
    if (published) {
      contents.push(published.content);
      records = published;
    }
  }
  // The unit's owner works from the draft, which may link newer records.
  if (ownedBy(meta.owner, caller.sub) && meta.identityId) {
    const draft = await readObject(unitDraftKey(meta.identityId, unitId));
    if (draft) {
      contents.push(draft);
      const fresh = await unitRecords(client, unitId);
      records = {
        words: { ...records.words, ...fresh.words },
        questions: { ...records.questions, ...fresh.questions },
        files: { ...records.files, ...fresh.files },
      };
    }
  }
  return { contents, ...records };
}

export function createGradingDeps(): GradingDeps {
  return {
    loadUnitGradingData,
    graders: {
      definition: gradeDefinition,
      vocabularyMismatch: async (p) => {
        const r = await gradeVocabularyWord(p);
        return {
          verdict: r.verdict === "misspelled" ? "misspelled" : "incorrect",
          reason: r.reason,
        };
      },
      shortAnswer: gradeShortAnswer,
      customAI: ({ expected: _expected, ...p }) => gradeCustomAIAnswer(p),
      sketch: verifySketchImage,
      transcribe: (recording, prompt) => {
        if (!recording.audioUrl) throw new Error("The recording link is missing");
        return transcribeRecording(recording.audioUrl, prompt);
      },
      compareSpoken: compareSpokenAnswer,
    },
    storageKeyOfUrl: (url: string) => storageKeyOfUrl(url),
    now: () => Date.now(),
  };
}
