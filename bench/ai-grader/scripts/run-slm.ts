/**
 * Zero-shot small generative LLM arm (runs locally through transformers.js).
 *
 *   npx tsx scripts/run-slm.ts --model=onnx-community/Qwen3-0.6B-ONNX --name=qwen3-0.6b
 *   npx tsx scripts/run-slm.ts --model=onnx-community/Qwen3-1.7B-ONNX --name=qwen3-1.7b --refs=data/augment/references-gpt-4o.json
 *   scripts/with-transformers-v4.sh npx tsx scripts/run-slm.ts --model=onnx-community/gemma-4-E4B-it-ONNX --dtype=q4f16 --device=webgpu --name=gemma4-e4b-webgpu --limit=20
 *     (GPU through onnxruntime-node's WebGPU execution provider, transformers.js 4 only; use a separate --name,
 *      since fp16 math can move a few close calls)
 *
 * No text generation: the prompt ends where the model would write its answer,
 * and one forward pass gives the next-token probabilities for "A" (correct),
 * "B" (partial) and "C" (incorrect). That is fast, can't produce unparseable
 * output, and gives a confidence for the cascade. --refs puts the question-time
 * answer key in the prompt (the prompting lever, no training).
 *
 * Semantic items only (definitions, short answers, criteria). Resumable: rows
 * already in out/predictions/slm-<name>.jsonl are skipped.
 *
 * Multilingual set: BENCH_DATASET=ml BENCH_OUT=out/ml with --refs=data/augment/references-claude-sonnet-5-5-ml.json
 * (answer keys are looked up per question and language).
 *
 * Speed (transformers.js 4, see scripts/slm-cache.ts):
 *   - Only the last position's next-token scores are computed (a plain forward pass scores every position).
 *   - Multimodal models (Gemma 4, Qwen3.5) load text-only: no vision or audio encoder in memory.
 *   - Prefix caching: the model state after the tokens every prompt shares, and after each question's text and
 *     answer key, is computed once and reused, so each answer only runs its own tokens. Same prompt, same grades
 *     (up to float rounding). --no-cache turns it off; --verify-cache=N also runs the first N answers uncached
 *     and records the largest probability difference.
 *   --layout=rules-first moves the grading rules ahead of the question so they are shared too. That is a
 *     different prompt, so it writes a separate arm (suffix -rf) whose accuracy has to be measured again.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReferenceFile } from "../src/grader/references";
import { SLM_LABELS, SlmScorer, letterProba, stateBytes, type SlmLayout, type SlmState } from "../src/grader/slm";
import { ensureDir, loadDataset, OUT, refKeyOf, ROOT, type GroundTruthItem, type Prediction } from "./lib";
import { planPrefixes } from "./slm-cache";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.length ? v.join("=") : "true"];
    }),
);
const MODEL = args.model ?? "onnx-community/Qwen3-0.6B-ONNX";
const DTYPE = args.dtype ?? "q8";
const REFS = args.refs && args.refs !== "none" ? args.refs : null;
const LAYOUT: SlmLayout = args.layout === "rules-first" ? "rules-first" : "classic";
const NAME = `slm-${args.name ?? MODEL.split("/").pop()!.toLowerCase().replace(/-onnx$/, "")}${REFS ? "-refs" : ""}${LAYOUT === "rules-first" ? "-rf" : ""}`;
const LIMIT = Number(args.limit ?? Infinity);
const THREADS = args.threads ? Number(args.threads) : undefined;
/** transformers.js device: cpu (default), webgpu, coreml, cuda, dml. */
const DEVICE: string | undefined = args.device;
const NO_CACHE = args["no-cache"] === "true";
const VERIFY = Number(args["verify-cache"] ?? 0);

const items = loadDataset()
  .filter((i) => i.type !== "word")
  .slice(0, LIMIT);
