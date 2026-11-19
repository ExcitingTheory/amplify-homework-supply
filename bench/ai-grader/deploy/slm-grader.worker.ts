/**
 * Small-model grading in a dedicated Web Worker (sketch; not wired into the app, needs transformers.js 4).
 *
 *   const worker = new Worker(new URL("./slm-grader.worker.ts", import.meta.url), { type: "module" });
 *   (use deploy/slm-grader-client.ts rather than talking to it directly)
 *
 * Why a worker: model download, loading and every forward pass (WebGPU or WebAssembly) run here, so the page
 * never freezes, even on a Chromebook. WebGPU is available in dedicated workers in Chrome and Edge.
 *
 * What it does:
 *   - Downloads the model with parallel, resumable range requests into OPFS (model-download-opfs.ts), which is
 *     also transformers.js's cache, so weights are stored once.
 *   - Loads text-only (no vision or audio encoder) on WebGPU when available, else WebAssembly.
 *   - Computes the prefix every prompt shares (system prompt, and the rules with layout "rules-first") once.
 *   - "prepare" computes a question's prefix state (question text and answer key) in the background, for
 *     example when an assignment opens, so grading an answer only runs the answer's tokens.
 *   - "loadState" accepts a state precomputed elsewhere (src/grader/slm.ts serializeState), after checking it
 *     was made for this model, dtype and exact prefix.
 *   - Grading jobs always run before background prepare jobs; one job runs at a time (one GPU queue).
 */
import { SLM_LABELS, SlmScorer, deserializeState, stateBytes, type SlmState } from "../src/grader/slm";
import { OpfsModelCache } from "./model-download-opfs";
import type { FromWorker, QuestionSpec, SlmInit, ToWorker } from "./slm-protocol";

const ctx: any = self;
const post = (m: FromWorker, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

let tf: any = null;
let scorer: SlmScorer | null = null;
let init: Required<Pick<SlmInit, "model" | "layout" | "stateBudgetBytes">> & { dtype: string; device: "webgpu" | "wasm" };
let globalState: SlmState | null = null;
let globalIds: number[] = [];

interface QState {
  ids: number[];
  state: SlmState;
  bytes: number;
  used: number;
}
const questions = new Map<string, QState>();

// ---- one job at a time, grading first ----
type Job = { priority: 0 | 1; run: () => Promise<void>; fail: (err: unknown) => void };
const queue: Job[] = [];
let busy = false;
let ready: Promise<void> | null = null;

function enqueue(priority: 0 | 1, run: () => Promise<void>, fail: (err: unknown) => void) {
  queue.push({ priority, run, fail });
  queue.sort((a, b) => a.priority - b.priority); // stable: FIFO within a priority
  void pump();
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    try {
      await ready;
    } catch (err) {
      for (const job of queue.splice(0)) job.fail(err); // the model never loaded: fail what is waiting
      return;
    }
    for (let job = queue.shift(); job; job = queue.shift()) await job.run();
  } finally {
    busy = false;
  }
}

const startsWith = (ids: number[], prefix: number[]) => prefix.length < ids.length && prefix.every((x, i) => ids[i] === x);

async function pickDevice(want: SlmInit["device"], dtype?: string): Promise<{ device: "webgpu" | "wasm"; dtype: string }> {
  const gpu = ctx.navigator?.gpu;
  if (want !== "wasm" && gpu) {
    const adapter = await gpu.requestAdapter().catch(() => null);
    if (adapter) return { device: "webgpu", dtype: dtype ?? (adapter.features?.has("shader-f16") ? "q4f16" : "q4") };
  }
  if (want === "webgpu") throw new Error("WebGPU is not available in this browser");
  return { device: "wasm", dtype: dtype ?? "q4" };
}

async function start(opts: SlmInit) {
  tf = await import("@huggingface/transformers");
  const { device, dtype } = await pickDevice(opts.device ?? "auto", opts.dtype);
  init = { model: opts.model, layout: opts.layout ?? "rules-first", stateBudgetBytes: opts.stateBudgetBytes ?? 512 * 2 ** 20, dtype, device };

  const cache = await OpfsModelCache.open();
  tf.env.useBrowserCache = false;
  tf.env.useCustomCache = true;
  tf.env.customCache = cache;
  if (opts.host) tf.env.remoteHost = opts.host;
  const dl = await cache.prefetch(opts.model, dtype, {
    host: opts.host,
    connections: opts.connections ?? 6,
    chunkBytes: 8 * 2 ** 20,
    onProgress: ({ loaded, total }) => post({ type: "progress", stage: "download", loaded, total }),
  });

  const t0 = performance.now();
  const tokenizer = await tf.AutoTokenizer.from_pretrained(opts.model);
  // AutoModelForCausalLM on a ForConditionalGeneration checkpoint loads text-only in transformers.js 4.
  const model = await tf.AutoModelForCausalLM.from_pretrained(opts.model, { dtype, device });
  scorer = new SlmScorer(tf, model, tokenizer, init.layout);
  if (!scorer.canCache) throw new Error("this transformers.js build cannot reuse model states (needs v4)");

  // The prefix every prompt shares: common tokens of two unrelated prompts.
  const a = scorer.encode({ type: "definition", prompt: "alpha", expected: "first letter", studentAnswer: "x" });
  const b = scorer.encode({ type: "short_answer", prompt: "Why?", expected: "Because.", studentAnswer: "y" });
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  globalIds = a.slice(0, n);
  globalState = n > 0 ? await scorer.extend(globalIds, null) : null;
  post({ type: "ready", ready: { device, dtype, loadMs: performance.now() - t0, downloadedBytes: dl.bytes, downloadMs: dl.ms } });
}

