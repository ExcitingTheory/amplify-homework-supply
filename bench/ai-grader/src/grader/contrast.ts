/**
 * Contrast-set training examples.
 *
 * The decision model's errors cluster on answers that look like the reference
 * but mean something else: a negation, swapped roles, a changed number, or a
 * missing required part. These rules turn each reference answer into near-miss
 * examples with known labels, so training sees exactly those cases.
 *
 * Training data only: the benchmark adds them to the training folds, never to
 * the evaluation items. Rules are English-only; Japanese questions get their
 * contrast examples from the question-time reference set (references.ts).
 */
import { contentTokens, type Lang } from "./text";

export type ContrastLabel = "correct" | "partial" | "incorrect";

export interface ContrastExample {
  text: string;
  label: ContrastLabel;
  kind: "negation" | "antonym" | "swap" | "number" | "drop_part" | "copy_question" | "llm_paraphrase" | "llm_partial" | "llm_wrong";
}

const AUX = /\b(is|are|was|were|can|will|does|do|did|has|have|should|must|could|would)\b/i;
const DIRECTIONAL = /\b(into|than|becomes|converts|turns)\b/i;
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Science-text antonyms: flipping one reverses the claim while keeping almost every word. */
const ANTONYMS: Array<[string, string]> = [
  ["higher", "lower"],
  ["more", "less"],
  ["increase", "decrease"],
  ["increases", "decreases"],
  ["increased", "decreased"],
  ["gain", "lose"],
  ["gains", "loses"],
  ["absorb", "release"],
  ["absorbs", "releases"],
  ["inside", "outside"],
  ["before", "after"],
  ["faster", "slower"],
  ["warmer", "cooler"],
  ["hot", "cold"],
  ["positive", "negative"],
  ["expand", "contract"],
  ["expands", "contracts"],
  ["speeds", "slows"],
  ["stable", "unstable"],
  ["same", "different"],
  ["largest", "smallest"],
];
const ANTONYM_MAP = new Map<string, string>(ANTONYMS.flatMap(([a, b]) => [[a, b], [b, a]] as Array<[string, string]>));

export function negate(reference: string): string {
  const m = reference.match(AUX);
  if (m && m.index !== undefined) {
    const word = m[0];
    const neg = word.toLowerCase() === "can" ? `${word}not` : `${word} not`;
    return reference.slice(0, m.index) + neg + reference.slice(m.index + word.length);
  }
  return `It is not ${lowerFirst(reference.trim())}`;
}

/** Replaces the first word that has a listed antonym ("lower" -> "higher"). */
export function flipAntonym(reference: string): string | null {
  const m = [...reference.matchAll(/[A-Za-z]+/g)].find((x) => ANTONYM_MAP.has(x[0].toLowerCase()));
  if (!m || m.index === undefined) return null;
  const rep = ANTONYM_MAP.get(m[0].toLowerCase())!;
  const cased = m[0][0] === m[0][0].toUpperCase() ? rep[0].toUpperCase() + rep.slice(1) : rep;
  return reference.slice(0, m.index) + cased + reference.slice(m.index + m[0].length);
}

/**
 * Swaps roles. "from X to Y" swaps the two phrases; otherwise the nearest content
 * words around a directional verb or preposition ("A into B" -> "B into A").
 */
export function swapRoles(reference: string, lang: Lang = "en"): string | null {
  const ft = reference.match(/\bfrom\s+([^,;.]+?)\s+to\s+([^,;.]+)/i);
  if (ft && ft.index !== undefined && ft[1].trim().toLowerCase() !== ft[2].trim().toLowerCase()) {
    const swapped = ft[0].replace(ft[1], "\u0000").replace(ft[2], ft[1]).replace("\u0000", ft[2]);
    return reference.slice(0, ft.index) + swapped + reference.slice(ft.index + ft[0].length);
  }
  const m = reference.match(DIRECTIONAL);
  if (!m || m.index === undefined) return null;
  const before = reference.slice(0, m.index);
  const after = reference.slice(m.index + m[0].length);
  const wordRe = /[A-Za-z][A-Za-z-]*/g;
  const isContent = (w: string) => contentTokens(w, lang).length > 0;
  const beforeWords = [...before.matchAll(wordRe)].filter((x) => isContent(x[0]));
  const afterWords = [...after.matchAll(wordRe)].filter((x) => isContent(x[0]));
  const a = beforeWords[beforeWords.length - 1];
  const b = afterWords[0];
  if (!a || !b || a.index === undefined || b.index === undefined) return null;
  if (a[0].toLowerCase() === b[0].toLowerCase()) return null;
  const newBefore = before.slice(0, a.index) + b[0] + before.slice(a.index + a[0].length);
  const newAfter = after.slice(0, b.index) + a[0] + after.slice(b.index + b[0].length);
  return newBefore + m[0] + newAfter;
}

export function changeNumber(reference: string): string | null {
  const m = reference.match(/\d+(?:\.\d+)?/);
  if (!m || m.index === undefined) return null;
  const n = Number(m[0]);
  const changed = n >= 10 ? n * 2 : n + 1;
  return reference.slice(0, m.index) + String(changed) + reference.slice(m.index + m[0].length);
}

/** Drops the last listed part when the reference names two or more ("X and Y", "X, Y, and Z"). */
export function dropPart(reference: string): string | null {
  const body = reference.trim().replace(/[.。]$/, "");
  const m = body.match(/^(.*\S)(?:,\s*|\s+)(?:and|or)\s+([^,]+)$/i);
  if (!m) return null;
  const kept = m[1].replace(/,\s*$/, "").trim();
  if (contentTokens(kept, "en").length === 0 || kept.length < 3) return null;
  return kept + (reference.trim().endsWith(".") ? "." : "");
}

export function ruleContrasts(reference: string, prompt: string, lang: Lang): ContrastExample[] {
  if (lang !== "en" || !reference.trim()) return [];
  const out: ContrastExample[] = [{ text: negate(reference), label: "incorrect", kind: "negation" }];
  const flipped = flipAntonym(reference);
  if (flipped) out.push({ text: flipped, label: "incorrect", kind: "antonym" });
  const swapped = swapRoles(reference, lang);
  if (swapped && swapped !== reference) out.push({ text: swapped, label: "incorrect", kind: "swap" });
  const num = changeNumber(reference);
  if (num) out.push({ text: num, label: "incorrect", kind: "number" });
  const dropped = dropPart(reference);
  if (dropped) out.push({ text: dropped, label: "partial", kind: "drop_part" });
  if (prompt.trim()) out.push({ text: prompt.trim(), label: "incorrect", kind: "copy_question" });
  return out;
}
