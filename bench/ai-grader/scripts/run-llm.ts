/**
 * LLM arms of the benchmark.
 *
 *   npx tsx scripts/run-llm.ts --dry-run          token counts + cost estimate, no API calls
 *   OPENAI_API_KEY=... npx tsx scripts/run-llm.ts --arms current,fixed,explain
 *
 * Arms
 *   current  production prompts and models, bugs included (src/llm/prompts.ts)
 *   fixed    GPT-4o with the label policy spelled out (fair best-LLM comparison)
 *   explain  the decision arm's explanation call for every non-correct decision
 *   model:<id>  the fixed prompt on any other model, e.g. model:claude-sonnet-5-5 -> out/predictions/llm-claude-sonnet-5-5.jsonl
 *            (claude-* models go to the Anthropic API with ANTHROPIC_API_KEY)
 *   model:<id>@<effort>  a reasoning effort for GPT-5.x/6.x models, e.g. model:gpt-6.1-sol@low -> llm-gpt-6.1-sol-low.jsonl
 *   favor:<id>[@effort]  "favor correct" pass/fail plus what is missing (open-ended only) -> llm-favor-<id>[-effort].jsonl
 *            (gpt-5*, gpt-6*, o* models go to the Responses API; see scripts/openai-responses.ts)
 *
 * Real runs are resumable: finished ids in out/predictions/llm-*.jsonl are skipped.
 * Usage tokens and wall-clock latency come from the API responses.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getEncoding } from "js-tiktoken";
import { zodSchema } from "ai";
import { buildExplanationPrompt } from "../src/grader/explain";
import type { ReasonCode, Verdict } from "../src/grader/types";
import { currentArm, ExplanationSchema, favorArm, fixedArm, type ArmCall } from "../src/llm/prompts";
import { anthropicObject, isAnthropicModel } from "./anthropic";
import { isResponsesModel, responsesObject } from "./openai-responses";
import { ensureDir, loadDataset, loadUnits, OUT, readJsonl, toRequest, writeJsonl, type GroundTruthItem, type Prediction } from "./lib";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const armsArg = args.find((a) => a.startsWith("--arms="))?.split("=")[1] ?? "current,fixed,explain";
const ARMS = armsArg.split(",");
const EXPLAIN_MODEL = process.env.EXPLAIN_MODEL ?? "gpt-4o";
const CONCURRENCY = Number(process.env.LLM_CONCURRENCY ?? 4);
const LIMIT = Number(args.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? Infinity);

const all = loadDataset();
// --limit=N takes an evenly spaced sample across exercise types (for smoke tests), not the first N rows.
const step = Number.isFinite(LIMIT) ? Math.max(1, Math.floor(all.length / LIMIT)) : 1;
const items = all.filter((_, i) => i % step === 0).slice(0, LIMIT);
const units = loadUnits();
const enc = getEncoding("o200k_base"); // GPT-4o family tokenizer
const tok = (s: string) => enc.encode(s).length;

interface Job {
  arm: string;
  item: GroundTruthItem;
  call: ArmCall;
  /** Reasoning effort for Responses API models (model:<id>@<effort>). */
  effort?: string;
}

function jobsFor(arm: string): Job[] {
  if (arm.startsWith("model:")) {
    const [model, effort] = arm.slice("model:".length).split("@");
    const name = effort ? `llm-${model}-${effort}` : `llm-${model}`;
    return items.map((item) => {
      const req = toRequest(item, units);
      return { arm: name, item, call: { ...fixedArm(item, req.target, req.unitWords), model }, effort };
    });
  }
  if (arm.startsWith("favor:")) {
    // "Favor correct" pass/fail with a list of what is missing; open-ended items only.
    const [model, effort] = arm.slice("favor:".length).split("@");
    const name = effort ? `llm-favor-${model}-${effort}` : `llm-favor-${model}`;
    return items.filter((i) => i.type !== "word").map((item) => ({ arm: name, item, call: { ...favorArm(item), model }, effort }));
  }
  if (arm === "current" || arm === "fixed") {
    return items.map((item) => {
      const req = toRequest(item, units);
      const call = arm === "current" ? currentArm(item, req.target) : fixedArm(item, req.target, req.unitWords);
      return { arm: `llm-${arm}`, item, call };
    });
  }
  if (arm === "explain") {
    const decPath = join(OUT, "predictions/decision.jsonl");
    if (!existsSync(decPath)) throw new Error("Run scripts/run-decision.ts first");
    const byId = new Map(items.map((i) => [i.id, i]));
    return readJsonl<Prediction>(decPath)
      .filter((p) => byId.has(p.id) && (p.extra as any)?.explanationNeeded)
      .map((p) => {
        const item = byId.get(p.id)!;
        const req = toRequest(item, units);
        const reasons = ((p.extra as any)?.reasons ?? []) as ReasonCode[];
        const ep = buildExplanationPrompt(req, p.verdict as Verdict, reasons, { suggestion: req.target?.phrase });
        const call: ArmCall = {
          model: EXPLAIN_MODEL,
          system: ep.system,
          prompt: ep.prompt,
          temperature: 0.2,
          maxOutputTokens: 150,
          schema: ExplanationSchema,
          parse: (o) => ({ verdict: p.verdict as Verdict, score: p.score, feedback: String(o.explanation ?? "") }),
        };
        return { arm: "decision-explain", item, call, };
      });
  }
  throw new Error(`unknown arm ${arm}`);
}

