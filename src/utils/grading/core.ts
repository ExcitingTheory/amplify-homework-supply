/**
 * Isomorphic grading rules.
 *
 * One answer is graded the same way in the browser (for an instant,
 * provisional result) and on the server (for the stored verdict): the block
 * is found in the unit's saved content, and the expected word, question,
 * quiz key, Custom AI criteria or call-response answer is read from the unit
 * and its Word and Question records, never from the request.
 *
 * Exact checks (word recall, quiz options, matching, spoken call-response
 * answers once transcribed) are done here. Steps that need a model are
 * delegated to Graders: the server passes OpenAI graders, the browser passes
 * the on-device model or heuristic. A step whose grader is missing (the
 * browser cannot transcribe or read a drawing) throws CannotGradeHere.
 *
 * Pure module: no Node, browser or AWS APIs.
 */

import {
  asksForDefinition,
  callResponseScript,
  findGradedBlock,
  isValidQuestionKey,
  meaningAssociationQuestionKey,
  type GradedBlockInfo,
} from "../gradedBlocks";
import { scoreSpokenAnswer } from "../callResponse/scoreSpokenAnswer";
import type { CallResponseResponseCue } from "../callResponse/script";

export type AnswerInputMethod = "text" | "audio" | "image" | "drawing" | "choice";
export type VerdictValue = "correct" | "misspelled" | "incorrect" | "error";

export interface GradingRequest {
  unitId: string;
  blockRef: string;
  questionKey: string;
  /** Meaning association mode. */
  mode?: string;
  answer: {
    inputMethod: AnswerInputMethod;
    text?: string;
    /** Storage key of the recording or photo. */
    audioPath?: string;
    imagePath?: string;
    /** Signed URL of that recording, which the server downloads. */
    audioUrl?: string;
    /** PNG of a drawing or photo, base64 or data URL. */
    imageBase64?: string;
    /** Quiz: picked option; meaning association: the dragged word ID. */
    choice?: string;
    /** Quiz: whether the option is now ticked. */
    selected?: boolean;
  };
}

export interface WordRecord {
  id: string;
  phrase?: string | null;
  definition?: string | null;
}

export interface QuestionRecord {
  id: string;
  prompt?: string | null;
  answer?: string | null;
  question?: string | null;
}

/** What grading needs from a unit: its content and the records it links. */
export interface UnitGradingData {
  /** Saved Lexical content to look blocks up in, in order of preference. */
  contents: unknown[];
  words: Record<string, WordRecord | null | undefined>;
  questions: Record<string, QuestionRecord | null | undefined>;
  files?: Record<string, unknown>;
}

export interface PlainGrade {
  answer: boolean;
  reason: string;
  score: number;
}

export interface Graders {
  definition?(p: { word: string; definition: string; expectedDefinition: string }): Promise<PlainGrade>;
  /** Word recall that is not an exact match: a misspelling or another word. */
  vocabularyMismatch?(p: {
    studentWord: string;
    expectedWord: string;
    definition: string;
  }): Promise<{ verdict: "misspelled" | "incorrect"; reason: string }>;
  shortAnswer?(p: { question: string; answer: string; expectedAnswer?: string }): Promise<PlainGrade>;
  customAI?(p: {
    question: string;
    answer: string;
    inputMode: "text" | "audio" | "image" | "drawing";
    criteria: string;
    imageData?: string;
    /** The question's answer, for graders that compare rather than judge. */
    expected?: string;
  }): Promise<{ correct: boolean; score: number; feedback: string }>;
  sketch?(p: { expected: string; imageBase64: string }): Promise<{ answer: boolean; reason: string; accuracy: number }>;
  transcribe?(
    recording: { audioPath: string; audioUrl?: string },
    prompt?: string,
  ): Promise<{ transcript: string; moderation?: unknown }>;
  compareSpoken?(expected: string, transcript: string): Promise<PlainGrade>;
  /**
   * Checks an upload belongs to the student and returns its key. The server
   * passes one; without it any key is accepted (the browser grades only for
   * its own display).
   */
  authorizeUpload?(path: unknown, url?: unknown): string;
}

/** A request the rules refuse (unknown block, empty answer, someone else's file). */
export class GradingRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GradingRequestError";
  }
}

/** A step this side has no grader for (the browser cannot transcribe). */
export class CannotGradeHere extends Error {
  constructor(step: string) {
    super(`${step} is not available here`);
    this.name = "CannotGradeHere";
  }
}

