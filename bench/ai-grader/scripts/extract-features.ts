/**
 * Computes the semantic feature vector for every definition, short-answer,
 * and criteria item with the exact TypeScript code production would run,
 * and writes out/features.jsonl for the Python trainer.
 */
import { join } from "node:path";
import { extractFeatures, FEATURE_NAMES } from "../src/grader/features";
import { assignFolds, createBenchEmbedder, loadDataset, OUT, writeJsonl } from "./lib";

const dtype = "q8" as const; // production dtype (LocalEmbeddingModel.ts, embeddings Lambda)
const items = loadDataset();
const folds = assignFolds(items);
const embedder = await createBenchEmbedder(dtype);

const rows = [];
const t0 = performance.now();
for (const it of items) {
  if (it.type === "word") continue;
  const features = await extractFeatures(
    { type: it.type, lang: it.lang, student: it.studentAnswer, reference: it.expected, prompt: it.prompt, criteria: it.criteria },
    embedder,
  );
  rows.push({ id: it.id, type: it.type, lang: it.lang, groupId: it.groupId, fold: folds.get(it.groupId), label: it.label, tag: it.tag, features });
}
embedder.flush();
writeJsonl(join(OUT, "features.jsonl"), rows);
writeJsonl(join(OUT, "folds.jsonl"), [...folds].map(([groupId, fold]) => ({ groupId, fold })));
console.log(`features: ${rows.length} items x ${FEATURE_NAMES.length} in ${((performance.now() - t0) / 1000).toFixed(1)}s (${dtype})`);
