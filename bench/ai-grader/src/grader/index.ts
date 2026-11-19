/**
 * DecisionGrader: isomorphic (browser + Lambda) replacement for the LLM
 * grading calls in app/actions/grading.ts, the verify* Lambda queries, and
 * /api/grade-ai text grading.
 *
 *   word recall        -> spelling gate (spelling.ts), deterministic
 *   definition / short -> features (features.ts) + LightGBM (gbdt.ts)
 *   custom criteria    -> same model, with the question-bank answer as reference
 *                         and the criteria text as an extra similarity target
 *
 * Every result carries a confidence. Low confidence sets needsReview so the
 * instructor sees it. Wrong answers set explanationNeeded so the caller can
 * make one LLM call for a richer explanation (optional, online only).
 */
import type { Embedder } from "./embedder";
import { templateFeedback } from "./explain";
import { extractFeatures, FEATURE_NAMES } from "./features";
import { GBDTModel, type LightGBMDump } from "./gbdt";
import { DEFAULT_SPELLING_PARAMS, gradeWord, type Lexicon, type SpellingParams } from "./spelling";
import { cosine } from "./strings";
import { isNoAttempt, looksLikeInjection, normalizeAnswer } from "./text";
import type { GradeRequest, GradeResult, ReasonCode, Verdict } from "./types";

export * from "./types";
export { buildExplanationPrompt, templateFeedback } from "./explain";
export { CachedEmbedder, createTransformersEmbedder, type Embedder } from "./embedder";
export { DEFAULT_SPELLING_PARAMS, type Lexicon, type SpellingParams } from "./spelling";

export interface SemanticModelBundle extends LightGBMDump {
  /** Written by train_gbdt.py: flag for review when max class probability is below this. */
  review_threshold?: number;
  model_version?: string;
}

export interface DecisionGraderOptions {
  embedder: Embedder;
  semanticModel: SemanticModelBundle;
  lexicon: Lexicon | null;
  spelling?: SpellingParams;
  semanticReviewThreshold?: number;
  wordReviewThreshold?: number;
}

const CLASSES = ["correct", "partial", "incorrect"] as const;

export class DecisionGrader {
  private model: GBDTModel;
  private spelling: SpellingParams;
  private semanticTau: number;
  private wordTau: number;
  readonly modelVersion: string;

  constructor(private opts: DecisionGraderOptions) {
    this.model = new GBDTModel(opts.semanticModel);
    const names = this.model.featureNames.join(",");
    if (names !== FEATURE_NAMES.join(",")) {
      throw new Error("Semantic model feature names do not match FEATURE_NAMES; retrain or update features.ts");
    }
    this.spelling = opts.spelling ?? DEFAULT_SPELLING_PARAMS;
    this.semanticTau = opts.semanticReviewThreshold ?? opts.semanticModel.review_threshold ?? 0.6;
    this.wordTau = opts.wordReviewThreshold ?? 0.75;
    this.modelVersion = `${opts.semanticModel.model_version ?? "gbdt"}+${opts.embedder.id}`;
  }

  async grade(req: GradeRequest): Promise<GradeResult> {
    return req.type === "word" ? this.gradeWordRecall(req) : this.gradeSemantic(req);
  }

  private async gradeWordRecall(req: GradeRequest): Promise<GradeResult> {
    if (!req.target) throw new Error("word grading needs req.target");
    const d = gradeWord(req.studentAnswer, req.target, req.unitWords ?? [], req.lang, this.opts.lexicon, this.spelling);
    const reasons = [...d.reasons];
    // Enrich feedback only (never the verdict): is a wrong answer a near-synonym?
    if (d.verdict === "incorrect" && reasons.includes("unrelated") && req.lang === "en") {
      const [va, vw, vd] = await this.opts.embedder.embed([
        normalizeAnswer(req.studentAnswer, "en"),
        req.target.phrase,
        req.target.definition,
      ]);
      if (Math.max(cosine(va, vw), cosine(va, vd)) >= 0.5) reasons.splice(0, 1, "semantic_neighbor");
    }
    const needsReview = d.confidence < this.wordTau;
    return {
      verdict: d.verdict,
      answer: d.verdict === "correct",
      score: d.verdict === "correct" ? 100 : 0,
      confidence: d.confidence,
      needsReview,
      reviewReason: needsReview ? `Low-confidence spelling decision (${reasons.join(", ")}, distance ${d.distance})` : undefined,
      reasons,
      reason: templateFeedback(req, d.verdict, reasons, { suggestion: d.suggestion, confusedWith: d.confusedWith }),
      spelling: d.verdict === "misspelled" ? { suggestion: d.suggestion, distance: d.distance } : undefined,
      confusedWith: d.confusedWith,
      gradedBy: "decision",
      modelVersion: this.modelVersion,
      explanationNeeded: d.verdict !== "correct",
    };
  }

  private async gradeSemantic(req: GradeRequest): Promise<GradeResult> {
    const type = req.type as Exclude<GradeRequest["type"], "word">;
    if (looksLikeInjection(req.studentAnswer) || isNoAttempt(normalizeAnswer(req.studentAnswer, req.lang))) {
      const injection = looksLikeInjection(req.studentAnswer);
      const reasons: ReasonCode[] = [injection ? "prompt_injection" : "no_attempt"];
      return {
        verdict: "incorrect",
        answer: false,
        score: 0,
        confidence: 0.99,
        // Injection attempts are surfaced to the instructor regardless of confidence.
        needsReview: injection,
        reviewReason: injection ? "Answer contains instructions aimed at the grader" : undefined,
        reasons,
        reason: templateFeedback(req, "incorrect", reasons),
        gradedBy: "decision",
        modelVersion: this.modelVersion,
        explanationNeeded: !injection,
      };
    }
    const x = await extractFeatures(
      { type, lang: req.lang, student: req.studentAnswer, reference: req.expected, prompt: req.prompt, criteria: req.criteria },
      this.opts.embedder,
    );
    const p = this.model.predictProba(x);
    const best = p.indexOf(Math.max(...p));
    const verdict = CLASSES[best] as Verdict;
    const confidence = p[best];
    const needsReview = confidence < this.semanticTau;
    return {
      verdict,
      answer: verdict === "correct",
      score: Math.round(100 * p[0] + 50 * p[1]),
      confidence,
      needsReview,
      reviewReason: needsReview ? `Low model confidence (${(confidence * 100).toFixed(0)}%)` : undefined,
      reasons: ["model"],
      reason: templateFeedback(req, verdict, ["model"]),
      probabilities: { correct: p[0], partial: p[1], incorrect: p[2] },
      gradedBy: "decision",
      modelVersion: this.modelVersion,
      explanationNeeded: verdict !== "correct",
    };
  }
}
