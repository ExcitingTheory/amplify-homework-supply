/**
 * Question-time reference set.
 *
 * When an instructor saves a question, one LLM call expands the single
 * reference answer into a small answer key: correct paraphrases, partially
 * correct answers, common wrong answers (misconceptions, negations, swapped
 * roles, wrong numbers) and the key concepts with synonyms. The set is stored
 * with the question, so grading a student answer needs no LLM call: the
 * decision model measures how close the answer is to the right set versus the
 * wrong set.
 *
 * The LLM never sees student answers. This is authoring-time information only.
 */
import type { Embedder } from "./embedder";
import type { NliScorer } from "./nli";
import { cosine, jaroWinkler } from "./strings";
import { contentTokens, isCJK, type Lang } from "./text";

export interface ReferenceConcept {
  concept: string;
  synonyms: string[];
}

export interface ReferenceSet {
  version: 1;
  /** Correct answers in other words (full credit). */
  paraphrases: string[];
  /** Partially correct answers (half credit under the label policy). */
  partials: string[];
  /** Plausible wrong answers: misconceptions, negations, swapped roles, wrong numbers. */
  wrongs: string[];
  /** Ideas a full-credit answer must contain, with accepted wordings. */
  concepts: ReferenceConcept[];
  model?: string;
}

/** What scripts/augment-references.ts writes: one reference set per question (groupId). */
export interface ReferenceFile {
  model: string;
  generated: string;
  questions: Record<string, { set: ReferenceSet; usage?: { inputTokens: number; outputTokens: number }; latencyMs?: number }>;
}

export const REFERENCE_FEATURE_NAMES = [
  "ref_cos_correct_max",
  "ref_cos_partial_max",
  "ref_cos_wrong_max",
  "ref_margin_correct_wrong",
  "ref_knn_score",
  "ref_concept_recall",
] as const;

export const REFERENCE_NLI_FEATURE_NAMES = ["ref_nli_correct_max", "ref_nli_partial_max", "ref_nli_wrong_max", "ref_nli_contra_correct_max"] as const;

/** Fuzzy token membership, same rule as features.ts. */
function fuzzyHit(tok: string, pool: string[]): boolean {
  if (pool.includes(tok)) return true;
  if (tok.length < 4) return false;
  return pool.some((p) => p.length >= 4 && jaroWinkler(tok, p) >= 0.9);
}

/** A concept counts as covered when every content token of one accepted wording appears in the answer. */
export function conceptRecall(student: string, concepts: ReferenceConcept[], lang: Lang): number {
  if (!concepts.length) return 0;
  const sTok = contentTokens(student, lang);
  const joined = student.normalize("NFKC").toLowerCase();
  let hit = 0;
  for (const c of concepts) {
    const forms = [c.concept, ...c.synonyms].filter(Boolean);
    const covered = forms.some((f) => {
      if (isCJK(lang)) return joined.includes(f.normalize("NFKC").toLowerCase());
      const ft = contentTokens(f, lang);
      return ft.length > 0 && ft.every((t) => fuzzyHit(t, sTok));
    });
    if (covered) hit++;
  }
  return hit / concepts.length;
}

/** Soft nearest-neighbour credit: cosine-weighted mean of 1 / 0.5 / 0 over the labeled set. */
export function softKnn(sims: Array<{ sim: number; credit: number }>, temperature = 0.05): number {
  if (!sims.length) return 0;
  const max = Math.max(...sims.map((s) => s.sim));
  const w = sims.map((s) => Math.exp((s.sim - max) / temperature));
  const z = w.reduce((a, b) => a + b, 0);
  return sims.reduce((a, s, i) => a + (w[i] / z) * s.credit, 0);
}

export interface ReferenceFeatureInput {
  student: string;
  reference: string;
  lang: Lang;
  set: ReferenceSet;
  /** Leave-one-out for synthetic training rows built from this set: skip this exact text. */
  exclude?: string;
  /** Wraps texts for NLI the same way the extended extractor does (question context). */
  frame?: (text: string) => string;
}

export async function referenceFeatures(input: ReferenceFeatureInput, embedder: Embedder, nli?: NliScorer): Promise<number[]> {
  const keep = (t: string) => t && t.trim() && t !== input.exclude;
  const correct = [input.reference, ...input.set.paraphrases].filter(keep);
  const partial = input.set.partials.filter(keep);
  const wrong = input.set.wrongs.filter(keep);
  const s = input.student || " ";
  const vecs = await embedder.embed([s, ...correct, ...partial, ...wrong]);
  const vs = vecs[0];
  const sims = (from: number, n: number) => vecs.slice(from, from + n).map((v) => cosine(vs, v));
  const cC = sims(1, correct.length);
  const cP = sims(1 + correct.length, partial.length);
  const cW = sims(1 + correct.length + partial.length, wrong.length);
  const mx = (xs: number[]) => (xs.length ? Math.max(...xs) : 0);
  const knn = softKnn([...cC.map((sim) => ({ sim, credit: 1 })), ...cP.map((sim) => ({ sim, credit: 0.5 })), ...cW.map((sim) => ({ sim, credit: 0 }))]);
  const out = [mx(cC), mx(cP), mx(cW), mx(cC) - mx(cW), knn, conceptRecall(input.student, input.set.concepts, input.lang)];
  if (!nli) return out;
  const frame = input.frame ?? ((t: string) => t);
  const pairs: Array<[string, string]> = [...correct, ...partial, ...wrong].map((h) => [frame(s), frame(h)]);
  const scores = await nli.score(pairs);
  const ent = scores.map((x) => x.entailment);
  const con = scores.map((x) => x.contradiction);
  const nC = correct.length;
  const nP = partial.length;
  return [...out, mx(ent.slice(0, nC)), mx(ent.slice(nC, nC + nP)), mx(ent.slice(nC + nP)), mx(con.slice(0, nC))];
}

/** Validates and trims an LLM response into a ReferenceSet (drops empties and duplicates of the reference). */
export function cleanReferenceSet(raw: any, reference: string, model?: string): ReferenceSet {
  const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const refN = norm(reference);
  const list = (xs: unknown, max: number) => {
    const seen = new Set<string>([refN]);
    const out: string[] = [];
    for (const x of Array.isArray(xs) ? xs : []) {
      const t = String(x ?? "").trim();
      const n = norm(t);
      if (!t || seen.has(n)) continue;
      seen.add(n);
      out.push(t);
      if (out.length >= max) break;
    }
    return out;
  };
  const concepts = (Array.isArray(raw?.concepts) ? raw.concepts : [])
    .map((c: any) => ({ concept: String(c?.concept ?? "").trim(), synonyms: (Array.isArray(c?.synonyms) ? c.synonyms : []).map((s: unknown) => String(s ?? "").trim()).filter(Boolean).slice(0, 6) }))
    .filter((c: ReferenceConcept) => c.concept)
    .slice(0, 6);
  return { version: 1, paraphrases: list(raw?.paraphrases, 6), partials: list(raw?.partials, 4), wrongs: list(raw?.wrongs, 8), concepts, ...(model ? { model } : {}) };
}
