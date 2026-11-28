/**
 * Signed grading verdicts.
 *
 * Grading runs in Next server actions, which act with the student's own
 * credentials, so the backend cannot tell a server action's write from the
 * browser's. The server action therefore signs each verdict it reaches with
 * GRADING_SIGNING_SECRET, and the gradeAction Lambda stores a verdict only when
 * the signature checks out and the verdict matches the answer being saved.
 *
 * Server only (uses node:crypto and the signing secret). Never import this
 * from browser code.
 */

import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import type { GradedBlockType } from "./gradedBlocks";

export const GRADING_TOKEN_VERSION = 1;
/** Long enough for a slow upload of the answer, short enough to limit replay. */
export const GRADING_TOKEN_TTL_MS = 15 * 60 * 1000;
const MIN_SECRET_LENGTH = 32;

export type SignedVerdictValue = "correct" | "misspelled" | "incorrect" | "error";

/** What the grader concluded about one answer, bound to who gave it. */
export interface GradingVerdict {
  v: typeof GRADING_TOKEN_VERSION;
  kind: "verdict";
  /** Cognito sub of the student the verdict is for. */
  sub: string;
  unitId: string;
  blockRef: string;
  blockType: GradedBlockType;
  questionKey: string;
  /** Questions in the block, from the unit content. */
  questionCount: number;
  /** Graded blocks in the unit, from the unit content. */
  unitBlockCount: number;
  /** Meaning association mode the answer belongs to. */
  mode?: string;
  /** Meaning association modes enabled on the block. */
  modes?: string[];
  /** Call-response block whose graded slide holds this block. */
  parentBlockRef?: string;
  /** The cue of that block whose slide holds this block. */
  parentQuestionKey?: string;
  /** For a call-response cue: graded blocks on its slide, scored with it. */
  slideBlockCount?: number;
  inputMethod: string;
  /** answerDigest() of the typed text or chosen option, when there is one. */
  answerDigest?: string;
  /** Storage key of the recording or photo that was graded. */
  audioPath?: string;
  imagePath?: string;
  /** Server-side transcript of the recording. */
  transcript?: string;
  /** For a quiz option: whether the student has it ticked. */
  selected?: boolean;
  correct: boolean;
  verdict: SignedVerdictValue;
  /** 0..100 */
  score: number;
  confidence?: number;
  reason?: string;
  needsReview: boolean;
  iat: number;
  exp: number;
  nonce: string;
}

/** An AI summary of a whole grade, bound to the grade it summarises. */
export interface GradingSummary {
  v: typeof GRADING_TOKEN_VERSION;
  kind: "summary";
  sub: string;
  gradeId: string;
  digest: string;
  iat: number;
  exp: number;
  nonce: string;
}

/**
 * Practice drill content the server generated (app/actions/drill.ts). Drills
 * are stored on the student's own PracticeSession, which the student can
 * write, so server grading only grades against drill content that carries
 * this grant: the content's digest, signed when it was generated.
 */
export interface DrillContentGrant {
  v: typeof GRADING_TOKEN_VERSION;
  kind: "drill";
  /** The unit the drill was generated from. */
  unitId: string;
  /** canonicalDigest() of the generated blocks. */
  digest: string;
  iat: number;
  exp: number;
  nonce: string;
}

export type GradingToken = GradingVerdict | GradingSummary | DrillContentGrant;

type Unsigned<T> = Omit<T, "v" | "iat" | "exp" | "nonce">;

/** Drills can be resumed or replayed long after they were generated. */
export const DRILL_CONTENT_TTL_MS = 2 * 365 * 24 * 60 * 60 * 1000;

export class GradingSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GradingSignatureError";
  }
}

function signingSecret(): string {
  const secret = process.env.GRADING_SIGNING_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new GradingSignatureError(
      "GRADING_SIGNING_SECRET is not configured",
    );
  }
  return secret;
}

const base64url = (value: Buffer | string) =>
  Buffer.from(value).toString("base64url");

function mac(body: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`grading.v1.${body}`).digest();
}

