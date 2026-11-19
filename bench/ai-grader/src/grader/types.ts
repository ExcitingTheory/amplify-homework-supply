import type { Lang } from "./text";

export type ExerciseType = "word" | "definition" | "short_answer" | "custom_criteria";

/** Ground-truth and predicted label space. "misspelled" only exists for word recall. */
export type Verdict = "correct" | "partial" | "misspelled" | "incorrect";

export interface VocabEntry {
  id: string;
  phrase: string;
  definition: string;
  alternates?: string[];
  reading?: string;
  romaji?: string;
}

export interface GradeRequest {
  type: ExerciseType;
  lang: Lang;
  studentAnswer: string;
  /** word: the vocabulary word; definition: the dictionary definition; others: question-bank answer. */
  expected: string;
  /** word: the definition shown; definition: the word shown; others: the question. */
  prompt: string;
  /** CustomAINode instructor criteria. */
  criteria?: string;
  /** word mode: the target entry and the rest of the unit, for confusable-vocab checks. */
  target?: VocabEntry;
  unitWords?: VocabEntry[];
}

export type ReasonCode =
  | "exact"
  | "accepted_alternate"
  | "no_attempt"
  | "wrong_script"
  | "confusable_vocab"
  | "spacing"
  | "edit_distance"
  | "phonetic"
  | "real_word"
  | "semantic_neighbor"
  | "unrelated"
  | "prompt_injection"
  | "model";

export interface GradeResult {
  verdict: Verdict;
  /** UI contract used by AnswerComponent: true only when points are awarded. */
  answer: boolean;
  score: number;
  /** 0..1, max class probability (semantic) or rule confidence (word). */
  confidence: number;
  needsReview: boolean;
  reviewReason?: string;
  reasons: ReasonCode[];
  /** Template feedback that works offline. The LLM explanation, when online, replaces it. */
  reason: string;
  spelling?: { suggestion: string; distance: number };
  confusedWith?: string;
  probabilities?: Record<"correct" | "partial" | "incorrect", number>;
  gradedBy: "decision";
  modelVersion: string;
  /** Present when the caller should request an LLM explanation (verdict is not correct). */
  explanationNeeded: boolean;
}
