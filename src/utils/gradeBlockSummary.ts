/**
 * Grade block data decided from graded responses.
 *
 * Each exercise block keeps its own display state in Grade.data[blockKey]
 * (what was picked, which tab is open, transcripts shown). The score-bearing
 * fields (accuracy, completion, counts and per-question verdicts) are decided
 * here from GradeResponse items whose verdicts the backend verified, never
 * from what the browser sent. The shapes match what each block's component
 * already reads, so components keep rendering saved grades unchanged.
 *
 * Pure module: used by the gradeAction Lambda and by tests.
 */

import { blockEntryAccuracy, computeUnitAccuracy } from "./unitAccuracy";
import { MEANING_ASSOCIATION_MODES } from "./gradedBlocks";

/** A GradeResponse as the summary needs it. */
export interface GradedResponseFacts {
  blockKey: string;
  questionKey: string;
  /** The block's ref in the unit content (gradedBlocks.ts). */
  blockRef?: string | null;
  /**
   * Set for blocks on a call-response slide. They do not count toward the
   * unit on their own: they are scored with their cue (parentQuestionKey).
   */
  parentBlockRef?: string | null;
  parentQuestionKey?: string | null;
  /** On a call-response cue: graded blocks on the cue's slide. */
  slideBlockCount?: number | null;
  blockType?: string | null;
  questionCount?: number | null;
  mode?: string | null;
  /** Meaning association modes enabled on the block. */
  blockModes?: ReadonlyArray<string | null> | null;
  /** Set only for verified verdicts. */
  verdict?: string | null;
  correct?: boolean | null;
  score?: number | null;
  reason?: string | null;
  selected?: boolean | null;
  attempts?: number | null;
  text?: string | null;
  transcript?: string | null;
  audioPath?: string | null;
}

type Entry = Record<string, any>;

/** Fields only the backend may set, at block level. */
const BLOCK_SCORE_FIELDS = [
  "complete",
  "accuracy",
  "percentComplete",
  "score",
  "correctCount",
  "answeredCount",
  "totalWords",
  "results",
  "correctAnswers",
  "attemptedAnswers",
  "verifiedAnswers",
  "attemptsCount",
] as const;

/** Fields only the backend may set inside a meaning association mode. */
const MODE_SCORE_FIELDS = [
  "complete",
  "accuracy",
  "percentComplete",
  "verifiedAnswers",
  "attemptsCount",
] as const;

const isRecord = (value: unknown): value is Entry =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Display state from the browser with every score-bearing field removed, so
 * a block can only score through verified responses.
 */
export function sanitizeBlockState(state: unknown): Entry {
  if (!isRecord(state)) return {};
  const out: Entry = { ...state };
  for (const field of BLOCK_SCORE_FIELDS) delete out[field];
  for (const mode of MEANING_ASSOCIATION_MODES) {
    if (isRecord(out[mode])) {
      const m: Entry = { ...out[mode] };
      for (const field of MODE_SCORE_FIELDS) delete m[field];
      out[mode] = m;
    }
  }
  // AnswerComponent keeps verdicts in `feedback`; they are rebuilt below.
  if (isRecord(out.feedback)) delete out.feedback;
  if (isRecord(out.cues)) {
    const cues: Entry = {};
    for (const [id, cue] of Object.entries(out.cues)) {
      if (!isRecord(cue)) continue;
      const { score: _score, slide, attempts: _attempts, ...rest } = cue;
      // Slide blocks keep their display state; their scores come from their
      // own verified answers.
      cues[id] = isRecord(slide)
        ? { ...rest, slide: { blocks: sanitizeGradeData(slide.blocks) } }
        : rest;
    }
    out.cues = cues;
  }
  return out;
}

export function sanitizeGradeData(data: unknown): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  if (!isRecord(data)) return out;
  for (const [key, value] of Object.entries(data)) {
    if (isRecord(value)) out[key] = sanitizeBlockState(value);
  }
  return out;
}

const graded = (r: GradedResponseFacts) => typeof r.verdict === "string" && !!r.verdict;
const pct = (n: number, d: number) => (d > 0 ? Math.floor((n / d) * 100) : 0);
const verdictName = (v: string | null | undefined) => String(v ?? "").toLowerCase();

