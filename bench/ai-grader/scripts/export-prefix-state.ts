/**
 * Server-side precompute experiment: computes each question's prefix state (system prompt, rules, question,
 * answer key) and writes it as a state file the browser worker can load (deploy/slm-grader.worker.ts loadState).
 * Prints the size per question, which decides whether shipping states beats computing them on the device.
 *
 *   scripts/with-transformers-v4.sh npx tsx scripts/export-prefix-state.ts --model=onnx-community/gemma-4-E4B-it-ONNX \
 *     --dtype=q4 --layout=rules-first --refs=data/augment/references-claude-sonnet-5-5.json --limit=10
 *
 * States are only valid for the exact model files, dtype and prompt prefix; the file records all three.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReferenceFile } from "../src/grader/references";
import { SlmScorer, serializeState, stateBytes, type SlmLayout } from "../src/grader/slm";
import { loadDataset, OUT, refKeyOf, ROOT } from "./lib";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.length ? v.join("=") : "true"];
    }),
);
const MODEL = args.model ?? "onnx-community/gemma-4-E4B-it-ONNX";
const DTYPE = args.dtype ?? "q4";
const LAYOUT: SlmLayout = args.layout === "classic" ? "classic" : "rules-first";
const LIMIT = Number(args.limit ?? 10);
const refs: ReferenceFile | null = args.refs ? JSON.parse(readFileSync(join(ROOT, args.refs), "utf8")) : null;
const outDir = args.out ?? join(OUT, "states", MODEL.split("/").pop()!.toLowerCase());
mkdirSync(outDir, { recursive: true });

const tf: any = await import("@huggingface/transformers");
const tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL);
const model = await tf.AutoModelForCausalLM.from_pretrained(MODEL, { dtype: DTYPE, ...(args.device ? { device: args.device } : {}) });
const scorer = new SlmScorer(tf, model, tokenizer, LAYOUT);

const seen = new Set<string>();
const questions = loadDataset()
  .filter((i) => i.type !== "word")
  .filter((i) => !seen.has(refKeyOf(i)) && seen.add(refKeyOf(i)))
  .slice(0, LIMIT);
const rows: { key: string; tokens: number; bytes: number; fileBytes: number; ms: number }[] = [];
for (const q of questions) {
  const key = refKeyOf(q);
  const set = refs?.questions[key]?.set;
  const prefix = scorer.questionPrefix(q, set);
  const t0 = performance.now();
  const state = await scorer.extend(prefix, null);
  const ms = performance.now() - t0;
  const file = await serializeState(state, { model: MODEL, dtype: DTYPE, transformers: tf.env?.version, layout: LAYOUT, refs: args.refs ?? null, prefix });
  writeFileSync(join(outDir, `${key.replace(/[^\w@.-]/g, "_")}.slmstate`), file);
  rows.push({ key, tokens: prefix.length, bytes: stateBytes(state), fileBytes: file.byteLength, ms });
  await state.dispose();
  console.log(`${key}: ${prefix.length} tokens, ${(file.byteLength / 2 ** 20).toFixed(1)} MiB, ${(ms / 1000).toFixed(1)} s to compute`);
}
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const perToken = rows.reduce((a, r) => a + r.fileBytes, 0) / rows.reduce((a, r) => a + r.tokens, 0);
console.log(
  `${MODEL} ${DTYPE} ${LAYOUT}: median ${med(rows.map((r) => r.tokens))} tokens, ${(med(rows.map((r) => r.fileBytes)) / 2 ** 20).toFixed(1)} MiB per question, ` +
    `${(perToken / 1024).toFixed(0)} KiB per token, median ${(med(rows.map((r) => r.ms)) / 1000).toFixed(1)} s to compute -> ${outDir}`,
);
