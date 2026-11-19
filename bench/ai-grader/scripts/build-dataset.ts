/**
 * Expands the hand-authored sources into the ground-truth dataset.
 *   data/ground-truth.jsonl   one labeled item per line
 *   data/units.json           vocabulary units (needed to grade word recall)
 *   data/DATASHEET.md         counts by type, label, tag
 *
 * Deterministic: fixed seed, no network. Re-running produces identical files.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CRITERIA, SHORT_ANSWER } from "../data/source/questions";
import { UNITS, type VocabWord } from "../data/source/vocab";
import { normalizeAnswer, type Lang } from "../src/grader/text";
import type { ExerciseType, Verdict } from "../src/grader/types";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEED = 20261114;

export interface GroundTruthItem {
  id: string;
  type: ExerciseType;
  lang: Lang;
  /** Translated items: the English item they came from, and the answer-key key (groupId@lang). */
  baseId?: string;
  refKey?: string;
  unit: string;
  subject: string;
  /** Items sharing a groupId (same word or question) never straddle CV folds. */
  groupId: string;
  targetId?: string;
  prompt: string;
  expected: string;
  criteria?: string;
  studentAnswer: string;
  label: Verdict;
  score: number;
  tag: string;
  rationale: string;
  source: "hand" | "generated" | `translated:${string}`;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

const KEY_NEIGHBORS: Record<string, string> = {
  q: "wa", w: "qes", e: "wrd", r: "etf", t: "ryg", y: "tuh", u: "yij", i: "uok", o: "ipl", p: "ol",
  a: "qsz", s: "awdz", d: "sefx", f: "drgc", g: "fthv", h: "gyjb", j: "hukn", k: "jilm", l: "kop",
  z: "asx", x: "zsdc", c: "xdfv", v: "cfgb", b: "vghn", n: "bhjm", m: "njk",
};

type TypoOp = "transposition" | "deletion" | "insertion" | "substitution";

/** One keystroke error on the longest token of the phrase, never on the first letter. */
function typo(phrase: string, op: TypoOp): string | null {
  const tokens = phrase.split(" ");
  const ti = tokens.reduce((best, t, i) => (t.length > tokens[best].length ? i : best), 0);
  const w = tokens[ti];
  if (w.length < 4) return null;
  const i = 1 + Math.floor(rand() * (w.length - 2)); // 1..len-2
  let out: string;
  switch (op) {
    case "transposition":
      if (w[i] === w[i + 1]) return null;
      out = w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
      break;
    case "deletion":
      out = w.slice(0, i) + w.slice(i + 1);
      break;
    case "insertion": {
      const nb = KEY_NEIGHBORS[w[i]] ?? "e";
      out = w.slice(0, i + 1) + pick(nb.split("")) + w.slice(i + 1);
      break;
    }
    case "substitution": {
      const nb = KEY_NEIGHBORS[w[i]];
      if (!nb) return null;
      out = w.slice(0, i) + pick(nb.split("")) + w.slice(i + 1);
      break;
    }
  }
  tokens[ti] = out;
  return tokens.join(" ");
}

const items: GroundTruthItem[] = [];
let counter = 0;
const add = (it: Omit<GroundTruthItem, "id" | "score">) => {
  const score = it.label === "correct" ? 100 : it.label === "partial" ? 50 : 0;
  items.push({ id: `${it.type}-${String(++counter).padStart(4, "0")}`, score, ...it });
};

