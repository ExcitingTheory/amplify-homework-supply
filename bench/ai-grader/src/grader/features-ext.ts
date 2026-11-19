/**
 * Extended semantic features for the benchmark arms. The production vector
 * (features.ts) is always first, so a model trained on the extended vector is a
 * strict superset of the shipped one. Extras:
 *   - entailment (NLI) between the student answer and the reference, both ways,
 *     and per reference clause (does the answer imply each required idea?)
 *   - question-time reference set (references.ts): closeness to correct,
 *     partial and wrong answer examples, and key-concept coverage
 */
import type { Embedder } from "./embedder";
import { extractFeatures, FEATURE_NAMES, type FeatureInput } from "./features";
import type { NliScorer } from "./nli";
import { REFERENCE_FEATURE_NAMES, REFERENCE_NLI_FEATURE_NAMES, referenceFeatures, type ReferenceSet } from "./references";
import { clauses } from "./text";

export const NLI_FEATURE_NAMES = [
  "nli_s_entails_r",
  "nli_r_entails_s",
  "nli_contra_sr",
  "nli_contra_rs",
  "nli_neutral_sr",
  "nli_clause_entail_mean",
  "nli_clause_entail_min",
  "nli_clause_contra_max",
] as const;

export interface ExtendedOptions {
  nli?: NliScorer;
  referenceSet?: ReferenceSet;
}

export function extendedFeatureNames(opts: { nli: boolean; referenceSet: boolean }): string[] {
  return [
    ...FEATURE_NAMES,
    ...(opts.nli ? NLI_FEATURE_NAMES : []),
    ...(opts.referenceSet ? REFERENCE_FEATURE_NAMES : []),
    ...(opts.referenceSet && opts.nli ? REFERENCE_NLI_FEATURE_NAMES : []),
  ];
}

/**
 * Puts an answer in its question's context so short fragments ("glucose and O2")
 * read as claims. Student and reference get the same frame, so the shared prefix
 * cancels out and entailment turns on the answer text.
 */
export function nliFrame(type: FeatureInput["type"], prompt: string, text: string): string {
  const t = (text ?? "").trim() || "(no answer)";
  const p = (prompt ?? "").trim();
  if (!p) return t;
  return type === "definition" ? `${p}: ${t}` : `${p} ${t}`;
}

export async function extractExtendedFeatures(
  input: FeatureInput & { exclude?: string },
  embedder: Embedder,
  opts: ExtendedOptions = {},
): Promise<number[]> {
  const base = await extractFeatures(input, embedder);
  const out = [...base];
  const frame = (t: string) => nliFrame(input.type, input.prompt, t);
  if (opts.nli) {
    const s = frame(input.student);
    const r = frame(input.reference);
    const rClauses = clauses(input.reference ?? "", input.lang).map(frame);
    const pairs: Array<[string, string]> = [[s, r], [r, s], ...rClauses.map((c) => [s, c] as [string, string])];
    const sc = await opts.nli.score(pairs);
    const clauseScores = sc.slice(2);
    const ent = clauseScores.map((x) => x.entailment);
    out.push(
      sc[0].entailment,
      sc[1].entailment,
      sc[0].contradiction,
      sc[1].contradiction,
      sc[0].neutral,
      ent.reduce((a, b) => a + b, 0) / Math.max(1, ent.length),
      ent.length ? Math.min(...ent) : 0,
      clauseScores.length ? Math.max(...clauseScores.map((x) => x.contradiction)) : 0,
    );
  }
  if (opts.referenceSet) {
    out.push(
      ...(await referenceFeatures(
        { student: input.student, reference: input.reference, lang: input.lang, set: opts.referenceSet, exclude: input.exclude, frame },
        embedder,
        opts.nli,
      )),
    );
  }
  return out;
}
