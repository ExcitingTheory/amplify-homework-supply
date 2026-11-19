/**
 * Question-time reference sets: one LLM call per question, as if the instructor
 * had just saved it. The model sees the question, the reference answer and the
 * instructor criteria, never any student answer.
 *
 *   npx tsx scripts/augment-references.ts --dry-run
 *   OPENAI_API_KEY=... npx tsx scripts/augment-references.ts           (AUGMENT_MODEL, default gpt-4o)
 *   ANTHROPIC_API_KEY=... AUGMENT_MODEL=claude-sonnet-5-5 npx tsx scripts/augment-references.ts
 *
 * Writes data/augment/references-<model>.json. Resumable: questions already in
 * the file are skipped.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getEncoding } from "js-tiktoken";
import { z } from "zod";
import { cleanReferenceSet, type ReferenceFile } from "../src/grader/references";
import { anthropicObject, isAnthropicModel } from "./anthropic";
import { ensureDir, loadDataset, refKeyOf, ROOT, type GroundTruthItem } from "./lib";

const DRY = process.argv.includes("--dry-run");
const MODEL = process.env.AUGMENT_MODEL ?? "gpt-4o";
const CONCURRENCY = Number(process.env.LLM_CONCURRENCY ?? 4);
const ML = process.env.BENCH_DATASET === "ml";
const path = join(ensureDir(join(ROOT, "data/augment")), `references-${MODEL}${ML ? "-ml" : ""}.json`);
const LANGUAGE: Record<string, string> = { en: "English", ja: "Japanese", zh: "Simplified Chinese", es: "Spanish", fr: "French", de: "German" };

const ReferenceSchema = z.object({
  paraphrases: z.array(z.string()),
  partials: z.array(z.string()),
  wrongs: z.array(z.string()),
  concepts: z.array(z.object({ concept: z.string(), synonyms: z.array(z.string()) })),
});

const SYSTEM =
  "You write answer keys that help an automatic grader recognize correct, partially correct, and wrong student answers. " +
  "You never see student work. Write answers the way real middle and high school students write them.";

function augmentPrompt(q: Pick<GroundTruthItem, "type" | "lang" | "prompt" | "expected" | "criteria">): string {
  const language = LANGUAGE[q.lang] ?? "English";
  const task =
    q.type === "definition"
      ? `Task: the student sees the vocabulary word "${q.prompt}" and explains what it means.\nReference definition: "${q.expected}"`
      : `Question: "${q.prompt}"\nReference answer: "${q.expected}"${q.criteria ? `\nInstructor criteria: ${q.criteria}` : ""}`;
  return `${task}

Grading rules the grader follows:
- correct (full credit): states the key idea(s) of the reference${q.criteria ? " or meets the full-credit criteria" : ""}. Paraphrase is fine.
- partial (half credit): some of the key idea and nothing contradictory: one of two required parts, a right answer missing required units, steps, or explanation, or vague but on target.${q.criteria ? " The instructor's partial-credit rule decides." : ""}
- incorrect (no credit): wrong, contradictory, swapped, off-topic, no attempt, or restates the question.

Write every answer in ${language}, as short as students write them.
Return:
- paraphrases: 5 different full-credit answers (informal wording, synonyms, shorthand or symbols where natural, one very short).
- partials: 3 half-credit answers.
- wrongs: 6 plausible wrong answers: 2 common misconceptions, 1 that negates the right idea, 1 with roles, cause and effect, or order swapped, 1 with a wrong number or quantity (if the answer has none, another misconception), 1 related but off target.
- concepts: the 1 to 4 key ideas a full-credit answer must contain, each with 2 to 5 accepted wordings (single words or short phrases).`;
}

const items = loadDataset().filter((i) => i.type !== "word");
const questions = new Map<string, GroundTruthItem>();
for (const it of items) if (!questions.has(refKeyOf(it))) questions.set(refKeyOf(it), it);

if (DRY) {
  const enc = getEncoding("o200k_base");
  const tokens = [...questions.values()].reduce((a, q) => a + enc.encode(SYSTEM).length + enc.encode(augmentPrompt(q)).length + 120, 0);
  console.log(`[dry-run] augment: ${questions.size} questions, ~${tokens} input tokens, ~${questions.size * 450} output tokens (est.), model ${MODEL}`);
  process.exit(0);
}
const ANTHROPIC = isAnthropicModel(MODEL);
if (ANTHROPIC ? !process.env.ANTHROPIC_API_KEY : !process.env.OPENAI_API_KEY) throw new Error(`Set ${ANTHROPIC ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"} (or use --dry-run)`);

const file: ReferenceFile = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { model: MODEL, generated: new Date().toISOString(), questions: {} };
const todo = [...questions.entries()].filter(([g]) => !file.questions[g]);
console.log(`augment: ${todo.length} questions to run (${Object.keys(file.questions).length} already done), model ${MODEL}`);

const { generateObject } = await import("ai");
const { createOpenAI } = await import("@ai-sdk/openai");
const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY, ...(process.env.OPENAI_BASE_URL ? { baseURL: process.env.OPENAI_BASE_URL } : {}) });

async function run([groupId, q]: [string, GroundTruthItem]) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const t0 = performance.now();
      const r = ANTHROPIC
        ? await anthropicObject({ model: MODEL, schema: ReferenceSchema, system: SYSTEM, prompt: augmentPrompt(q), temperature: 0.4, maxOutputTokens: 1200, toolName: "record_answer_key" })
        : await generateObject({ model: openai(MODEL), schema: ReferenceSchema, system: SYSTEM, prompt: augmentPrompt(q), temperature: 0.4, maxOutputTokens: 1200 });
      file.questions[groupId] = {
        set: cleanReferenceSet(r.object, q.expected, MODEL),
        usage: { inputTokens: r.usage?.inputTokens ?? 0, outputTokens: r.usage?.outputTokens ?? 0 },
        latencyMs: performance.now() - t0,
      };
      writeFileSync(path, JSON.stringify(file, null, 1));
      return;
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    }
  }
}

let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < todo.length) await run(todo[next++]);
  }),
);
const usage = Object.values(file.questions).reduce((a, q) => ({ i: a.i + (q.usage?.inputTokens ?? 0), o: a.o + (q.usage?.outputTokens ?? 0) }), { i: 0, o: 0 });
console.log(`augment: ${Object.keys(file.questions).length} questions in ${path} (${usage.i} input, ${usage.o} output tokens)`);
