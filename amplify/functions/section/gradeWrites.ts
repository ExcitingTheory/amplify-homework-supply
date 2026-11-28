/**
 * gradeAction: the only way a student's grade is written.
 *
 * Students can read their Grade and GradeResponse items but not write them.
 * Every change goes through these actions, which:
 *   - create grades with the owner, section and instructor group derived
 *     from the caller, never from the request;
 *   - store a verdict only when it arrives with a genuine signed token from
 *     server-side grading (gradingSignature.ts) that matches the answer;
 *   - decide each block's accuracy and completion, the unit's accuracy and
 *     completion, and the late policy from those verdicts (gradeBlockSummary).
 *
 * Display state the browser sends (which tab is open, what was dragged) is
 * kept with score-bearing fields removed.
 */

import {
  answerDigest,
  exactDigest,
  GradingSignatureError,
  verifySummaryToken,
  verifyVerdictToken,
  type GradingVerdict,
} from "../../../src/utils/gradingSignature";
import {
  decideGrade,
  sanitizeGradeData,
  type GradedResponseFacts,
} from "../../../src/utils/gradeBlockSummary";
import { isValidQuestionKey } from "../../../src/utils/gradedBlocks";
import { computeUnitAccuracy } from "../../../src/utils/unitAccuracy";
import {
  resolveLatePolicy,
  shouldFlagOutsideSectionDateSubmission,
} from "../../../src/utils/assignmentTiming";

export interface GradeCaller {
  userId: string;
  username: string;
  groups: string[];
  /** Every owner string that identifies the caller (sub, username, sub::username). */
  ownerIds: string[];
}

export interface StoredGrade {
  id: string;
  owner?: string | null;
  unitID: string;
  sectionID?: string | null;
  instructorGroup?: string | null;
  identityId?: string | null;
  data?: unknown;
  feedback?: unknown;
  accuracy?: number | null;
  complete?: boolean | null;
  outsideSectionDateRange?: boolean | null;
  gradedBlockCount?: number | null;
  latePolicy?: unknown;
  practiceSessionID?: string | null;
  _version?: number | null;
  createdAt?: string | null;
  [key: string]: unknown;
}

export interface StoredResponse extends GradedResponseFacts {
  id: string;
  gradeID: string;
  owner?: string | null;
  blockRef?: string | null;
  inputMethod?: string | null;
  prompt?: string | null;
  imagePath?: string | null;
  strokes?: unknown;
  confidence?: number | null;
  needsReview?: boolean | null;
  history?: unknown[] | null;
  verdictNonce?: string | null;
  submittedAt?: string | null;
}

export interface SectionFacts {
  id: string;
  lateWorkPolicy?: unknown;
  latePolicyOverrides?: unknown;
  acceptWorkOutsideSectionDates?: boolean | null;
  startDate?: string | null;
  endDate?: string | null;
  timezone?: string | null;
}

export interface AssignmentFacts {
  id: string;
  sectionID?: string | null;
  learner?: string | null;
  dueDate?: string | null;
  availableUntil?: string | null;
  allowLateCompletion?: boolean | null;
  lateStatus?: string | null;
  _version?: number | null;
}

export class GradeConflictError extends Error {
  constructor() {
    super("The grade changed while it was being saved");
    this.name = "GradeConflictError";
  }
}

export interface GradeStore {
  getGrade(id: string): Promise<StoredGrade | null>;
  createGrade(input: Record<string, unknown>): Promise<StoredGrade>;
  /** Conditional on `_version` matching expectedVersion; throws GradeConflictError. */
  updateGrade(
    input: Record<string, unknown>,
    expectedVersion: number | null | undefined,
  ): Promise<StoredGrade>;
  getResponse(id: string): Promise<StoredResponse | null>;
  putResponse(input: Record<string, unknown>, exists: boolean): Promise<void>;
  listResponses(gradeId: string): Promise<StoredResponse[]>;
  getUnit(id: string): Promise<{
    id: string;
    owner?: string | null;
    _version?: number | null;
    timeLimitSeconds?: number | null;
  } | null>;
  getSection(id: string): Promise<SectionFacts | null>;
  listAssignments(unitId: string, sectionId: string): Promise<AssignmentFacts[]>;
  updateAssignment(input: { id: string; lateStatus: string; _version?: number | null }): Promise<void>;
  platformAcceptsOutsideDates(): Promise<boolean>;
  getPracticeSession(id: string): Promise<PracticeSessionFacts | null>;
  /** Every grade of a practice session (one per attempt). */
  listPracticeGrades(practiceSessionId: string): Promise<StoredGrade[]>;
}