export interface Graded {
  correct: boolean;
  verdict: VerdictValue;
  /** 0..100 */
  score: number;
  reason: string;
  transcript?: string;
  confidence?: number;
  moderation?: unknown;
  /** What the server binds the verdict to (gradingSignature.answerDigest). */
  digestOf?: { label: "text" | "choice"; value: string };
  audioPath?: string;
  imagePath?: string;
  selected?: boolean;
  /** Custom AI blocks show `feedback` rather than `reason`. */
  feedbackField?: boolean;
  needsReview: boolean;
}

/** The verdict as exercise components read it. */
export interface GradedAnswer {
  answer: boolean;
  correct: boolean;
  verdict: VerdictValue;
  /** 0..100 */
  score: number;
  reason: string;
  feedback?: string;
  transcript?: string;
  confidence?: number;
  needsReview: boolean;
  moderation?: unknown;
  /**
   * Set on a browser grade that came from the on-device model or keyword
   * heuristic rather than an exact check: a guess at the server's verdict.
   */
  estimate?: boolean;
}

export interface GradingOutcome {
  graded: Graded;
  block: GradedBlockInfo;
  /** Graded blocks that count toward the unit. */
  unitBlocks: GradedBlockInfo[];
  mode?: string;
}

const MAX_TEXT = 5000;
const MAX_REASON = 1000;
const MAX_IMAGE_BASE64 = 8 * 1024 * 1024;
const BLOCK_REF = /^[A-Za-z0-9_-]{1,200}$/;

const clip = (value: unknown, max: number): string => String(value ?? "").slice(0, max);