/** Chat-format overhead: ~3 tokens per message plus 3 to prime the reply (OpenAI cookbook rule of thumb). */
function inputTokens(call: ArmCall): number {
  let n = 3 + tok(call.prompt) + 3;
  if (call.system) n += 3 + tok(call.system);
  // Structured outputs send the JSON schema with the request; count it as input.
  if (call.schema) n += tok(JSON.stringify(zodSchema(call.schema as any).jsonSchema));
  return n;
}
/** Output estimate: a JSON object with a ~35-word feedback string (explain: ~30 words). */
function outputTokensEstimate(job: Job): number {
  const words = job.arm === "decision-explain" ? 30 : 35;
  const feedback = Array.from({ length: words }, (_, i) => ["the", "answer", "names", "glucose", "but", "misses", "oxygen"][i % 7]).join(" ");
  const sample = job.arm === "decision-explain" ? { explanation: feedback, agreesWithDecision: true } : { verdict: "incorrect", score: 0, feedback };
  return tok(JSON.stringify(sample)) + 2;
}

async function runJob(job: Job): Promise<Prediction> {
  const { generateObject, generateText } = await import("ai");
  const { createOpenAI } = await import("@ai-sdk/openai");
  // OPENAI_BASE_URL: optional, for Azure/proxies or a local mock in tests.
  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY, ...(process.env.OPENAI_BASE_URL ? { baseURL: process.env.OPENAI_BASE_URL } : {}) });
  const t0 = performance.now();
  let out: any;
  let usage: { inputTokens?: number; outputTokens?: number; reasoningTokens?: number } | undefined;
  let model = job.call.model;
  const attempt = async (m: string) => {
    if (isAnthropicModel(m)) {
      if (!job.call.schema) throw new Error(`${m}: Anthropic arms need a structured-output schema`);
      const r = await anthropicObject({ model: m, system: job.call.system, prompt: job.call.prompt, schema: job.call.schema, maxOutputTokens: job.call.maxOutputTokens, temperature: job.call.temperature });
      return { out: r.object, usage: r.usage };
    }
    if (isResponsesModel(m)) {
      if (!job.call.schema) throw new Error(`${m}: Responses API arms need a structured-output schema`);
      const r = await responsesObject({ model: m, system: job.call.system, prompt: job.call.prompt, schema: job.call.schema, maxOutputTokens: job.call.maxOutputTokens, temperature: job.call.temperature, reasoningEffort: job.effort });
      return { out: r.object, usage: r.usage };
    }
    if (job.call.schema) {
      const r = await generateObject({ model: openai(m), schema: job.call.schema, system: job.call.system, prompt: job.call.prompt, temperature: job.call.temperature, maxOutputTokens: job.call.maxOutputTokens });
      return { out: r.object, usage: r.usage };
    }
    const r = await generateText({ model: openai.chat(m), system: job.call.system, prompt: job.call.prompt, temperature: job.call.temperature, maxOutputTokens: job.call.maxOutputTokens });
    const m2 = r.text.match(/\{[\s\S]*\}/);
    let parsed: unknown = null;
    try {
      parsed = m2 ? JSON.parse(m2[0]) : null;
    } catch {
      parsed = null;
    }
    return { out: parsed, usage: r.usage };
  };
  for (let i = 0; i < 4; i++) {
    try {
      ({ out, usage } = await attempt(model));
      break;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      if (/model.*(not found|does not exist|deprecated)|404/i.test(msg) && model === "gpt-3.5-turbo") {
        model = "gpt-4o-mini"; // retired model fallback, recorded in usage.model
        continue;
      }
      if (i === 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
  const parsed = job.call.parse(out ?? {});
  return {
    id: job.item.id,
    arm: job.arm,
    verdict: parsed.verdict,
    score: parsed.score,
    feedback: parsed.feedback,
    latencyMs: performance.now() - t0,
    usage: { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, model, ...(usage?.reasoningTokens ? { reasoningTokens: usage.reasoningTokens } : {}) },
    extra: job.arm === "decision-explain" ? { agreesWithDecision: out?.agreesWithDecision } : { raw: out },
  };
}

async function pool<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>, onDone: (r: R, i: number) => void) {
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < xs.length) {
        const i = next++;
        onDone(await f(xs[i]), i);
      }
    }),
  );
}

for (const arm of ARMS) {
  const jobs = jobsFor(arm);
  if (DRY) {
    const rows = jobs.map((j) => ({ id: j.item.id, arm: j.arm, model: j.call.model, inputTokens: inputTokens(j.call), outputTokensEst: outputTokensEstimate(j), outputTokensMax: j.call.maxOutputTokens }));
    writeJsonl(join(OUT, `tokens/${rows[0]?.arm ?? arm}.jsonl`), rows);
    const sum = (k: "inputTokens" | "outputTokensEst") => rows.reduce((a, r) => a + r[k], 0);
    console.log(`[dry-run] ${arm}: ${rows.length} calls, ${sum("inputTokens")} input tokens, ~${sum("outputTokensEst")} output tokens (est.)`);
    continue;
  }
  const needsAnthropic = jobs.some((j) => isAnthropicModel(j.call.model));
  if (needsAnthropic && !process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY (or use --dry-run)");
  if (!needsAnthropic && !process.env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY (or use --dry-run)");
  const path = join(ensureDir(join(OUT, "predictions")), `${jobs[0]?.arm ?? arm}.jsonl`);
  const done = new Set(existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
  const todo = jobs.filter((j) => !done.has(j.item.id));
  console.log(`${arm}: ${todo.length} to run (${done.size} already done)`);
  let n = 0;
  await pool(todo, CONCURRENCY, runJob, (r) => {
    appendFileSync(path, JSON.stringify(r) + "\n");
    if (++n % 50 === 0) console.log(`  ${arm}: ${n}/${todo.length}`);
  });
}