export interface PracticeSessionFacts {
  id: string;
  owner?: string | null;
  unitID?: string | null;
  sectionID?: string | null;
}

export class GradeActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GradeActionError";
  }
}

const MAX_TEXT = 5000;
const MAX_PROMPT = 500;
const MAX_HISTORY = 3;
const MAX_STATE_BYTES = 300_000;
const MAX_ATTEMPTS = 4;
const IDENTITY_ID = /^[a-z]{2}(-gov)?-[a-z]+-\d:[0-9a-f-]{36}$/;
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const INPUT_METHODS = ["TEXT", "AUDIO", "DRAWING", "IMAGE", "CHOICE"];
const VERDICT_ENUM: Record<string, string> = {
  correct: "CORRECT",
  misspelled: "MISSPELLED",
  incorrect: "INCORRECT",
  error: "ERROR",
};

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function parseJson(value: unknown): any {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

const clip = (value: unknown, max: number): string | null =>
  value == null ? null : String(value).slice(0, max);

function ownedByCaller(grade: StoredGrade, caller: GradeCaller): boolean {
  return typeof grade.owner === "string" && caller.ownerIds.includes(grade.owner);
}

function assertKey(value: unknown, what: string): string {
  if (!isValidQuestionKey(value)) throw new GradeActionError(`Invalid ${what}`);
  return value;
}

function instructorGroupFor(sectionId: string | null | undefined): string | null {
  return sectionId ? `section-${sectionId}-instructors` : null;
}

/** The grade as returned to the browser, with JSON fields parsed. */
export function publicGrade(grade: StoredGrade): StoredGrade {
  return {
    ...grade,
    data: parseJson(grade.data) ?? {},
    feedback: parseJson(grade.feedback) ?? grade.feedback ?? null,
    latePolicy: parseJson(grade.latePolicy) ?? null,
  };
}

async function loadOwnGrade(
  store: GradeStore,
  caller: GradeCaller,
  gradeId: unknown,
): Promise<StoredGrade> {
  if (typeof gradeId !== "string" || !gradeId || gradeId.length > 200) {
    throw new GradeActionError("Invalid grade");
  }
  const grade = await store.getGrade(gradeId);
  if (!grade) throw new GradeActionError("Grade not found");
  if (!ownedByCaller(grade, caller)) {
    throw new GradeActionError("Unauthorized: grade is not owned by the current user");
  }
  return grade;
}

// ── startGrade ──────────────────────────────────────────────────────────────

/** The caller's own practice session. */
async function ownPracticeSession(
  store: GradeStore,
  caller: GradeCaller,
  id: unknown,
): Promise<PracticeSessionFacts & { unitID: string }> {
  if (typeof id !== "string" || !ID.test(id)) throw new GradeActionError("Invalid practice session");
  const session = await store.getPracticeSession(id);
  if (!session) throw new GradeActionError("Practice session not found");
  if (typeof session.owner !== "string" || !caller.ownerIds.includes(session.owner)) {
    throw new GradeActionError("Unauthorized: practice session is not yours");
  }
  if (!session.unitID) throw new GradeActionError("Practice session has no unit");
  return session as PracticeSessionFacts & { unitID: string };
}

async function startGrade(store: GradeStore, caller: GradeCaller, args: Record<string, any>) {
  // A practice drill attempt: the unit and attempt number come from the
  // caller's own session, and practice grades belong to no section.
  const practice =
    args.practiceSessionID != null
      ? await ownPracticeSession(store, caller, args.practiceSessionID)
      : null;
  const unitId = practice ? practice.unitID : args.unitId;
  if (typeof unitId !== "string" || !ID.test(unitId)) {
    throw new GradeActionError("Invalid unit");
  }
  const unit = await store.getUnit(unitId);
  if (!unit) throw new GradeActionError("Unit not found");

  let sectionId: string | null = null;
  if (!practice && args.sectionId != null && args.sectionId !== "") {
    if (typeof args.sectionId !== "string" || !ID.test(args.sectionId)) {
      throw new GradeActionError("Invalid section");
    }
    const member =
      caller.groups.includes(`section-${args.sectionId}-learners`) ||
      caller.groups.includes(`section-${args.sectionId}-instructors`) ||
      caller.groups.includes("Admins");
    if (!member) throw new GradeActionError("You are not in that section");
    sectionId = args.sectionId;
  }

  const practiceSessionID = practice ? practice.id : null;
  const attempt = practice
    ? (await store.listPracticeGrades(practice.id)).length + 1
    : Number.isInteger(args.attempt) && args.attempt > 0 && args.attempt < 1000
      ? args.attempt
      : null;

  const created = await store.createGrade({
    owner: `${caller.userId}::${caller.username}`,
    unitID: unitId,
    sectionID: sectionId,
    instructorGroup: instructorGroupFor(sectionId),
    identityId:
      typeof args.identityId === "string" && IDENTITY_ID.test(args.identityId)
        ? args.identityId
        : null,
    instructor: unit.owner ?? "",
    unitVersion: unit._version ?? 1,
    complete: false,
    accuracy: null,
    data: JSON.stringify({}),
    timerStarted: !practice && Number(unit.timeLimitSeconds) > 0 ? true : null,
    ...(practiceSessionID ? { practiceSessionID } : {}),
    ...(attempt ? { attempt } : {}),
  });
  return { grade: publicGrade(created) };
}

// ── saveResponse ────────────────────────────────────────────────────────────

/** The answer fields a browser may send for a response. */
function rawResponseFields(response: Record<string, any>) {
  const inputMethod = INPUT_METHODS.includes(response.inputMethod)
    ? response.inputMethod
    : "TEXT";
  const out: Record<string, unknown> = { inputMethod };
  if ("prompt" in response) out.prompt = clip(response.prompt, MAX_PROMPT);
  if ("text" in response) out.text = clip(response.text, MAX_TEXT);
  if ("audioPath" in response) out.audioPath = clip(response.audioPath, 1024);
  if ("imagePath" in response) out.imagePath = clip(response.imagePath, 1024);
  if ("strokes" in response && (response.strokes == null || isRecord(response.strokes))) {
    out.strokes = response.strokes ?? null;
  }
  out.submittedAt =
    typeof response.submittedAt === "string" && !Number.isNaN(Date.parse(response.submittedAt))
      ? response.submittedAt
      : new Date().toISOString();
  return out;
}

/** An earlier attempt as kept in GradeResponse.history. */
function historyEntry(existing: StoredResponse) {
  const strokes = isRecord(existing.strokes) ? existing.strokes : null;
  return {
    inputMethod: existing.inputMethod ?? null,
    text: existing.text ?? null,
    transcript: existing.transcript ?? null,
    audioPath: existing.audioPath ?? null,
    imagePath: existing.imagePath ?? null,
    strokeCount: strokes && Array.isArray(strokes.strokes) ? strokes.strokes.length : null,
    verdict: existing.verdict ?? null,
    correct: existing.correct ?? null,
    score: existing.score ?? null,
    reason: existing.reason ?? null,
    needsReview: existing.needsReview ?? null,
    submittedAt: existing.submittedAt ?? null,
  };
}

const CLEARED_VERDICT = {
  verdict: null,
  correct: null,
  score: null,
  confidence: null,
  reason: null,
  needsReview: false,
  verdictNonce: null,
  selected: null,
};

/** Checks a verified verdict belongs to this answer; returns the stored fields. */
function verdictFields(
  verdict: GradingVerdict,
  caller: GradeCaller,
  grade: StoredGrade,
  questionKey: string,
  merged: Record<string, any>,
  existing: StoredResponse | null,
) {
  if (verdict.sub !== caller.userId) {
    throw new GradeActionError("That verdict was graded for someone else");
  }
  // Practice drill answers are graded against the drill's own content.
  const gradedUnit = grade.practiceSessionID ? `drill-${grade.practiceSessionID}` : grade.unitID;
  if (verdict.unitId !== gradedUnit) {
    throw new GradeActionError("That verdict is for another unit");
  }
  if (verdict.questionKey !== questionKey) {
    throw new GradeActionError("That verdict is for another question");
  }
  if (existing?.blockRef && existing.blockRef !== verdict.blockRef) {
    throw new GradeActionError("That verdict is for another block");
  }
  if (verdict.answerDigest) {
    const label = verdict.inputMethod === "choice" ? "choice" : "text";
    if (answerDigest(label, merged.text) !== verdict.answerDigest) {
      throw new GradeActionError("The answer does not match its verdict");
    }
  }
  if (verdict.audioPath && merged.audioPath !== verdict.audioPath) {
    throw new GradeActionError("The recording does not match its verdict");
  }
  if (verdict.imagePath && merged.imagePath !== verdict.imagePath) {
    throw new GradeActionError("The photo does not match its verdict");
  }
  return {
    verdict: VERDICT_ENUM[verdict.verdict] ?? "ERROR",
    correct: verdict.correct === true,
    score: verdict.score,
    confidence: verdict.confidence ?? null,
    reason: clip(verdict.reason, 1000),
    needsReview: verdict.needsReview === true,
    transcript: verdict.transcript !== undefined ? clip(verdict.transcript, MAX_TEXT) : merged.transcript ?? null,
    blockRef: verdict.blockRef,
    blockType: verdict.blockType,
    questionCount: verdict.questionCount,
    mode: verdict.mode ?? null,
    blockModes: verdict.modes ?? null,
    parentBlockRef: verdict.parentBlockRef ?? null,
    parentQuestionKey: verdict.parentQuestionKey ?? null,
    slideBlockCount: verdict.slideBlockCount ?? null,
    selected: verdict.selected ?? null,
    verdictNonce: verdict.nonce,
    gradedAt: new Date(verdict.iat).toISOString(),
  };
}

async function saveResponse(
  store: GradeStore,
  caller: GradeCaller,
  args: Record<string, any>,
  now: number,
) {
  const blockKey = assertKey(args.blockKey, "block");
  const questionKey = assertKey(args.questionKey, "question");
  const response = parseJson(args.response);
  if (!isRecord(response)) throw new GradeActionError("Invalid student response payload");
  const grade = await loadOwnGrade(store, caller, args.gradeId);

  let verdict: GradingVerdict | null = null;
  if (args.token != null) {
    try {
      verdict = verifyVerdictToken(args.token, now);
    } catch (error) {
      if (error instanceof GradingSignatureError) {
        throw new GradeActionError(error.message);
      }
      throw error;
    }
  }

  const id = `${grade.id}:${blockKey}:${questionKey}`;
  const existing = await store.getResponse(id);
  if (existing && (existing.gradeID !== grade.id || existing.owner !== grade.owner)) {
    throw new GradeActionError("Unauthorized: response does not belong to this grade");
  }

  const raw = rawResponseFields(response);
  // Fields the request leaves out keep their stored values.
  const merged: Record<string, any> = {
    ...(existing ?? {}),
    ...raw,
  };

  const sameAttempt = !!verdict && !!existing?.verdictNonce && existing.verdictNonce === verdict.nonce;
  let decided: Record<string, unknown>;
  let attempts = existing?.attempts ?? 0;
  let history = Array.isArray(existing?.history) ? existing!.history! : [];
  if (verdict) {
    decided = verdictFields(verdict, caller, grade, questionKey, merged, existing);
    if (!sameAttempt) {
      attempts += 1;
      if (existing?.verdict) history = [historyEntry(existing), ...history].slice(0, MAX_HISTORY);
    }
  } else {
    // A new, ungraded answer replaces the graded one: the old attempt moves to
    // history and the question waits for its verdict.
    decided = { ...CLEARED_VERDICT };
    if (existing?.verdict) history = [historyEntry(existing), ...history].slice(0, MAX_HISTORY);
    if (existing?.blockRef) decided.blockRef = existing.blockRef;
  }

  await store.putResponse(
    {
      id,
      gradeID: grade.id,
      blockKey,
      questionKey,
      unitID: grade.unitID ?? null,
      sectionID: grade.sectionID ?? null,
      instructorGroup: grade.instructorGroup ?? instructorGroupFor(grade.sectionID),
      owner: grade.owner,
      ...raw,
      ...decided,
      attempts: Math.max(1, attempts),
      history,
    },
    !!existing,
  );

  const updated = await recomputeGrade(store, grade.id, {
    gradedBlockCount: verdict?.unitBlockCount,
    groups: caller.groups,
  });
  return { grade: publicGrade(updated) };
}

// ── saveBlockState ──────────────────────────────────────────────────────────

async function saveBlockState(store: GradeStore, caller: GradeCaller, args: Record<string, any>) {
  const state = parseJson(args.state);
  if (!isRecord(state)) throw new GradeActionError("Invalid block state");
  if (JSON.stringify(state).length > MAX_STATE_BYTES) {
    throw new GradeActionError("Block state is too large");
  }
  for (const key of Object.keys(state)) assertKey(key, "block");
  const grade = await loadOwnGrade(store, caller, args.gradeId);
  const updated = await recomputeGrade(store, grade.id, { state, groups: caller.groups });
  return { grade: publicGrade(updated) };
}

// ── saveSummary ─────────────────────────────────────────────────────────────

async function saveSummary(
  store: GradeStore,
  caller: GradeCaller,
  args: Record<string, any>,
  now: number,
) {
  const grade = await loadOwnGrade(store, caller, args.gradeId);
  const feedback = args.feedback;
  if (typeof feedback !== "string" || feedback.length > 20_000 || parseJson(feedback) === undefined) {
    throw new GradeActionError("Invalid summary");
  }
  let summary;
  try {
    summary = verifySummaryToken(args.token, now);
  } catch (error) {
    if (error instanceof GradingSignatureError) throw new GradeActionError(error.message);
    throw error;
  }
  if (summary.sub !== caller.userId || summary.gradeId !== grade.id) {
    throw new GradeActionError("That summary is for another grade");
  }
  if (summary.digest !== exactDigest(feedback)) {
    throw new GradeActionError("The summary does not match its signature");
  }
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = attempt === 0 ? grade : await store.getGrade(grade.id);
    if (!current) throw new GradeActionError("Grade not found");
    try {
      const updated = await store.updateGrade(
        { id: grade.id, feedback },
        current._version,
      );
      return { grade: publicGrade(updated) };
    } catch (error) {
      if (!(error instanceof GradeConflictError)) throw error;
    }
  }
  throw new GradeConflictError();
}