export function clampScore(score: unknown): number {
  const n = Number(score);
  if (!Number.isFinite(n)) return 0;
  const pct = n > 0 && n <= 1 ? n * 100 : n;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/** Same rule as needsReview() in studentResponses, applied to the verdict. */
function reviewFlag(g: Omit<Graded, "needsReview">, inputMethod: string): boolean {
  if (g.verdict === "error" || g.verdict === "misspelled") return true;
  if (inputMethod === "audio" && !String(g.transcript ?? "").trim()) return true;
  if (typeof g.confidence === "number" && g.confidence < 0.6) return true;
  if (g.correct && g.score < 50) return true;
  if (!g.correct && g.score >= 50) return true;
  return false;
}

/** Word recall normalization (the same as grading.ts normalizeVocab). */
export function normalizeWord(value: string): string {
  return (value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/^[\s"'“”‘’「」『』]+|[\s.,!?;:。、！？"'“”‘’「」『』]+$/gu, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:a|an|the)\s+/, "");
}

/** A verdict before its review flag is worked out. */
type Draft = Omit<Graded, "needsReview">;

function plain(r: PlainGrade, extra: Omit<Draft, "correct" | "verdict" | "score" | "reason"> = {}): Draft {
  return {
    correct: r.answer === true,
    verdict: r.answer === true ? "correct" : "incorrect",
    score: clampScore(r.score),
    reason: clip(r.reason, MAX_REASON),
    ...extra,
  };
}

function need<T>(grader: T | undefined, step: string): T {
  if (!grader) throw new CannotGradeHere(step);
  return grader;
}

function requireText(req: GradingRequest): string {
  const text = req.answer.text;
  if (typeof text !== "string" || !text.trim()) {
    throw new GradingRequestError("The answer is empty");
  }
  return text.slice(0, MAX_TEXT);
}

function requireImage(req: GradingRequest): string {
  const image = req.answer.imageBase64;
  if (typeof image !== "string" || !image || image.length > MAX_IMAGE_BASE64) {
    throw new GradingRequestError("The drawing is missing or too large");
  }
  return image;
}

function upload(graders: Graders, path: unknown, url?: unknown): string {
  if (graders.authorizeUpload) return graders.authorizeUpload(path, url);
  if (typeof path !== "string" || !path) throw new GradingRequestError("The file is missing");
  return path;
}

async function transcribe(
  graders: Graders,
  req: GradingRequest,
  prompt?: string,
): Promise<{ audioPath: string; transcript: string; moderation?: unknown }> {
  const run = need(graders.transcribe, "Transcription");
  const audioPath = upload(graders, req.answer.audioPath, req.answer.audioUrl);
  const { transcript, moderation } = await run(
    { audioPath, audioUrl: req.answer.audioUrl },
    prompt,
  );
  return { audioPath, transcript: clip(transcript, MAX_TEXT), moderation };
}

const silent = (audioPath: string, transcript: string, moderation?: unknown): Draft => ({
  correct: false,
  verdict: "incorrect",
  score: 0,
  reason: "No speech was heard in the recording.",
  transcript,
  audioPath,
  moderation,
});

function blockQuestion(block: GradedBlockInfo, questionKey: string): string {
  if (!block.questionKeys.includes(questionKey)) {
    throw new GradingRequestError("That question is not in this block");
  }
  return questionKey;
}

// ── Block rules ─────────────────────────────────────────────────────────────

async function gradeAnswerBlock(
  data: UnitGradingData,
  graders: Graders,
  block: GradedBlockInfo,
  req: GradingRequest,
): Promise<Draft> {
  // AnswerComponent keys its answers by the word's position in the block.
  const index = Number(req.questionKey);
  if (!Number.isInteger(index) || index < 0 || String(index) !== req.questionKey) {
    throw new GradingRequestError("Unknown word in this block");
  }
  const wordId = block.questionKeys[index];
  const word = wordId ? data.words[wordId] : undefined;
  if (!word) throw new GradingRequestError("The word could not be loaded");
  const phrase = word.phrase ?? "";
  const definition = word.definition ?? "";
  // Shows the word and asks for its definition, or shows the definition and
  // asks for the word. Read exactly as the learner's view reads it.
  const requestDefinition = asksForDefinition(block.node.requestDefinition);

  switch (req.answer.inputMethod) {
    case "text": {
      const text = requireText(req);
      const digestOf = { label: "text" as const, value: text };
      if (requestDefinition) {
        const r = await need(graders.definition, "Definition grading")({
          word: phrase,
          definition: text,
          expectedDefinition: definition,
        });
        return plain(r, { digestOf });
      }
      // Word recall: only the exact word earns the point.
      if (normalizeWord(text) === normalizeWord(phrase)) {
        return { correct: true, verdict: "correct", score: 100, reason: `Correct: "${phrase}".`, digestOf };
      }
      const mismatch = graders.vocabularyMismatch
        ? await graders.vocabularyMismatch({ studentWord: text, expectedWord: phrase, definition })
        : { verdict: "incorrect" as const, reason: `The word is "${phrase}".` };
      return {
        correct: false,
        verdict: mismatch.verdict === "misspelled" ? "misspelled" : "incorrect",
        score: 0,
        reason: clip(mismatch.reason, MAX_REASON),
        digestOf,
      };
    }
    case "audio": {
      const { audioPath, transcript, moderation } = await transcribe(graders, req);
      if (!transcript.trim()) return silent(audioPath, transcript, moderation);
      // A spoken definition is graded as a definition; saying the word itself
      // only answers a block that asks for the word.
      const r = requestDefinition
        ? await need(graders.definition, "Definition grading")({
            word: phrase,
            definition: transcript,
            expectedDefinition: definition,
          })
        : await need(graders.compareSpoken, "Spoken answer grading")(phrase, transcript);
      return plain(r, { transcript, audioPath, moderation });
    }
    case "drawing": {
      const r = await need(graders.sketch, "Drawing grading")({
        expected: requestDefinition ? definition : phrase,
        imageBase64: requireImage(req),
      });
      return plain(
        { answer: r.answer, reason: r.reason, score: r.accuracy },
        req.answer.imagePath ? { imagePath: upload(graders, req.answer.imagePath) } : {},
      );
    }
    default:
      throw new GradingRequestError("This block does not take that kind of answer");
  }
}

async function gradeCustomAnswerBlock(
  data: UnitGradingData,
  graders: Graders,
  block: GradedBlockInfo,
  req: GradingRequest,
): Promise<Draft> {
  const question = data.questions[blockQuestion(block, req.questionKey)];
  if (!question) throw new GradingRequestError("The question could not be loaded");
  const reversed = block.node.direction === "answer-to-question";
  const prompt = (reversed ? question.answer : question.prompt) ?? "";
  const expected = (reversed ? question.prompt : question.answer) ?? "";
  switch (req.answer.inputMethod) {
    case "text": {
      const text = requireText(req);
      const r = await need(graders.shortAnswer, "Short answer grading")({
        question: prompt,
        answer: text,
        expectedAnswer: expected,
      });
      return plain(r, { digestOf: { label: "text", value: text } });
    }
    case "audio": {
      const { audioPath, transcript, moderation } = await transcribe(graders, req);
      if (!transcript.trim()) return silent(audioPath, transcript, moderation);
      const r = await need(graders.shortAnswer, "Short answer grading")({
        question: prompt,
        answer: transcript,
        expectedAnswer: expected,
      });
      return plain(r, { transcript, audioPath, moderation });
    }
    case "drawing": {
      const r = await need(graders.sketch, "Drawing grading")({
        expected,
        imageBase64: requireImage(req),
      });
      return plain({ answer: r.answer, reason: r.reason, score: r.accuracy });
    }
    default:
      throw new GradingRequestError("This block does not take that kind of answer");
  }
}

async function gradeCustomAIBlock(
  data: UnitGradingData,
  graders: Graders,
  block: GradedBlockInfo,
  req: GradingRequest,
): Promise<Draft> {
  const question = data.questions[blockQuestion(block, req.questionKey)];
  if (!question) throw new GradingRequestError("The question could not be loaded");
  const prompt = question.prompt || question.question || "";
  const criteria = typeof block.node.criteria === "string" ? block.node.criteria : "";
  const grade = need(graders.customAI, "Custom AI grading");
  const fromAI = (
    r: { correct: boolean; score: number; feedback: string },
    extra: Omit<Draft, "correct" | "verdict" | "score" | "reason">,
  ): Draft => ({
    correct: r.correct === true,
    verdict: r.correct === true ? "correct" : "incorrect",
    score: clampScore(r.score),
    reason: clip(r.feedback, MAX_REASON),
    feedbackField: true,
    ...extra,
  });
  const expected = question.answer ?? undefined;
  switch (req.answer.inputMethod) {
    case "text": {
      const text = requireText(req);
      const r = await grade({ question: prompt, answer: text, inputMode: "text", criteria, expected });
      return fromAI(r, { digestOf: { label: "text", value: text } });
    }
    case "audio": {
      const { audioPath, transcript, moderation } = await transcribe(graders, req);
      const r = await grade({
        question: prompt,
        answer: transcript || " ",
        inputMode: "audio",
        criteria,
        expected,
      });
      return fromAI(r, { transcript, audioPath, moderation });
    }
    case "drawing":
    case "image": {
      const r = await grade({
        question: prompt,
        answer: question.answer || "See drawing",
        inputMode: req.answer.inputMethod,
        criteria,
        imageData: requireImage(req),
      });
      return fromAI(
        r,
        req.answer.imagePath ? { imagePath: upload(graders, req.answer.imagePath) } : {},
      );
    }
    default:
      throw new GradingRequestError("This block does not take that kind of answer");
  }
}

function gradeQuizBlock(block: GradedBlockInfo, req: GradingRequest): Draft {
  const key = blockQuestion(block, req.questionKey);
  const options = Array.isArray(block.node.data) ? block.node.data : [];
  const option = options[Number(key)] as Record<string, unknown> | undefined;
  if (!option) throw new GradingRequestError("Unknown quiz option");
  const correct = option.correct === true;
  return {
    correct,
    verdict: correct ? "correct" : "incorrect",
    score: correct ? 100 : 0,
    reason: "",
    selected: req.answer.selected !== false,
    digestOf: { label: "choice", value: String(option.answer ?? key) },
  };
}

function gradeMeaningAssociationBlock(
  block: GradedBlockInfo,
  req: GradingRequest,
): { graded: Draft; mode: string } {
  const mode = req.mode;
  if (typeof mode !== "string" || !block.modes?.includes(mode)) {
    throw new GradingRequestError("Unknown exercise mode");
  }
  const target = block.questionKeys.find(
    (wordId) => meaningAssociationQuestionKey(mode, wordId) === req.questionKey,
  );
  if (!target) throw new GradingRequestError("Unknown word in this block");
  const choice = req.answer.choice;
  if (typeof choice !== "string" || !block.questionKeys.includes(choice)) {
    throw new GradingRequestError("Unknown word in this block");
  }
  const correct = choice === target;
  return {
    mode,
    graded: {
      correct,
      verdict: correct ? "correct" : "incorrect",
      score: correct ? 100 : 0,
      reason: "",
      digestOf: { label: "choice", value: choice },
    },
  };
}

async function gradeCallResponseBlock(
  graders: Graders,
  block: GradedBlockInfo,
  req: GradingRequest,
): Promise<Draft> {
  const cueId = blockQuestion(block, req.questionKey);
  const script = callResponseScript(block.node);
  const cue = script?.cues.find(
    (candidate): candidate is CallResponseResponseCue =>
      candidate.kind === "response" && candidate.id === cueId,
  );
  if (!cue) throw new GradingRequestError("Unknown response in this block");
  if (req.answer.inputMethod !== "audio") {
    throw new GradingRequestError("This block takes a recording");
  }
  // The transcription hint the player always used: the expected answers.
  const expectedTerms = [cue.expected, ...cue.accept]
    .filter((term) => term.trim().length >= 3)
    .join(", ");
  const { audioPath, transcript, moderation } = await transcribe(
    graders,
    req,
    expectedTerms || undefined,
  );
  const score = scoreSpokenAnswer(transcript, cue.expected, cue.accept);
  return {
    correct: score.correct,
    verdict: score.correct ? "correct" : "incorrect",
    score: clampScore(score.score),
    reason: "",
    transcript,
    audioPath,
    moderation,
  };
}

// ── Entry points ────────────────────────────────────────────────────────────

export function validateGradingRequest(req: unknown): GradingRequest {
  const r = req as GradingRequest;
  if (!r || typeof r !== "object") throw new GradingRequestError("Invalid request");
  if (typeof r.unitId !== "string" || !r.unitId || r.unitId.length > 200) {
    throw new GradingRequestError("Invalid unit");
  }
  if (typeof r.blockRef !== "string" || !BLOCK_REF.test(r.blockRef)) {
    throw new GradingRequestError("Invalid block");
  }
  if (!isValidQuestionKey(r.questionKey)) {
    throw new GradingRequestError("Invalid question");
  }
  const methods: AnswerInputMethod[] = ["text", "audio", "image", "drawing", "choice"];
  if (!r.answer || !methods.includes(r.answer.inputMethod)) {
    throw new GradingRequestError("Invalid answer");
  }
  return r;
}

/** Grades one answer by the unit's own content. */
export async function gradeByRules(
  data: UnitGradingData,
  rawRequest: unknown,
  graders: Graders,
): Promise<GradingOutcome> {
  const req = validateGradingRequest(rawRequest);
  let block: GradedBlockInfo | undefined;
  let unitBlocks: GradedBlockInfo[] = [];
  for (const content of data.contents) {
    const found = findGradedBlock(content, req.blockRef);
    unitBlocks = found.unitBlocks;
    block = found.block;
    if (block) break;
  }
  if (!block) throw new GradingRequestError("That block is not in the published unit");

  let partial: Draft;
  let mode: string | undefined;
  switch (block.type) {
    case "answer":
      partial = await gradeAnswerBlock(data, graders, block, req);
      break;
    case "custom-answer":
      partial = await gradeCustomAnswerBlock(data, graders, block, req);
      break;
    case "custom-ai":
      partial = await gradeCustomAIBlock(data, graders, block, req);
      break;
    case "quiz":
      partial = gradeQuizBlock(block, req);
      break;
    case "meaning-association": {
      const ma = gradeMeaningAssociationBlock(block, req);
      partial = ma.graded;
      mode = ma.mode;
      break;
    }
    case "call-response":
      partial = await gradeCallResponseBlock(graders, block, req);
      break;
    default:
      throw new GradingRequestError("Unsupported block");
  }
  const graded: Graded = { ...partial, needsReview: reviewFlag(partial, req.answer.inputMethod) };
  return { graded, block, unitBlocks, ...(mode ? { mode } : {}) };
}

/** The verdict in the shape exercise components read. */
export function toGradedAnswer(graded: Graded): GradedAnswer {
  return {
    answer: graded.correct,
    correct: graded.correct,
    verdict: graded.verdict,
    score: graded.score,
    reason: graded.reason,
    needsReview: graded.needsReview,
    ...(graded.feedbackField ? { feedback: graded.reason } : {}),
    ...(graded.transcript !== undefined ? { transcript: graded.transcript } : {}),
    ...(graded.confidence !== undefined ? { confidence: graded.confidence } : {}),
    ...(graded.moderation ? { moderation: graded.moderation } : {}),
  };
}
