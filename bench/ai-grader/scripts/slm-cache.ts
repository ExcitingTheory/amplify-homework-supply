/**
 * Prefix sharing for the small-LLM arm (scripts/run-slm.ts).
 *
 * Every prompt starts with the same tokens (system prompt, and with --layout=rules-first the grading rules),
 * and every answer to one question shares the question text and answer key. The model's state after a shared
 * prefix is computed once and reused, so each answer only pays for its own tokens.
 *
 * Prefixes are measured on the real token ids (longest common prefix of the encoded prompts), never on strings,
 * so a tokenizer merge across a boundary can't make a cached prefix differ from the uncached prompt.
 */

/** Length of the longest common prefix of two token id arrays. */
export function lcp(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/** Longest common prefix of many arrays (0 for an empty list; the whole array for one). */
export function lcpAll(xs: ArrayLike<number>[]): number {
  if (!xs.length) return 0;
  let n = xs[0].length;
  for (let i = 1; i < xs.length && n > 0; i++) n = Math.min(n, lcp(xs[0], xs[i]));
  return n;
}

export interface PrefixPlan<T> {
  /** Tokens shared by every prompt (capped so each prompt keeps at least one token of its own). */
  globalLen: number;
  /** Groups in run order: items that share a question (and language), with their shared prefix length. */
  groups: { key: string; prefixLen: number; items: { item: T; ids: number[] }[] }[];
}

/**
 * Orders items by group (first appearance) and measures the shared prefixes.
 * A group prefix is only kept when it is longer than the global one and the group has two or more items;
 * otherwise the group starts from the global prefix.
 */
export function planPrefixes<T>(encoded: { item: T; ids: number[] }[], keyOf: (item: T) => string): PrefixPlan<T> {
  const minLen = encoded.reduce((m, e) => Math.min(m, e.ids.length), Infinity);
  const globalLen = encoded.length > 1 ? Math.max(0, Math.min(lcpAll(encoded.map((e) => e.ids)), minLen - 1)) : 0;
  const byKey = new Map<string, { item: T; ids: number[] }[]>();
  for (const e of encoded) {
    const k = keyOf(e.item);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k)!.push(e);
  }
  const groups = [...byKey].map(([key, items]) => {
    const groupMin = items.reduce((m, e) => Math.min(m, e.ids.length), Infinity);
    const shared = items.length > 1 ? Math.min(lcpAll(items.map((e) => e.ids)), groupMin - 1) : 0;
    return { key, prefixLen: shared > globalLen ? shared : globalLen, items };
  });
  return { globalLen, groups };
}