// ---- Word recall (definition shown -> type the word) ----
for (const unit of UNITS) {
  const lang = unit.language;
  const allForms = new Set(
    unit.words.flatMap((w) => [w.phrase, ...(w.alternates ?? []), ...(w.reading ? [w.reading] : [])].map((f) => normalizeAnswer(f, lang))),
  );
  for (const w of unit.words) {
    const base = {
      type: "word" as const,
      lang,
      unit: unit.id,
      subject: unit.subject,
      groupId: w.id,
      targetId: w.id,
      prompt: w.definition,
      expected: w.phrase,
    };
    const seen = new Set<string>();
    const push = (studentAnswer: string, label: Verdict, tag: string, rationale: string, source: "hand" | "generated") => {
      const key = normalizeAnswer(studentAnswer, lang) + "|" + label;
      if (seen.has(normalizeAnswer(studentAnswer, lang))) return;
      seen.add(normalizeAnswer(studentAnswer, lang));
      void key;
      add({ ...base, studentAnswer, label, tag, rationale, source });
    };

    push(w.phrase, "correct", "exact", "Exact vocabulary word.", "generated");
    // Formatting variant: capitalization, punctuation, spacing, or a leading article.
    const fmt =
      lang === "ja"
        ? pick([`${w.phrase}。`, `　${w.phrase}　`])
        : pick([
            w.phrase[0].toUpperCase() + w.phrase.slice(1) + ".",
            `  ${w.phrase.toUpperCase()} `,
            `the ${w.phrase}`,
          ]);
    add({ ...base, studentAnswer: fmt, label: "correct", tag: "format_variant", rationale: "Same word; capitalization, spacing, punctuation, or a leading article differ.", source: "generated" });
    for (const alt of w.alternates ?? []) push(alt, "correct", "alternate", "Instructor-accepted alternate form.", "generated");
    if (w.reading) push(w.reading, "correct", "kana_reading", "Kana reading of the word, accepted.", "generated");

    if (lang === "en") {
      const ops: TypoOp[] = ["transposition", "deletion", "insertion", "substitution"];
      const chosen = [ops.splice(Math.floor(rand() * ops.length), 1)[0], ops.splice(Math.floor(rand() * ops.length), 1)[0]];
      for (const op of chosen) {
        let t: string | null = null;
        for (let tries = 0; tries < 10 && (t === null || allForms.has(normalizeAnswer(t, lang)) || t === w.phrase); tries++) t = typo(w.phrase, op);
        if (t && !allForms.has(normalizeAnswer(t, lang))) {
          push(t, "misspelled", `typo_${op}`, `Single-keystroke typo (${op}) of "${w.phrase}".`, "generated");
        }
      }
    }
    for (const m of w.misspellings ?? []) push(m.text, "misspelled", "hand_misspelling", m.why, "hand");
    for (const x of w.wrong ?? []) push(x.text, "incorrect", x.tag, x.why, "hand");

    const others = unit.words.filter((o) => o.id !== w.id && !(w.wrong ?? []).some((x) => x.text === o.phrase));
    const other = pick(others) as VocabWord;
    push(other.phrase, "incorrect", "confusable_vocab", `"${other.phrase}" is a different vocabulary word from this unit.`, "generated");
  }
}
// A handful of non-attempts spread across units.
for (const [unitId, wordId, text] of [
  ["bio", "bio-enzyme", "idk"],
  ["earth", "earth-magma", "asdf"],
  ["civics", "civics-veto", "?"],
  ["geometry", "geo-vertex", "i don't know"],
  ["ela", "ela-theme", "idk"],
  ["ja1", "ja-mizu", "わからない"],
] as const) {
  const unit = UNITS.find((u) => u.id === unitId)!;
  const w = unit.words.find((x) => x.id === wordId)!;
  add({
    type: "word", lang: unit.language, unit: unit.id, subject: unit.subject, groupId: w.id, targetId: w.id,
    prompt: w.definition, expected: w.phrase, studentAnswer: text, label: "incorrect", tag: "no_attempt",
    rationale: "No attempt.", source: "hand",
  });
}

// ---- Definition (word shown -> explain the meaning) ----
for (const unit of UNITS) {
  for (const w of unit.words) {
    for (const [label, text, why] of w.definitionAnswers ?? []) {
      add({
        type: "definition", lang: "en", unit: unit.id, subject: unit.subject, groupId: `def-${w.id}`, targetId: w.id,
        // The student writes English even for Japanese words, so features run in English.
        prompt: w.phrase, expected: w.definition, studentAnswer: text, label, tag: label === "correct" ? "paraphrase" : label === "partial" ? "incomplete" : "misconception",
        rationale: why, source: "hand",
      });
    }
  }
}

// ---- Short answer (CustomAnswerNode) ----
for (const q of SHORT_ANSWER) {
  for (const [label, text, why, tag] of q.answers) {
    add({
      type: "short_answer", lang: q.language, unit: q.subject, subject: q.subject, groupId: q.id,
      prompt: q.prompt, expected: q.expected, studentAnswer: text, label, tag: tag ?? label, rationale: why, source: "hand",
    });
  }
}

// ---- Criteria-graded (CustomAINode) ----
for (const q of CRITERIA) {
  for (const [label, text, why, tag] of q.answers) {
    add({
      type: "custom_criteria", lang: q.language, unit: q.subject, subject: q.subject, groupId: q.id,
      prompt: q.prompt, expected: q.expected, criteria: q.criteria, studentAnswer: text, label, tag: tag ?? label, rationale: why, source: "hand",
    });
  }
}

writeFileSync(join(ROOT, "data/ground-truth.jsonl"), items.map((i) => JSON.stringify(i)).join("\n") + "\n");
writeFileSync(
  join(ROOT, "data/units.json"),
  JSON.stringify(
    UNITS.map((u) => ({
      id: u.id,
      language: u.language,
      words: u.words.map(({ id, phrase, definition, alternates, reading, romaji }) => ({ id, phrase, definition, alternates, reading, romaji })),
    })),
    null,
    1,
  ),
);

// ---- Datasheet ----
const count = (f: (i: GroundTruthItem) => string) =>
  items.reduce<Record<string, number>>((acc, i) => ((acc[f(i)] = (acc[f(i)] ?? 0) + 1), acc), {});
const table = (title: string, rows: Record<string, number>) =>
  `### ${title}\n\n| value | items |\n|---|---|\n` +
  Object.entries(rows)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `| ${k} | ${v} |`)
    .join("\n") +
  "\n";
const byTypeLabel = count((i) => `${i.type} / ${i.label}`);
const md = `# Ground-truth datasheet

Generated by \`scripts/build-dataset.ts\` (seed ${SEED}). ${items.length} items, ${new Set(items.map((i) => i.groupId)).size} groups (a group is one vocabulary word or one question; cross-validation never splits a group).

Inputs are text only. Per the brief, we assume transcription (audio) and image recognition already worked, so every item is the text a student would have submitted.

${table("Items by exercise type", count((i) => i.type))}
${table("Items by type and label", byTypeLabel)}
${table("Items by language", count((i) => i.lang))}
${table("Items by source", count((i) => i.source))}
${table("Items by tag", count((i) => i.tag))}
`;
writeFileSync(join(ROOT, "data/DATASHEET.md"), md);
console.log(`wrote ${items.length} items`);
console.log(byTypeLabel);