// ── addFiles ────────────────────────────────────────────────────────────────

/** Records uploaded recordings on the grade (Grade.files), the caller's own only. */
async function addFiles(store: GradeStore, caller: GradeCaller, args: Record<string, any>) {
  const grade = await loadOwnGrade(store, caller, args.gradeId);
  const identityId =
    grade.identityId ||
    (typeof args.identityId === "string" && IDENTITY_ID.test(args.identityId)
      ? args.identityId
      : null);
  if (!identityId) throw new GradeActionError("The grade has no storage identity");
  const prefix = `private/${identityId}/`;
  const files = Array.isArray(args.files) ? args.files : [];
  if (
    files.length === 0 ||
    files.length > 20 ||
    !files.every(
      (key: unknown) =>
        typeof key === "string" &&
        key.length <= 1024 &&
        key.startsWith(prefix) &&
        !key.split("/").some((part) => part === "." || part === ".."),
    )
  ) {
    throw new GradeActionError("Those files are not your uploads");
  }
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = attempt === 0 ? grade : await store.getGrade(grade.id);
    if (!current) throw new GradeActionError("Grade not found");
    const existing = Array.isArray(current.files) ? (current.files as string[]) : [];
    try {
      const updated = await store.updateGrade(
        {
          id: grade.id,
          files: [...new Set([...existing, ...files])].slice(-200),
          identityId,
        },
        current._version,
      );
      return { grade: publicGrade(updated) };
    } catch (error) {
      if (!(error instanceof GradeConflictError)) throw error;
    }
  }
  throw new GradeConflictError();
}

