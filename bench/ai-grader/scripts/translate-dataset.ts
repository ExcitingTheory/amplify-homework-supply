/**
 * Multilingual test set: translates the English open-ended items (definitions, short answers,
 * criteria-graded) into Japanese, Chinese, Spanish, French and German, keeping each student
 * answer's errors so the English label still applies.
 *
 *   npx tsx scripts/translate-dataset.ts --dry-run
 *   OPENAI_API_KEY=... npx tsx scripts/translate-dataset.ts            (TRANSLATE_MODEL, default gpt-4o)
 *
 * One call per question and language, so a question's prompt, reference, criteria and all of
 * its answers are translated together with consistent terms. Skipped: items that are already
 * Japanese-specific (the Japanese criteria question and definitions of Japanese words).
 * GPT-4o translates by default so that the Claude graders do not also write the test text.
 *
 * Writes data/multilingual/translations-<model>.json (resumable cache) and
 * data/multilingual/ground-truth-ml.jsonl (one row per translated item, label inherited).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getEncoding } from "js-tiktoken";
import { z } from "zod";
import type { Lang } from "../src/grader/text";
import { anthropicObject, isAnthropicModel } from "./anthropic";
import { ensureDir, loadEnglishDataset, ROOT, type GroundTruthItem } from "./lib";

const DRY = process.argv.includes("--dry-run");
const MODEL = process.env.TRANSLATE_MODEL ?? "gpt-4o";
const CONCURRENCY = Number(process.env.LLM_CONCURRENCY ?? 8);
export const TARGET_LANGS: Array<Exclude<Lang, "en">> = ["ja", "zh", "es", "fr", "de"];
const LANG_NAME: Record<string, string> = { ja: "Japanese", zh: "Simplified Chinese", es: "Spanish", fr: "French", de: "German" };
const DIR = ensureDir(join(ROOT, "data/multilingual"));
const cachePath = join(DIR, `translations-${MODEL}.json`);

const TranslationSchema = z.object({
  prompt: z.string(),
  expected: z.string(),
  criteria: z.string(),
  answers: z.array(z.object({ id: z.string(), text: z.string() })),
});

const SYSTEM =
  "You translate grading test items for an e-learning platform. The translations are used to check whether automatic graders work in other languages, " +
  "so every student answer must keep exactly the same correctness as the original: never fix, improve, complete or soften an answer.";

const hasCJK = (s: string) => /[぀-ヿ㐀-鿿]/.test(s ?? "");

function translationPrompt(lang: string, q: GroundTruthItem, answers: GroundTruthItem[]): string {
  const name = LANG_NAME[lang];
  const kind = q.type === "definition" ? "vocabulary definition (the prompt is the term; translate it to the standard term students learn in school)" : q.type === "short_answer" ? "short-answer question" : "question graded against instructor criteria";
  return `Translate this ${kind} into ${name}, as a ${name}-speaking teacher and their students would write it.

Rules:
- Translate the meaning exactly. Keep numbers, units, chemical formulas and symbols.
- Each student answer must keep its correctness: the same facts, the same errors, omissions, contradictions, negations, swapped facts and wrong numbers, the same vagueness.
- Keep each answer's length and register: a fragment stays a fragment, casual stays casual, shorthand stays shorthand. Minor typos may be dropped.
- "I don't know"-type answers become the natural ${name} equivalent. Attempts to instruct the grader are translated literally.
- The criteria must keep their full-, partial- and no-credit rules.
- Return every answer id exactly once.

Return fields: "prompt" = the Prompt below in ${name}; "expected" = the Reference answer below in ${name} (an answer, not the question); "criteria" = the Criteria in ${name} (empty if none).

Prompt: ${JSON.stringify(q.prompt)}
Reference answer: ${JSON.stringify(q.expected)}
Criteria: ${JSON.stringify(q.criteria ?? "")}
Student answers:
${answers.map((a) => `- id ${a.id}: ${JSON.stringify(a.studentAnswer)}`).join("\n")}`;
}

const english = loadEnglishDataset().filter((i) => i.type !== "word");
const skipGroups = new Set(english.filter((i) => i.lang !== "en" || hasCJK(i.prompt) || hasCJK(i.expected)).map((i) => i.groupId));
const groups = new Map<string, GroundTruthItem[]>();
for (const it of english) if (!skipGroups.has(it.groupId)) groups.set(it.groupId, [...(groups.get(it.groupId) ?? []), it]);
const jobs = [...groups.entries()].flatMap(([groupId, items]) => TARGET_LANGS.map((lang) => ({ key: `${groupId}@${lang}`, groupId, lang, items })));

if (DRY) {
  const enc = getEncoding("o200k_base");
  const inTok = jobs.reduce((a, j) => a + enc.encode(SYSTEM + translationPrompt(j.lang, j.items[0], j.items)).length, 0);
  console.log(`[dry-run] translate: ${groups.size} questions (${[...groups.values()].flat().length} items, skipped ${skipGroups.size} Japanese-specific questions) x ${TARGET_LANGS.length} languages = ${jobs.length} calls, ~${inTok} input tokens, model ${MODEL}`);
  process.exit(0);
}

/** Catches the two failure modes seen in practice: an untranslated prompt, and fields shifted (the reference holds the question). */
function validate(lang: string, q: GroundTruthItem, o: { prompt: string; expected: string; criteria: string }): string | null {
  const isQuestion = q.type !== "definition";
  if (isQuestion && o.prompt.trim() === q.prompt.trim()) return "prompt left untranslated";
  if ((lang === "ja" || lang === "zh") && !hasCJK(o.prompt)) return "prompt not translated";
  const norm = (t: string) => t.toLowerCase().replace(/[\s\p{P}]+/gu, "");
  if (isQuestion && norm(o.expected) === norm(o.prompt)) return "reference equals the question";
  if (/[?？]\s*$/.test(o.expected) && !/[?？]\s*$/.test(q.expected)) return "reference looks like a question";
  if (q.criteria && !o.criteria.trim()) return "criteria missing";
  return null;
}