function evictOverBudget() {
  let total = [...questions.values()].reduce((s, q) => s + q.bytes, 0);
  const byAge = [...questions.entries()].sort((x, y) => x[1].used - y[1].used);
  for (const [key, q] of byAge) {
    if (total <= init.stateBudgetBytes) break;
    void q.state.dispose();
    questions.delete(key);
    total -= q.bytes;
  }
}

async function prepareOne(q: QuestionSpec): Promise<number> {
  const existing = questions.get(q.key);
  const ids = scorer!.questionPrefix(q.item, q.set);
  if (existing && existing.ids.length === ids.length && existing.ids.every((x, i) => x === ids[i])) return 0;
  if (existing) await existing.state.dispose();
  const from = startsWith(ids, globalIds) ? globalState : null;
  const state = await scorer!.extend(ids, from);
  const bytes = stateBytes(state);
  questions.set(q.key, { ids, state, bytes, used: performance.now() });
  evictOverBudget();
  return bytes;
}

async function grade(id: number, key: string, item: QuestionSpec["item"] & { studentAnswer: string }, set: QuestionSpec["set"]) {
  const t0 = performance.now();
  const ids = scorer!.encode(item, set);
  const q = questions.get(key);
  let past: SlmState | null = null;
  let cached = 0;
  if (q && startsWith(ids, q.ids)) {
    q.used = performance.now();
    past = q.state;
    cached = q.ids.length;
  } else if (globalState && startsWith(ids, globalIds)) {
    past = globalState;
    cached = globalIds.length;
  }
  const { proba } = await scorer!.score(ids, past);
  const k = proba.indexOf(Math.max(...proba));
  post({
    type: "result",
    id,
    result: { verdict: SLM_LABELS[k], score: [100, 50, 0][k], confidence: proba[k], proba, ms: performance.now() - t0, cachedTokens: cached, newTokens: ids.length - cached },
  });
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  const fail = (id: number | undefined) => (err: unknown) => post({ type: "error", id, message: err instanceof Error ? err.message : String(err) });
  switch (m.type) {
    case "init":
      ready = start(m.init);
      ready.catch(fail(undefined));
      break;
    case "grade":
      enqueue(0, () => grade(m.id, m.key, m.item, m.set).catch(fail(m.id)), fail(m.id));
      break;
    case "prepare":
      enqueue(1, async () => {
        const t0 = performance.now();
        let bytes = 0;
        try {
          for (const q of m.questions) bytes += await prepareOne(q);
          post({ type: "prepared", id: m.id, keys: m.questions.map((q) => q.key), ms: performance.now() - t0, bytes });
        } catch (err) {
          fail(m.id)(err);
        }
      }, fail(m.id));
      break;
    case "loadState":
      enqueue(0, async () => {
        try {
          const { state, meta } = deserializeState(new Uint8Array(m.bytes), tf.Tensor, tf.DynamicCache);
          const ids = scorer!.questionPrefix(m.question.item, m.question.set);
          const prefix = meta.prefix as number[] | undefined;
          // A state is only valid for the exact model build, dtype and prefix tokens it was computed from.
          if (meta.model !== init.model || meta.dtype !== init.dtype || !prefix || prefix.length !== ids.length || prefix.some((x, i) => x !== ids[i])) {
            await state.dispose();
            throw new Error(`state for ${m.question.key} does not match this model, dtype or question`);
          }
          questions.get(m.question.key)?.state.dispose();
          questions.set(m.question.key, { ids, state, bytes: stateBytes(state), used: performance.now() });
          evictOverBudget();
          post({ type: "loaded", id: m.id, key: m.question.key });
        } catch (err) {
          fail(m.id)(err);
        }
      }, fail(m.id));
      break;
    case "evict":
      for (const key of m.keys ?? [...questions.keys()]) {
        void questions.get(key)?.state.dispose();
        questions.delete(key);
      }
      break;
  }
};
