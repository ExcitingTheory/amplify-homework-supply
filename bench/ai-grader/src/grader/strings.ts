/**
 * String similarity primitives. Pure functions, no dependencies, safe in
 * browser, Node, and Lambda. All functions work on Unicode code points so
 * kana and kanji count as one character each.
 */

const chars = (s: string): string[] => Array.from(s);

/** Classic Levenshtein edit distance (insert, delete, substitute). */
export function levenshtein(a: string, b: string): number {
  const x = chars(a);
  const y = chars(b);
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;
  let prev = new Array<number>(y.length + 1);
  let curr = new Array<number>(y.length + 1);
  for (let j = 0; j <= y.length; j++) prev[j] = j;
  for (let i = 1; i <= x.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[y.length];
}

/**
 * Optimal string alignment distance (restricted Damerau-Levenshtein):
 * Levenshtein plus adjacent transposition, so "recieve" is one edit from
 * "receive". This is the distance the spelling gate uses.
 */
export function osaDistance(a: string, b: string): number {
  const x = chars(a);
  const y = chars(b);
  const n = x.length;
  const m = y.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i][0] = i;
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[n][m];
}

/** 1 - levenshtein / max(len). 1.0 means identical. */
export function levenshteinSimilarity(a: string, b: string): number {
  const max = Math.max(chars(a).length, chars(b).length);
  if (max === 0) return 1;
  return 1 - levenshtein(a, b) / max;
}

/** Jaro similarity in [0, 1]. */
export function jaro(a: string, b: string): number {
  const x = chars(a);
  const y = chars(b);
  if (x.length === 0 && y.length === 0) return 1;
  if (x.length === 0 || y.length === 0) return 0;
  const window = Math.max(0, Math.floor(Math.max(x.length, y.length) / 2) - 1);
  const xMatch = new Array<boolean>(x.length).fill(false);
  const yMatch = new Array<boolean>(y.length).fill(false);
  let matches = 0;
  for (let i = 0; i < x.length; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(i + window + 1, y.length);
    for (let j = lo; j < hi; j++) {
      if (yMatch[j] || x[i] !== y[j]) continue;
      xMatch[i] = true;
      yMatch[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < x.length; i++) {
    if (!xMatch[i]) continue;
    while (!yMatch[k]) k++;
    if (x[i] !== y[k]) transpositions++;
    k++;
  }
  const t = transpositions / 2;
  return (matches / x.length + matches / y.length + (matches - t) / matches) / 3;
}

/** Jaro-Winkler similarity in [0, 1] with the standard 0.1 prefix scale, max prefix 4. */
export function jaroWinkler(a: string, b: string, prefixScale = 0.1): number {
  const j = jaro(a, b);
  const x = chars(a);
  const y = chars(b);
  let prefix = 0;
  for (let i = 0; i < Math.min(4, x.length, y.length); i++) {
    if (x[i] === y[i]) prefix++;
    else break;
  }
  return j + prefix * prefixScale * (1 - j);
}

/** Jaccard index of two sets. Empty vs empty is 1. */
export function jaccard<T>(a: Iterable<T>, b: Iterable<T>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const v of A) if (B.has(v)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Character n-grams of a string (code points), padded with spaces. */
export function charNgrams(s: string, n = 3): string[] {
  const x = chars(` ${s} `);
  if (x.length < n) return [x.join("")];
  const out: string[] = [];
  for (let i = 0; i <= x.length - n; i++) out.push(x.slice(i, i + n).join(""));
  return out;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}