const refFile: ReferenceFile | null = REFS ? JSON.parse(readFileSync(join(ROOT, REFS), "utf8")) : null;
const path = join(ensureDir(join(OUT, "predictions")), `${NAME}.jsonl`);
const done = new Set(existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
const todo = items.filter((i) => !done.has(i.id));
console.log(`${NAME}: ${todo.length} to run (${done.size} already done), model ${MODEL} (${DTYPE})`);
if (!todo.length) process.exit(0);

const tf: any = await import("@huggingface/transformers");
const tLoad = performance.now();
const tokenizer: any = await tf.AutoTokenizer.from_pretrained(MODEL);
const config: any = await tf.AutoConfig.from_pretrained(MODEL);
const arch: string | undefined = config.architectures?.[0];
const loadOpts = {
  dtype: DTYPE,
  ...(DEVICE ? { device: DEVICE } : {}),
  ...(THREADS ? { session_options: { intraOpNumThreads: THREADS, interOpNumThreads: 1 } } : {}),
};
// transformers.js 4 loads a ForConditionalGeneration checkpoint through AutoModelForCausalLM as text-only
// (embed_tokens + decoder, no vision or audio encoder). Older versions fall back to the native class.
let model: any;
try {
  model = await tf.AutoModelForCausalLM.from_pretrained(MODEL, loadOpts as any);
} catch (e) {
  const Native = arch && /ForConditionalGeneration$/.test(arch) ? tf[arch] : null;
  if (!Native) throw e;
  model = await Native.from_pretrained(MODEL, loadOpts as any);
}
const loadMs = performance.now() - tLoad;
const VERSION: string = tf.env?.version ?? "unknown";
const scorer = new SlmScorer(tf, model, tokenizer, LAYOUT);
const CACHE = !NO_CACHE && scorer.canCache;
const modelClass: string = model.constructor?.name ?? arch ?? "causal LM";
console.log(`${NAME}: loaded ${modelClass} with transformers.js ${VERSION} on ${DEVICE ?? "cpu"} in ${(loadMs / 1000).toFixed(1)}s, prefix cache ${CACHE ? "on" : "off"}, layout ${LAYOUT}`);

const encode = (item: GroundTruthItem) => scorer.encode(item, refFile?.questions[refKeyOf(item)]?.set);

/** Uncached path (transformers.js 3, --no-cache): the original forward pass over the whole prompt. */
async function scoreUncached(ids: number[]): Promise<{ proba: number[]; total: number }> {
  const n = ids.length;
  const inputs = {
    input_ids: new tf.Tensor("int64", BigInt64Array.from(ids, (x) => BigInt(x)), [1, n]),
    attention_mask: new tf.Tensor("int64", new BigInt64Array(n).fill(1n), [1, n]),
  };
  try {
    const out = await model(inputs);
    const [, T, V] = out.logits.dims;
    return letterProba(out.logits.data, (T - 1) * V, V, scorer.letterIds);
  } catch (e) {
    const g = await model.generate({ ...inputs, max_new_tokens: 1, do_sample: false, output_scores: true, return_dict_in_generate: true });
    const sc = g.scores?.[0];
    if (!sc) throw e;
    return letterProba(sc.data, 0, sc.dims[sc.dims.length - 1], scorer.letterIds);
  }
}

const encoded = todo.map((item) => ({ item, ids: encode(item) }));
const plan = CACHE ? planPrefixes(encoded, (it) => refKeyOf(it)) : { globalLen: 0, groups: encoded.map((e) => ({ key: e.item.id, prefixLen: 0, items: [e] })) };
const totalTokens = encoded.reduce((a, e) => a + e.ids.length, 0);
let n = 0;
let globalState: SlmState | null = null;
let globalMs = 0;
if (CACHE && plan.globalLen > 0) {
  const t0 = performance.now();
  globalState = await scorer.extend(encoded[0].ids.slice(0, plan.globalLen), null);
  globalMs = performance.now() - t0;
}
if (CACHE) {
  const groupTokens = plan.groups.reduce((a, g) => a + (g.prefixLen > plan.globalLen ? g.prefixLen - plan.globalLen : 0), 0);
  const answerTokens = plan.groups.reduce((a, g) => a + g.items.reduce((b, e) => b + e.ids.length - g.prefixLen, 0), 0);
  console.log(`${NAME}: ${totalTokens} prompt tokens -> ${plan.globalLen + groupTokens + answerTokens} to run (shared by all: ${plan.globalLen}, ${plan.groups.length} question prefixes)`);
}

for (const g of plan.groups) {
  let qState: SlmState | null = globalState;
  let qMs = 0;
  let qBytes = stateBytes(globalState);
  if (CACHE && g.prefixLen > plan.globalLen) {
    const t0 = performance.now();
    qState = await scorer.extend(g.items[0].ids.slice(0, g.prefixLen), globalState);
    qMs = performance.now() - t0;
    qBytes = stateBytes(qState);
  }
  const cachedLen = CACHE ? (qState ? g.prefixLen : 0) : 0;
  for (const { item, ids } of g.items) {
    const t0 = performance.now();
    const { proba, total } = CACHE ? await scorer.score(ids, qState) : await scoreUncached(ids);
    const answerMs = performance.now() - t0;
    let verifyDiff: number | undefined;
    let uncachedMs: number | undefined;
    if (CACHE && n < VERIFY) {
      // Same answer without the cache, right after: same thermal state, so the times compare fairly.
      const t1 = performance.now();
      const ref = await scorer.score(ids, null);
      uncachedMs = performance.now() - t1;
      verifyDiff = Math.max(...proba.map((p, i) => Math.abs(p - ref.proba[i])));
    }
    const k = proba.indexOf(Math.max(...proba));
    // Time per answer: its own pass plus its share of the question prefix and of the shared prefix.
    const latencyMs = answerMs + qMs / g.items.length + globalMs / encoded.length;
    const row: Prediction = {
      id: item.id,
      arm: NAME,
      verdict: SLM_LABELS[k],
      score: [100, 50, 0][k],
      confidence: proba[k],
      latencyMs,
      extra: {
        proba,
        letterMass: total,
        promptTokens: ids.length,
        model: MODEL,
        dtype: DTYPE,
        transformers: VERSION,
        ...(DEVICE ? { device: DEVICE } : {}),
        ...(CACHE ? { cachedTokens: cachedLen, answerMs, prefixStateBytes: qBytes } : {}),
        ...(verifyDiff !== undefined ? { verifyMaxProbaDiff: verifyDiff, uncachedMs } : {}),
      },
    };
    appendFileSync(path, JSON.stringify(row) + "\n");
    if (++n % 25 === 0) console.log(`  ${NAME}: ${n}/${todo.length}`);
  }
  if (qState && qState !== globalState) await qState.dispose();
}
if (globalState) await globalState.dispose();
const metaPath = join(OUT, "predictions-meta.json");
const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {};
meta[NAME] = { model: MODEL, dtype: DTYPE, arch: arch ?? null, loadedAs: modelClass, transformers: VERSION, loadMs, refs: REFS, layout: LAYOUT, prefixCache: CACHE, machine: `${process.platform} ${process.arch}`, threads: THREADS ?? "default", device: DEVICE ?? "cpu", generated: new Date().toISOString() };
writeFileSync(metaPath, JSON.stringify(meta, null, 2));
console.log(`${NAME}: done (${n} items, model load ${(loadMs / 1000).toFixed(1)}s)`);