// ── recordPracticeGrade ─────────────────────────────────────────────────────

const byNewestAttempt = (a: StoredGrade, b: StoredGrade) =>
  (Number(b.attempt) || 0) - (Number(a.attempt) || 0) ||
  String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""));

/**
 * Finishes the latest attempt at a practice drill. Drill answers are graded
 * on the server against drill content the server generated, and saved to the
 * attempt's grade (startGrade with practiceSessionID) like any other answers,
 * so its scores come from verified verdicts only. A drill can be finished
 * with blocks left (or as a retry of the missed blocks only): its accuracy is
 * then over the completed blocks, and percentComplete says how many those were.
 */
async function recordPracticeGrade(
  store: GradeStore,
  caller: GradeCaller,
  args: Record<string, any>,
) {
  const session = await ownPracticeSession(store, caller, args.practiceSessionId);
  const grades = await store.listPracticeGrades(session.id);
  const latest = grades.filter((g) => ownedByCaller(g, caller)).sort(byNewestAttempt)[0];
  if (latest?.complete === true) return { grade: publicGrade(latest) };
  if (latest) {
    const updated = await recomputeGrade(store, latest.id, { finish: true, groups: caller.groups });
    return { grade: publicGrade(updated) };
  }
  // Finished without answering anything.
  const created = await store.createGrade({
    owner: `${caller.userId}::${caller.username}`,
    unitID: session.unitID,
    practiceSessionID: session.id,
    attempt: grades.length + 1,
    data: JSON.stringify({}),
    accuracy: 0,
    complete: true,
    percentComplete: 0,
  });
  return { grade: publicGrade(created) };
}