/** sha256 of an answer in a form that ignores case and outer whitespace. */
export function answerDigest(inputMethod: string, value: unknown): string {
  const text = String(value ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  return createHash("sha256").update(`${inputMethod}\n${text}`).digest("hex");
}

/** sha256 of text that must match exactly (an AI summary). */
export function exactDigest(value: unknown): string {
  return createHash("sha256").update(String(value ?? "")).digest("hex");
}

/** JSON with object keys sorted, so the same data always serializes alike. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item ?? null)).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  const json = JSON.stringify(value);
  return json === undefined ? "null" : json;
}

/**
 * sha256 of JSON data regardless of key order. DynamoDB does not keep the key
 * order of stored JSON, so stored drill content is compared this way.
 */
export function canonicalDigest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function sign<T extends GradingToken>(
  payload: Unsigned<T>,
  now: number,
  ttlMs = GRADING_TOKEN_TTL_MS,
): string {
  const full = {
    ...payload,
    v: GRADING_TOKEN_VERSION,
    iat: now,
    exp: now + ttlMs,
    nonce: randomUUID(),
  };
  const body = base64url(JSON.stringify(full));
  return `${body}.${base64url(mac(body, signingSecret()))}`;
}

export function signVerdict(
  payload: Unsigned<GradingVerdict>,
  now = Date.now(),
): string {
  return sign<GradingVerdict>(payload, now);
}

export function signSummary(
  payload: Unsigned<GradingSummary>,
  now = Date.now(),
): string {
  return sign<GradingSummary>(payload, now);
}

export function signDrillContent(
  payload: Unsigned<DrillContentGrant>,
  now = Date.now(),
): string {
  return sign<DrillContentGrant>(payload, now, DRILL_CONTENT_TTL_MS);
}

/** The token's payload; throws GradingSignatureError when it is not genuine. */
export function verifyGradingToken(token: unknown, now = Date.now()): GradingToken {
  if (typeof token !== "string" || token.length > 16_000) {
    throw new GradingSignatureError("Missing grading token");
  }
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) {
    throw new GradingSignatureError("Malformed grading token");
  }
  const expected = mac(body, signingSecret());
  let given: Buffer;
  try {
    given = Buffer.from(signature, "base64url");
  } catch {
    throw new GradingSignatureError("Malformed grading token");
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new GradingSignatureError("Grading token signature is invalid");
  }
  let payload: GradingToken;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw new GradingSignatureError("Malformed grading token");
  }
  if (payload?.v !== GRADING_TOKEN_VERSION) {
    throw new GradingSignatureError("Unsupported grading token");
  }
  if (typeof payload.exp !== "number" || payload.exp < now) {
    throw new GradingSignatureError("Grading token has expired");
  }
  if (payload.kind !== "verdict" && payload.kind !== "summary" && payload.kind !== "drill") {
    throw new GradingSignatureError("Unsupported grading token");
  }
  return payload;
}

export function verifyVerdictToken(token: unknown, now = Date.now()): GradingVerdict {
  const payload = verifyGradingToken(token, now);
  if (payload.kind !== "verdict") {
    throw new GradingSignatureError("Not a verdict token");
  }
  return payload;
}

export function verifySummaryToken(token: unknown, now = Date.now()): GradingSummary {
  const payload = verifyGradingToken(token, now);
  if (payload.kind !== "summary") {
    throw new GradingSignatureError("Not a summary token");
  }
  return payload;
}

/** Whether `blocks` is drill content the server generated for `unitId`. */
export function isSignedDrillContent(
  token: unknown,
  unitId: unknown,
  blocks: unknown,
  now = Date.now(),
): boolean {
  try {
    const payload = verifyGradingToken(token, now);
    return (
      payload.kind === "drill" &&
      typeof unitId === "string" &&
      payload.unitId === unitId &&
      payload.digest === canonicalDigest(blocks)
    );
  } catch (error) {
    if (error instanceof GradingSignatureError) return false;
    throw error;
  }
}