function count(responses: GradedResponseFacts[]): number {
  const n = Number(responses.find((r) => Number(r.questionCount) > 0)?.questionCount);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function answerBlock(state: Entry, responses: GradedResponseFacts[]): Entry {
  const total = count(responses);
  const done = responses.filter(graded);
  const correctCount = done.filter((r) => r.correct === true).length;
  const feedback: Entry = {};
  for (const r of done) {
    feedback[r.questionKey] = {
      answer: r.correct === true,
      reason: r.reason ?? "",
      score: r.score ?? 0,
      verdict: verdictName(r.verdict),
      ...(r.transcript ? { transcript: r.transcript } : {}),
    };
  }
  return {
    ...state,
    complete: total > 0 && done.length >= total,
    accuracy: pct(correctCount, total),
    totalWords: total,
    correctCount,
    answeredCount: done.length,
    feedback,
  };
}

function questionBlock(
  state: Entry,
  responses: GradedResponseFacts[],
  scoring: "fraction" | "average",
): Entry {
  const total = count(responses);
  const done = responses.filter(graded);
  const results: Entry = {};
  for (const r of done) {
    results[r.questionKey] = {
      answer: r.correct === true,
      ...(scoring === "average" ? { score: r.score ?? 0 } : {}),
      reason: String(r.reason ?? "").slice(0, 500),
    };
  }
  const complete = total > 0 && done.length >= total;
  if (scoring === "average") {
    const avg =
      total > 0 ? done.reduce((sum, r) => sum + (Number(r.score) || 0), 0) / total : 0;
    return { ...state, complete, accuracy: avg / 100, score: avg, results };
  }
  const correct = done.filter((r) => r.correct === true).length;
  return { ...state, complete, accuracy: total > 0 ? correct / total : 0, results };
}

function quizBlock(state: Entry, responses: GradedResponseFacts[]): Entry {
  const needed = count(responses);
  const picked = responses.filter((r) => graded(r) && r.selected !== false);
  const attemptedAnswers: Entry = {};
  const correctAnswers: Entry = {};
  for (const r of picked) {
    attemptedAnswers[r.questionKey] = r.text ?? "";
    if (r.correct === true) correctAnswers[r.questionKey] = r.text ?? "";
  }
  const correct = Object.keys(correctAnswers).length;
  const attempted = Object.keys(attemptedAnswers).length;
  return {
    ...state,
    accuracy: pct(correct, needed),
    attemptedAnswers,
    correctAnswers,
    complete: needed > 0 && attempted >= needed,
    percentComplete: pct(attempted, needed),
  };
}

function meaningAssociationBlock(
  state: Entry,
  responses: GradedResponseFacts[],
  modes: string[],
): Entry {
  const total = count(responses);
  const out: Entry = { ...state };
  let allComplete = modes.length > 0;
  for (const mode of modes) {
    const inMode = responses.filter((r) => graded(r) && r.mode === mode);
    const prefix = `${mode}-`;
    const verified = [
      ...new Set(
        inMode
          .filter((r) => r.correct === true && r.questionKey.startsWith(prefix))
          .map((r) => r.questionKey.slice(prefix.length)),
      ),
    ];
    const attempts = inMode.reduce((sum, r) => sum + Math.max(1, Number(r.attempts) || 1), 0);
    const complete = total > 0 && verified.length >= total;
    allComplete = allComplete && complete;
    if (inMode.length === 0 && !isRecord(state[mode])) continue;
    out[mode] = {
      ...(isRecord(state[mode]) ? state[mode] : {}),
      verifiedAnswers: verified,
      attemptsCount: attempts,
      accuracy: attempts > 0 ? verified.length / attempts : 0,
      percentComplete: total > 0 ? verified.length / total : 0,
      complete,
    };
  }
  out.complete = allComplete;
  return out;
}

/**
 * A call-response block. A cue with a graded slide scores the mean of its
 * spoken score and its slide's score, and is complete once every graded
 * block on the slide is (as CallResponsePlayer's summarizeBlockGrade does).
 * Slide blocks were summarized into cues[cue].slide.blocks by decideGrade.
 */
function callResponseBlock(state: Entry, responses: GradedResponseFacts[]): Entry {
  const total = count(responses);
  const done = responses.filter(graded);
  const cues: Entry = isRecord(state.cues) ? { ...state.cues } : {};
  let sum = 0;
  let completeCues = 0;
  for (const r of done) {
    const cue: Entry = {
      ...(isRecord(cues[r.questionKey]) ? cues[r.questionKey] : {}),
      transcript: r.transcript ?? "",
      score: r.score ?? 0,
      ...(r.audioPath ? { audioPath: r.audioPath } : {}),
      attempts: Math.max(1, Number(r.attempts) || 1),
    };
    let cueScore = Number(r.score) || 0;
    let cueComplete = true;
    const needed = Math.max(0, Math.floor(Number(r.slideBlockCount) || 0));
    if (needed > 0) {
      const slide: Entry = isRecord(cue.slide) ? cue.slide : {};
      const blocks = isRecord(slide.blocks) ? Object.values(slide.blocks) : [];
      const finished = blocks.filter((b) => isRecord(b) && b.complete === true);
      const slideScore = Math.round(
        (finished.reduce((acc, b) => acc + blockEntryAccuracy(b), 0) / needed) * 100,
      );
      cueComplete = finished.length >= needed;
      cue.slide = { ...slide, accuracy: slideScore, complete: cueComplete };
      cueScore = Math.round((cueScore + slideScore) / 2);
    }
    cues[r.questionKey] = cue;
    sum += cueScore;
    if (cueComplete) completeCues += 1;
  }
  return {
    ...state,
    cues,
    complete: total > 0 && completeCues >= total,
    accuracy: Math.round(sum / Math.max(1, total)),
  };
}

function blockModes(responses: GradedResponseFacts[]): string[] {
  const listed = responses.find((r) => Array.isArray(r.blockModes) && r.blockModes.length)?.blockModes;
  const modes = (listed ?? []).filter(
    (mode): mode is string =>
      typeof mode === "string" && (MEANING_ASSOCIATION_MODES as readonly string[]).includes(mode),
  );
  return modes.length ? modes : [...MEANING_ASSOCIATION_MODES];
}

/** One block's data: display state plus the fields decided from responses. */
export function summarizeGradedBlock(
  state: Entry,
  responses: GradedResponseFacts[],
): Entry {
  const type = responses.find((r) => r.blockType)?.blockType;
  switch (type) {
    case "answer":
      return answerBlock(state, responses);
    case "custom-answer":
      return questionBlock(state, responses, "fraction");
    case "custom-ai":
      return questionBlock(state, responses, "average");
    case "quiz":
      return quizBlock(state, responses);
    case "meaning-association":
      return meaningAssociationBlock(state, responses, blockModes(responses));
    case "call-response":
      return callResponseBlock(state, responses);
    default:
      return state;
  }
}

export interface DecidedGrade {
  data: Record<string, Entry>;
  complete: boolean;
  /** 0..100 once complete, otherwise null (as the workbook stored it). */
  accuracy: number | null;
  completedBlocks: number;
}

/**
 * The grade's data, completion and accuracy, decided from verified responses.
 *
 * @param clientData  block display state (sanitized here)
 * @param responses   the grade's GradeResponse items
 * @param gradedBlockCount graded blocks in the unit, from signed verdicts
 */
export function decideGrade(
  clientData: unknown,
  responses: GradedResponseFacts[],
  gradedBlockCount: number,
): DecidedGrade {
  const data = sanitizeGradeData(clientData);
  const byBlock = new Map<string, GradedResponseFacts[]>();
  for (const r of responses) {
    if (!r?.blockKey || !r.blockType) continue;
    const list = byBlock.get(r.blockKey) ?? [];
    list.push(r);
    byBlock.set(r.blockKey, list);
  }
  const nestedIn = (list: GradedResponseFacts[]) => list.find((r) => !!r.parentBlockRef);

  // Where each call-response block's data lives (its saved block key).
  const parentKeys = new Map<string, string>();
  for (const [blockKey, list] of byBlock) {
    if (nestedIn(list)) continue;
    const ref = list.find((r) => r.blockType === "call-response" && r.blockRef)?.blockRef;
    if (ref) parentKeys.set(ref, blockKey);
  }

  const parentKeySet = new Set(parentKeys.values());

  // Blocks on a cue's graded slide are summarized into that cue's slide,
  // where the call-response block scores them with the cue below.
  for (const [blockKey, list] of byBlock) {
    const nested = nestedIn(list);
    if (!nested) continue;
    // A stray top-level copy would count toward the unit on its own.
    if (!parentKeySet.has(blockKey)) delete data[blockKey];
    const cueId = nested.parentQuestionKey;
    // Verdicts signed before cues were recorded cannot be placed in a cue.
    if (!cueId) continue;
    const parentKey = parentKeys.get(nested.parentBlockRef!) ?? nested.parentBlockRef!;
    const parent: Entry = isRecord(data[parentKey]) ? data[parentKey] : {};
    const cues: Entry = isRecord(parent.cues) ? { ...parent.cues } : {};
    const cue: Entry = isRecord(cues[cueId]) ? { ...cues[cueId] } : {};
    const slide: Entry = isRecord(cue.slide) ? { ...cue.slide } : {};
    const blocks: Entry = isRecord(slide.blocks) ? { ...slide.blocks } : {};
    blocks[blockKey] = summarizeGradedBlock(
      isRecord(blocks[blockKey]) ? blocks[blockKey] : {},
      list,
    );
    cues[cueId] = { ...cue, slide: { ...slide, blocks } };
    data[parentKey] = { ...parent, cues };
  }

  // Counted by the block's ref from the unit content, so one block saved
  // under two keys (older grades used runtime node keys) counts once.
  const completedRefs = new Set<string>();
  for (const [blockKey, list] of byBlock) {
    if (nestedIn(list)) continue;
    const entry = summarizeGradedBlock(data[blockKey] ?? {}, list);
    data[blockKey] = entry;
    if (entry.complete === true) {
      completedRefs.add(list.find((r) => r.blockRef)?.blockRef ?? blockKey);
    }
  }
  const completedBlocks = completedRefs.size;
  const complete = gradedBlockCount > 0 && completedBlocks >= gradedBlockCount;
  return {
    data,
    complete,
    accuracy: complete ? computeUnitAccuracy(data) : null,
    completedBlocks,
  };
}
