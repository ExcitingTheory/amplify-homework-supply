/**
 * The grading worker's logic in Node, with a fake transformers.js. The fake model's scores depend only on the
 * full token sequence (past state + new tokens), so a cached answer must score exactly like an uncached one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FromWorker, ToWorker } from "../deploy/slm-protocol";

const stats = { forwardTokens: 0, failLoad: false };

class FakeTensor {
  location = "cpu";
  constructor(
    readonly type: string,
    readonly data: any,
    readonly dims: number[],
  ) {}
  slice(_a: null, _b: number, _c: null) {
    const V = this.dims[2];
    const T = this.dims[1];
    return new FakeTensor(this.type, this.data.slice((T - 1) * V, T * V), [1, V]);
  }
  to() {
    return this;
  }
}
class FakeCache {
  constructor(entries: Record<string, unknown> = {}) {
    Object.assign(this, entries);
  }
  async dispose() {}
}
const LETTERS: Record<string, number> = { A: 1, B: 2, C: 3 };
const fakeTokenizer = {
  encode: (text: string) => (LETTERS[text.trim()] ? [LETTERS[text.trim()]] : Array.from(text, (c) => c.charCodeAt(0))),
  apply_chat_template: (messages: { content: string }[]) => {
    const ids = [...Array.from(messages.map((m) => m.content).join("\n"), (c) => c.charCodeAt(0)), 9999];
    return { input_ids: { data: BigInt64Array.from(ids, (x) => BigInt(x)) } };
  },
};
const pastIds = (past: any) => (past ? Array.from(past["past_key_values.0.key"].data as Float32Array) : []);
const fakeModel = {
  constructor: { name: "FakeLM" },
  prepare_inputs_for_generation(_ids: bigint[][], inputs: any) {
    const skip = pastIds(inputs.past_key_values).length;
    const all = Array.from(inputs.input_ids.data as BigInt64Array);
    inputs.input_ids = new FakeTensor("int64", BigInt64Array.from(all.slice(skip)), [1, all.length - skip]);
    inputs.num_logits_to_keep = 1;
    return inputs;
  },
  async forward(inputs: any) {
    const fresh = Array.from(inputs.input_ids.data as BigInt64Array, Number);
    stats.forwardTokens += fresh.length;
    const all = [...pastIds(inputs.past_key_values), ...fresh];
    const logits = new Float32Array(5);
    logits[1 + (all.reduce((a, b) => a + b, 0) % 3)] = 5;
    return { logits: new FakeTensor("float32", logits, [1, 1, 5]), "present.0.key": new FakeTensor("float32", Float32Array.from(all), [1, 1, all.length, 1]) };
  },
};

vi.mock("@huggingface/transformers", () => ({
  env: {},
  Tensor: FakeTensor,
  DynamicCache: FakeCache,
  AutoTokenizer: { from_pretrained: async () => fakeTokenizer },
  AutoModelForCausalLM: {
    from_pretrained: async () => {
      if (stats.failLoad) throw new Error("model load failed");
      return fakeModel;
    },
  },
}));
vi.mock("../deploy/model-download-opfs", () => ({
  OpfsModelCache: { open: async () => ({ prefetch: async () => ({ bytes: 123, ms: 4, resumedBytes: 0, files: [] }) }) },
}));

let out: FromWorker[] = [];
let send: (m: ToWorker) => void;

async function bootWorker() {
  vi.resetModules();
  out = [];
  (globalThis as any).self = { postMessage: (m: FromWorker) => out.push(m), navigator: {} };
  await import("../deploy/slm-grader.worker");
  send = (m) => (globalThis as any).self.onmessage({ data: m });
}
const waitFor = async (pred: (m: FromWorker) => boolean) => {
  for (let i = 0; i < 200; i++) {
    const hit = out.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`timed out; got ${JSON.stringify(out.map((m) => m.type))}`);
};

const question = { type: "short_answer", prompt: "Why do leaves change color?", expected: "Chlorophyll breaks down in autumn." };
describe("slm grading worker", () => {
  beforeEach(async () => {
    stats.forwardTokens = 0;
    stats.failLoad = false;
    await bootWorker();
  });

  it("loads, grades from the shared prefix, then from a prepared question state with identical scores", async () => {
    send({ type: "init", init: { model: "fake/model", device: "wasm" } });
    const ready = (await waitFor((m) => m.type === "ready")) as Extract<FromWorker, { type: "ready" }>;
    expect(ready.ready).toMatchObject({ device: "wasm", dtype: "q4", downloadedBytes: 123 });

    const item = { ...question, studentAnswer: "Because chlorophyll goes away." };
    send({ type: "grade", id: 1, key: "q1", item });
    const r1 = ((await waitFor((m) => m.type === "result" && m.id === 1)) as any).result;
    expect(r1.cachedTokens).toBeGreaterThan(0); // the rules and system prompt, shared by every prompt

    send({ type: "prepare", id: 2, questions: [{ key: "q1", item: question }] });
    await waitFor((m) => m.type === "prepared" && m.id === 2);
    const before = stats.forwardTokens;
    send({ type: "grade", id: 3, key: "q1", item });
    const r3 = ((await waitFor((m) => m.type === "result" && m.id === 3)) as any).result;
    expect(r3.cachedTokens).toBeGreaterThan(r1.cachedTokens);
    expect(stats.forwardTokens - before).toBe(r3.newTokens); // only the answer's own tokens ran
    expect(r3.verdict).toBe(r1.verdict);
    expect(r3.proba).toEqual(r1.proba);
    expect(r3.cachedTokens + r3.newTokens).toBe(r1.cachedTokens + r1.newTokens);
  });

  it("runs grading before background prepare jobs", async () => {
    send({ type: "init", init: { model: "fake/model", device: "wasm" } });
    await waitFor((m) => m.type === "ready");
    out = [];
    send({ type: "prepare", id: 10, questions: [{ key: "a", item: { ...question, prompt: "A?" } }] });
    send({ type: "prepare", id: 11, questions: [{ key: "b", item: { ...question, prompt: "B?" } }] });
    send({ type: "grade", id: 12, key: "c", item: { ...question, studentAnswer: "x" } });
    await waitFor((m) => m.type === "prepared" && m.id === 11);
    expect(out.map((m) => ("id" in m ? m.id : m.type))).toEqual([12, 10, 11]);
  });

  it("accepts a precomputed state only for the same model, dtype and prefix", async () => {
    const { serializeState } = await import("../src/grader/slm");
    send({ type: "init", init: { model: "fake/model", device: "wasm" } });
    await waitFor((m) => m.type === "ready");
    // Build the state the way a server would: the question prefix, computed with the same code.
    const { SlmScorer } = await import("../src/grader/slm");
    const scorer = new SlmScorer({ Tensor: FakeTensor, DynamicCache: FakeCache }, fakeModel, fakeTokenizer, "rules-first");
    const prefix = scorer.questionPrefix(question);
    const state = await scorer.extend(prefix, null);
    const good = await serializeState(state, { model: "fake/model", dtype: "q4", prefix });
    const bad = await serializeState(state, { model: "fake/model", dtype: "q4f16", prefix });

    send({ type: "loadState", id: 20, question: { key: "q", item: question }, bytes: bad.slice().buffer });
    expect(((await waitFor((m) => m.type === "error" && m.id === 20)) as any).message).toMatch(/does not match/);
    send({ type: "loadState", id: 21, question: { key: "q", item: question }, bytes: good.slice().buffer });
    await waitFor((m) => m.type === "loaded" && m.id === 21);
    send({ type: "grade", id: 22, key: "q", item: { ...question, studentAnswer: "Leaves lose chlorophyll." } });
    const r = ((await waitFor((m) => m.type === "result" && m.id === 22)) as any).result;
    expect(r.cachedTokens).toBe(prefix.length);
  });

  it("fails queued jobs when the model cannot load", async () => {
    stats.failLoad = true;
    send({ type: "init", init: { model: "fake/model", device: "wasm" } });
    send({ type: "grade", id: 30, key: "q", item: { ...question, studentAnswer: "x" } });
    expect(((await waitFor((m) => m.type === "error" && m.id === 30)) as any).message).toMatch(/model load failed/);
    expect(out.some((m) => m.type === "error" && m.id === undefined)).toBe(true);
  });
});