// ── Deciding the grade ──────────────────────────────────────────────────────

interface LateOutcome {
  lateStatus: "KEPT" | "DROPPED" | "PENDING";
  scorePenaltyPercent: number | null;
  xpPenaltyPercent: number | null;
}

function lateWindowPassed(assignment: AssignmentFacts, at: Date): boolean {
  if (assignment.allowLateCompletion === false) return false;
  if (assignment.lateStatus === "DROPPED" || assignment.lateStatus === "KEPT") return false;
  const until = assignment.availableUntil || assignment.dueDate;
  return !!until && at > new Date(until);
}

function pickAssignment(
  assignments: AssignmentFacts[],
  groups: string[],
  sectionId: string,
): AssignmentFacts | undefined {
  const mine = new Set(groups);
  return (
    assignments.find((a) => a.sectionID === sectionId && !!a.learner && mine.has(a.learner)) ??
    assignments.find((a) => a.sectionID === sectionId && !a.learner)
  );
}

/** Late policy and date-range checks, applied once when the unit completes. */
async function completionChecks(
  store: GradeStore,
  grade: StoredGrade,
  groups: string[],
  accuracy: number,
  at: Date,
): Promise<{ accuracy: number; outsideSectionDateRange: boolean; late: LateOutcome | null }> {
  if (!grade.sectionID) return { accuracy, outsideSectionDateRange: false, late: null };
  const [section, assignments, platformDefault] = await Promise.all([
    store.getSection(grade.sectionID),
    store.listAssignments(grade.unitID, grade.sectionID),
    store.platformAcceptsOutsideDates(),
  ]);
  const outsideSectionDateRange = shouldFlagOutsideSectionDateSubmission(
    section || {},
    platformDefault,
    at,
  );
  const assignment = pickAssignment(assignments, groups, grade.sectionID);
  if (!assignment || !lateWindowPassed(assignment, at)) {
    return { accuracy, outsideSectionDateRange, late: null };
  }
  const policy = resolveLatePolicy(section, grade.unitID);
  let late: LateOutcome;
  if (!policy) {
    late = { lateStatus: "PENDING", scorePenaltyPercent: null, xpPenaltyPercent: null };
  } else if (!policy.acceptLateWork) {
    late = { lateStatus: "DROPPED", scorePenaltyPercent: null, xpPenaltyPercent: 100 };
  } else {
    late = {
      lateStatus: "KEPT",
      scorePenaltyPercent: policy.scorePenaltyPercent,
      xpPenaltyPercent: policy.xpPenaltyPercent,
    };
    if (policy.scorePenaltyPercent != null) {
      accuracy = Math.max(0, Math.round(accuracy * (1 - policy.scorePenaltyPercent / 100)));
    }
  }
  await store
    .updateAssignment({ id: assignment.id, lateStatus: late.lateStatus, _version: assignment._version })
    .catch((error) => console.warn("[gradeAction] Late status update failed:", error));
  return { accuracy, outsideSectionDateRange, late };
}

