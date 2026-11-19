/**
 * Word-recall decision gate ("definition shown, student types the word").
 *
 * Policy (see data/LABEL_POLICY.md):
 *   correct     normalized exact match to the word or an instructor-accepted alternate/reading
 *   misspelled  not exact, but clearly the target word written wrong. 0 points, student is told
 *   incorrect   anything else: synonyms, related terms, other forms of the word, other unit words,
 *               wrong script (romaji when Japanese script is required), no attempt
 *
 * It is an ordered decision list. Each rule is cheap, explainable, and runs offline.
 */
import { phoneticKey } from "./phonetic";
import { jaroWinkler, osaDistance } from "./strings";
import { compact, isLatinOnly, isNoAttempt, normalizeAnswer, toHiragana, type Lang } from "./text";
import type { ReasonCode, VocabEntry, Verdict } from "./types";

export interface Lexicon {
  has(word: string): boolean;
}

export interface SpellingParams {
  /** Max OSA distance: len <= shortLen -> 1, len <= longLen -> 2, else 3. Single characters -> 0. */
  shortLen: number;
  longLen: number;
  /** Also count as a misspelling when JW >= this and distance <= maxDist + 1. Set > 1 to disable. */
  jwThreshold: number;
  /** Max distance between English phonetic keys to count as a misspelling. -1 disables. */
  phoneticMaxDist: number;
  /** Single-token English answers that are real dictionary words are treated as different words. */
  useRealWordCheck: boolean;
  /** Accept romaji for Japanese targets. Course policy, default false. */
  acceptRomaji: boolean;
}

/** Defaults chosen a priori; the benchmark re-fits shortLen/longLen/jwThreshold/phoneticMaxDist per fold. */
export const DEFAULT_SPELLING_PARAMS: SpellingParams = {
  shortLen: 5,
  longLen: 10,
  jwThreshold: 0.92,
  phoneticMaxDist: 1,
  useRealWordCheck: true,
  acceptRomaji: false,
};

export interface SpellingDecision {
  verdict: Exclude<Verdict, "partial">;
  reasons: ReasonCode[];
  confidence: number;
  distance: number;
  jw: number;
  suggestion: string;
  confusedWith?: string;
  /** Signals used by the confidence model and the benchmark. */
  signals: Record<string, number>;
}

export function maxDistance(len: number, p: SpellingParams): number {
  if (len <= 1) return 0;
  if (len <= p.shortLen) return 1;
  if (len <= p.longLen) return 2;
  return 3;
}

const forms = (e: VocabEntry, lang: Lang): string[] =>
  [e.phrase, ...(e.alternates ?? []), ...(e.reading ? [e.reading] : [])].map((f) => normalizeAnswer(f, lang));

export function gradeWord(
  rawAnswer: string,
  target: VocabEntry,
  unitWords: VocabEntry[],
  lang: Lang,
  lexicon: Lexicon | null,
  p: SpellingParams = DEFAULT_SPELLING_PARAMS,
): SpellingDecision {
  const n0 = normalizeAnswer(rawAnswer, lang);
  const n = lang === "ja" ? toHiragana(n0) : n0;
  const accepted = forms(target, lang).map((f) => (lang === "ja" ? toHiragana(f) : f));
  const suggestion = target.phrase;

  // Distance to the closest accepted form, in code points.
  let distance = Infinity;
  let closest = accepted[0];
  for (const a of accepted) {
    const d = osaDistance(n, a);
    if (d < distance) {
      distance = d;
      closest = a;
    }
  }
  const jw = jaroWinkler(n, closest);
  const targetLen = Array.from(closest).length;
  const maxD = maxDistance(targetLen, p);
  const signals: Record<string, number> = { distance, jw, targetLen, maxD };
  const base = { distance, jw, suggestion, signals };

  if (isNoAttempt(n)) return { ...base, verdict: "incorrect", reasons: ["no_attempt"], confidence: 0.99 };

  if (accepted.includes(n)) {
    const exact = n === accepted[0];
    return { ...base, verdict: "correct", reasons: [exact ? "exact" : "accepted_alternate"], confidence: 0.99 };
  }

  if (lang === "ja" && !p.acceptRomaji && isLatinOnly(n)) {
    return { ...base, verdict: "incorrect", reasons: ["wrong_script"], confidence: 0.97 };
  }

  for (const w of unitWords) {
    if (w.id === target.id) continue;
    const wf = forms(w, lang).map((f) => (lang === "ja" ? toHiragana(f) : f));
    if (wf.includes(n)) {
      return { ...base, verdict: "incorrect", reasons: ["confusable_vocab"], confidence: 0.97, confusedWith: w.phrase };
    }
  }

  if (accepted.some((a) => compact(a) === compact(n))) {
    return { ...base, verdict: "misspelled", reasons: ["spacing"], confidence: 0.95 };
  }

  const singleToken = lang === "en" && !/\s/.test(n);
  const isRealWord = singleToken && lexicon !== null && lexicon.has(n);
  signals.realWord = isRealWord ? 1 : 0;
  if (p.useRealWordCheck && isRealWord) {
    // A real, different English word: "similar" for "simile", "erode" for "erosion".
    // Distance 1 real words ("them" for "theme") are the classic real-word typo, so lower confidence.
    return { ...base, verdict: "incorrect", reasons: ["real_word"], confidence: distance <= 1 ? 0.6 : 0.85 };
  }

  if (distance <= maxD) {
    const borderline = distance === maxD && maxD >= 2;
    return { ...base, verdict: "misspelled", reasons: ["edit_distance"], confidence: borderline ? 0.75 : 0.92 };
  }
  if (jw >= p.jwThreshold && distance <= maxD + 1) {
    return { ...base, verdict: "misspelled", reasons: ["edit_distance"], confidence: 0.7 };
  }

  if (lang === "en" && p.phoneticMaxDist >= 0) {
    const kn = phoneticKey(n);
    const ka = phoneticKey(closest);
    const pd = osaDistance(kn, ka);
    signals.phoneticDistance = pd;
    if (kn.length >= 3 && pd <= p.phoneticMaxDist) {
      return { ...base, verdict: "misspelled", reasons: ["phonetic"], confidence: pd === 0 ? 0.85 : 0.7 };
    }
  }

  // Near the misspelling boundary but outside it: a human should look.
  const nearBoundary = distance === maxD + 1;
  return { ...base, verdict: "incorrect", reasons: ["unrelated"], confidence: nearBoundary ? 0.65 : 0.93 };
}
