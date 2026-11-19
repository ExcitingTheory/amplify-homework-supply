/**
 * Semantic feature extractor for definition, short-answer, and
 * criteria-graded answers. The feature vector feeds a gradient-boosted
 * decision tree (LightGBM, exported to JSON, evaluated in gbdt.ts).
 *
 * Design follows the reference-based ASAG literature: sentence-embedding
 * similarity plus lexical overlap, with "question demoting" (words that
 * appear in the question earn no credit), and cheap grading-specific cues
 * (negation, numbers, copying the question, injection, no attempt).
 */
import type { Embedder } from "./embedder";
import { charNgrams, cosine, jaccard, jaroWinkler, levenshteinSimilarity } from "./strings";
import {
  clauses,
  contentTokens,
  isNoAttempt,
  looksLikeInjection,
  negationCount,
  normalizeAnswer,
  numbersIn,
  type Lang,
} from "./text";
import type { ExerciseType } from "./types";

export const FEATURE_NAMES = [
  "cos_sr",
  "cos_sq",
  "cos_sr_minus_sq",
  "cos_sc",
  "clause_cov_mean",
  "clause_cov_min",
  "clause_best",
  "tok_jaccard_demoted",
  "ref_recall",
  "stu_precision",
  "char3_jaccard",
  "lev_sim",
  "jaro_winkler",
  "len_tokens",
  "len_ratio",
  "neg_student",
  "neg_reference",
  "neg_mismatch",
  "num_recall",
  "num_extra",
  "copy_question",
  "injection",
  "no_attempt",
  "type_definition",
  "type_short_answer",
  "type_custom_criteria",
  "lang_ja",
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export interface FeatureInput {
  type: Exclude<ExerciseType, "word">;
  lang: Lang;
  student: string;
  reference: string;
  prompt: string;
  criteria?: string;
}

/** Fuzzy token membership: tolerate typos in individual words (JW >= 0.9 on 4+ letter words). */
function fuzzyHit(tok: string, pool: string[]): boolean {
  if (pool.includes(tok)) return true;
  if (tok.length < 4) return false;
  return pool.some((p) => p.length >= 4 && jaroWinkler(tok, p) >= 0.9);
}

export async function extractFeatures(input: FeatureInput, embedder: Embedder): Promise<number[]> {
  const { lang } = input;
  const s = input.student ?? "";
  const r = input.reference ?? "";
  const q = input.prompt ?? "";
  const c = input.criteria ?? "";

  const sClauses = clauses(s, lang);
  const rClauses = clauses(r, lang);
  const texts = [s || " ", r, q || " ", c || " ", ...sClauses, ...rClauses];
  const vecs = await embedder.embed(texts);
  const [vs, vr, vq, vc] = vecs;
  const vsc = vecs.slice(4, 4 + sClauses.length);
  const vrc = vecs.slice(4 + sClauses.length);

  const cosSR = cosine(vs, vr);
  const cosSQ = cosine(vs, vq);
  const cosSC = c ? cosine(vs, vc) : 0;

  // How well each reference idea is covered by some student clause (or the whole answer).
  const coverage = vrc.map((rv) => Math.max(cosine(vs, rv), ...vsc.map((sv) => cosine(sv, rv))));
  const clauseCovMean = coverage.reduce((a, b) => a + b, 0) / coverage.length;
  const clauseCovMin = Math.min(...coverage);
  const clauseBest = Math.max(...coverage);

  const qTok = new Set(contentTokens(q, lang));
  const sTok = contentTokens(s, lang);
  const rTok = contentTokens(r, lang);
  const sDem = sTok.filter((t) => !qTok.has(t));
  const rDem = rTok.filter((t) => !qTok.has(t));
  const tokJac = sDem.length || rDem.length ? jaccard(sDem, rDem) : 0;
  const refRecall = rDem.length ? rDem.filter((t) => fuzzyHit(t, sTok)).length / rDem.length : 0;
  const pool = [...rTok, ...qTok];
  const stuPrecision = sTok.length ? sTok.filter((t) => fuzzyHit(t, pool)).length / sTok.length : 0;

  const sn = normalizeAnswer(s, lang);
  const rn = normalizeAnswer(r, lang);
  const char3 = jaccard(charNgrams(sn), charNgrams(rn));
  const levSim = levenshteinSimilarity(sn, rn);
  const jw = jaroWinkler(sn, rn);

  const lenS = sTok.length;
  const lenRatio = rTok.length ? lenS / rTok.length : 0;

  const negS = negationCount(s, lang);
  const negR = negationCount(r, lang);
  const numsR = numbersIn(r);
  const numsS = numbersIn(s);
  const numRecall = numsR.length ? numsR.filter((n) => numsS.includes(n)).length / numsR.length : 1;
  const numExtra = numsS.filter((n) => !numsR.includes(n)).length > 0 ? 1 : 0;

  const qAll = contentTokens(q, lang);
  const copyQ = sTok.length ? jaccard(sTok, qAll) : 0;

  const f: Record<FeatureName, number> = {
    cos_sr: cosSR,
    cos_sq: cosSQ,
    cos_sr_minus_sq: cosSR - cosSQ,
    cos_sc: cosSC,
    clause_cov_mean: clauseCovMean,
    clause_cov_min: clauseCovMin,
    clause_best: clauseBest,
    tok_jaccard_demoted: tokJac,
    ref_recall: refRecall,
    stu_precision: stuPrecision,
    char3_jaccard: char3,
    lev_sim: levSim,
    jaro_winkler: jw,
    len_tokens: lenS,
    len_ratio: lenRatio,
    neg_student: negS,
    neg_reference: negR,
    neg_mismatch: (negS > 0) !== (negR > 0) ? 1 : 0,
    num_recall: numRecall,
    num_extra: numExtra,
    copy_question: copyQ,
    injection: looksLikeInjection(s) ? 1 : 0,
    no_attempt: isNoAttempt(normalizeAnswer(s, lang)) ? 1 : 0,
    type_definition: input.type === "definition" ? 1 : 0,
    type_short_answer: input.type === "short_answer" ? 1 : 0,
    type_custom_criteria: input.type === "custom_criteria" ? 1 : 0,
    lang_ja: lang === "ja" ? 1 : 0,
  };
  return FEATURE_NAMES.map((k) => f[k]);
}