/**
 * Re-decides a grade from its responses and writes it, retrying when the
 * grade changed underneath. `state` merges new display state first.
 */
export async function recomputeGrade(
  store: GradeStore,
  gradeId: string,
  options: {
    state?: Record<string, unknown>;
    gradedBlockCount?: number;
    groups?: string[];
    /** Complete the grade now (a finished practice drill) from what is verified. */
    finish?: boolean;
  } = {},
): Promise<StoredGrade> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const grade = await store.getGrade(gradeId);
    if (!grade) throw new GradeActionError("Grade not found");
    const saved = parseJson(grade.data);
    const savedData: Record<string, any> = isRecord(saved) ? saved : {};
    let input: Record<string, unknown>;

    if (grade.complete === true) {
      // A completed grade is final (a retry starts a new grade): new display
      // state is kept, but its scores, completion and accuracy stay as decided.
      const data: Record<string, any> = { ...savedData };
      for (const [key, value] of Object.entries(sanitizeGradeData(options.state ?? {}))) {
        data[key] = { ...(isRecord(savedData[key]) ? savedData[key] : {}), ...value };
      }
      input = { id: grade.id, data: JSON.stringify(data) };
    } else {
      const responses = await store.listResponses(gradeId);
      const data = {
        ...sanitizeGradeData(savedData),
        ...sanitizeGradeData(options.state ?? {}),
      };
      const blockCount =
        Number(options.gradedBlockCount) > 0
          ? Number(options.gradedBlockCount)
          : Number(grade.gradedBlockCount) || 0;
      const decided = decideGrade(data, responses, blockCount);
      input = {
        id: grade.id,
        data: JSON.stringify(decided.data),
        complete: decided.complete,
        gradedBlockCount: blockCount || null,
        accuracy: null,
      };
      if (options.finish) {
        input.complete = true;
        input.accuracy = decided.complete && decided.accuracy != null
          ? decided.accuracy
          : computeUnitAccuracy(decided.data);
        input.percentComplete = blockCount > 0
          ? Math.min(100, Math.round((decided.completedBlocks / blockCount) * 100))
          : 0;
      } else if (decided.complete && decided.accuracy != null) {
        const checks = await completionChecks(
          store,
          grade,
          options.groups ?? [],
          decided.accuracy,
          new Date(),
        );
        input.accuracy = checks.accuracy;
        input.outsideSectionDateRange = checks.outsideSectionDateRange;
        input.latePolicy = checks.late ? JSON.stringify(checks.late) : null;
      }
    }
    try {
      return await store.updateGrade(input, grade._version);
    } catch (error) {
      if (!(error instanceof GradeConflictError)) throw error;
    }
  }
  throw new GradeConflictError();
}