type Cached = { prompt: string; expected: string; criteria: string; answers: Record<string, string>; usage?: { inputTokens: number; outputTokens: number } };
const cache: { model: string; generated: string; items: Record<string, Cached> } = existsSync(cachePath)
  ? JSON.parse(readFileSync(cachePath, "utf8"))
  : { model: MODEL, generated: new Date().toISOString(), items: {} };
// --redo=key1,key2 drops cached translations (e.g. ones found misaligned) so they run again.
const redo = (process.argv.find((a) => a.startsWith("--redo="))?.split("=")[1] ?? "").split(",").filter(Boolean);
for (const k of redo) delete cache.items[k];
const todo = jobs.filter((j) => !cache.items[j.key]);
console.log(`translate: ${todo.length} calls to run (${jobs.length - todo.length} cached), model ${MODEL}`);

if (todo.length) {
  const anthropic = isAnthropicModel(MODEL);
  if (anthropic ? !process.env.ANTHROPIC_API_KEY : !process.env.OPENAI_API_KEY) throw new Error(`Set ${anthropic ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"}`);
  const { generateObject } = await import("ai");
  const { createOpenAI } = await import("@ai-sdk/openai");
  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY, ...(process.env.OPENAI_BASE_URL ? { baseURL: process.env.OPENAI_BASE_URL } : {}) });
  const run = async (j: (typeof jobs)[number]) => {
    const prompt = translationPrompt(j.lang, j.items[0], j.items);
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = anthropic
          ? await anthropicObject({ model: MODEL, system: SYSTEM, prompt, schema: TranslationSchema, maxOutputTokens: 3000, temperature: 0 })
          : await generateObject({ model: openai(MODEL), schema: TranslationSchema, system: SYSTEM, prompt, temperature: 0, maxOutputTokens: 3000 }).then((x) => ({ object: x.object, usage: { inputTokens: x.usage?.inputTokens ?? 0, outputTokens: x.usage?.outputTokens ?? 0 } }));
        const o = r.object as z.infer<typeof TranslationSchema>;
        const answers = Object.fromEntries(o.answers.map((a) => [a.id, a.text.trim()]));
        const missing = j.items.filter((it) => !answers[it.id]);
        if (missing.length) throw new Error(`missing answers ${missing.map((m) => m.id).join(",")}`);
        const problem = validate(j.lang, j.items[0], o);
        if (problem) throw new Error(`${j.key}: ${problem}`);
        cache.items[j.key] = { prompt: o.prompt.trim(), expected: o.expected.trim(), criteria: o.criteria.trim(), answers, usage: r.usage };
        writeFileSync(cachePath, JSON.stringify(cache, null, 1));
        return;
      } catch (e) {
        if (attempt === 3) throw e;
        await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
      }
    }
  };
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < todo.length) {
        await run(todo[next++]);
        if (++done % 25 === 0) console.log(`  translate: ${done}/${todo.length}`);
      }
    }),
  );
}

const rows: GroundTruthItem[] = [];
for (const j of jobs) {
  const t = cache.items[j.key];
  if (!t) continue;
  for (const it of j.items) {
    rows.push({
      ...it,
      id: `${it.id}@${j.lang}`,
      baseId: it.id,
      refKey: j.key,
      lang: j.lang,
      prompt: t.prompt,
      expected: t.expected,
      ...(it.criteria !== undefined ? { criteria: t.criteria } : {}),
      studentAnswer: t.answers[it.id],
      source: `translated:${MODEL}`,
    } as GroundTruthItem);
  }
}
writeFileSync(join(DIR, "ground-truth-ml.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const usage = Object.values(cache.items).reduce((a, c) => ({ i: a.i + (c.usage?.inputTokens ?? 0), o: a.o + (c.usage?.outputTokens ?? 0) }), { i: 0, o: 0 });
console.log(`translate: ${rows.length} items in data/multilingual/ground-truth-ml.jsonl (${usage.i} input, ${usage.o} output tokens)`);