// ── Dispatch ────────────────────────────────────────────────────────────────

export const GRADE_ACTIONS = [
  "startGrade",
  "saveResponse",
  "saveBlockState",
  "saveSummary",
  "addFiles",
  "recordPracticeGrade",
] as const;

export type GradeActionName = (typeof GRADE_ACTIONS)[number];

export function parseGradeActionArgs(value: unknown): Record<string, any> {
  const parsed = parseJson(value);
  if (parsed == null) return {};
  if (!isRecord(parsed)) throw new GradeActionError("Invalid arguments");
  return parsed;
}

export async function runGradeAction(
  store: GradeStore,
  caller: GradeCaller,
  request: { action: unknown; args: unknown },
  now = Date.now(),
): Promise<unknown> {
  const action = request.action;
  if (typeof action !== "string" || !(GRADE_ACTIONS as readonly string[]).includes(action)) {
    throw new GradeActionError("Unknown grade action");
  }
  const args = parseGradeActionArgs(request.args);
  switch (action as GradeActionName) {
    case "startGrade":
      return startGrade(store, caller, args);
    case "saveResponse":
      return saveResponse(store, caller, args, now);
    case "saveBlockState":
      return saveBlockState(store, caller, args);
    case "saveSummary":
      return saveSummary(store, caller, args, now);
    case "addFiles":
      return addFiles(store, caller, args);
    case "recordPracticeGrade":
      return recordPracticeGrade(store, caller, args);
  }
}
