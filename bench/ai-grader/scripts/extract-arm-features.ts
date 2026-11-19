/**
 * Feature extraction for one experimental arm of the semantic decision model.
 *
 *   npx tsx scripts/extract-arm-features.ts --arm=nli-xs --nli=Xenova/nli-deberta-v3-xsmall
 *   npx tsx scripts/extract-arm-features.ts --arm=mminilm --embed=Xenova/paraphrase-multilingual-MiniLM-L12-v2
 *   npx tsx scripts/extract-arm-features.ts --arm=refs --refs=data/augment/references-gpt-4o.json
 *   npx tsx scripts/extract-arm-features.ts --arm=contrast --contrast=rule,llm --refs=data/augment/references-gpt-4o.json --no-ref-features
 *
 * Writes out/arms/<arm>/
 *   features.jsonl   evaluation rows (one per real item, same shape as out/features.jsonl)
 *   synthetic.jsonl  training-only contrast rows (train_arm.py adds them to training folds only)
 *   meta.json        feature names, config, timing
 *
 * Models download from the Hugging Face hub on first use (run this where the hub is reachable).
 * Embeddings and NLI scores are cached under data/cache/, so reruns are fast.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ruleContrasts, type ContrastExample } from "../src/grader/contrast";
import { extendedFeatureNames, extractExtendedFeatures, nliFrame } from "../src/grader/features-ext";
import { CachedNli, createTransformersNli, type NliScorer, type NliScores } from "../src/grader/nli";
import type { ReferenceFile } from "../src/grader/references";
import { clauses } from "../src/grader/text";
import { assignFolds, createBenchEmbedder, DEFAULT_EMBED_MODEL, ensureDir, loadDataset, loadEnglishDataset, modelSlug, OUT, refKeyOf, ROOT, writeJsonl, type GroundTruthItem } from "./lib";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.length ? v.join("=") : "true"];
    }),
);
const ARM = args.arm;
if (!ARM) throw new Error("--arm=<name> is required");
const EMBED = args.embed && args.embed !== "default" ? args.embed : DEFAULT_EMBED_MODEL;
/** EmbeddingGemma wants a task prefix ("task: sentence similarity | query: "); MiniLM does not. */
const EMBED_PREFIX = args["embed-prefix"] ?? "";
const EMBED_DTYPE = (args["embed-dtype"] ?? "q8") as "q8" | "q4" | "fp32" | "fp16";
const EMBED_MODE = (args["embed-mode"] ?? "pooled") as "pooled" | "sentence_embedding";
const NLI_MODEL = args.nli && args.nli !== "none" ? args.nli : null;
const REFS = args.refs && args.refs !== "none" ? args.refs : null;
const CONTRAST = new Set((args.contrast ?? "none").split(",").filter((c: string) => c && c !== "none"));
const REF_FEATURES = !!REFS && args["no-ref-features"] !== "true";
const LATENCY_PROBE = Number(args["latency-probe"] ?? 60);

async function transformersVersion(): Promise<string | null> {
  try {
    const { env } = await import("@huggingface/transformers");
    return (env as any).version ?? null;
  } catch {
    return null;
  }
}

const items = loadDataset().filter((i) => i.type !== "word");
// Folds always come from the English set, so every translation of a question lands in that question's fold.
const folds = assignFolds(loadEnglishDataset());
const embedder = await createBenchEmbedder(EMBED_DTYPE, EMBED, EMBED_PREFIX, EMBED_MODE);
const refFile: ReferenceFile | null = REFS ? JSON.parse(readFileSync(join(ROOT, REFS), "utf8")) : null;
if (refFile) {
  const missing = [...new Set(items.map((i) => refKeyOf(i)))].filter((g) => !refFile.questions[g]);
  if (missing.length) throw new Error(`reference file is missing ${missing.length} questions, e.g. ${missing.slice(0, 3).join(", ")}`);
}

// NLI with a disk cache keyed by pair, like the embedding cache.
let nli: (CachedNli & { flush(): void }) | undefined;
let rawNli: NliScorer | undefined;
if (NLI_MODEL) {
  rawNli = await createTransformersNli({ modelId: NLI_MODEL, dtype: "q8" });
  const cachePath = join(ensureDir(join(ROOT, "data/cache")), `nli-${modelSlug(NLI_MODEL)}-q8.json`);
  const disk: Record<string, NliScores> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  const counting: NliScorer = {
    id: rawNli.id,
    async score(pairs) {
      const s = await rawNli!.score(pairs);
      pairs.forEach((p, i) => (disk[p[0] + "\u0000" + p[1]] = s[i]));
      return s;
    },
  };
  const cached = new CachedNli(counting, 1e9);
  cached.prime(Object.entries(disk));
  nli = Object.assign(cached, { flush: () => writeFileSync(cachePath, JSON.stringify(disk)) });
}

const names = extendedFeatureNames({ nli: !!nli, referenceSet: REF_FEATURES });
const featureInput = (it: Pick<GroundTruthItem, "type" | "lang" | "expected" | "prompt" | "criteria">, student: string, exclude?: string) => ({
  type: it.type as Exclude<GroundTruthItem["type"], "word">,
  lang: it.lang,
  student,
  reference: it.expected,
  prompt: it.prompt,
  criteria: it.criteria,
  exclude,
});
const optsFor = (key: string) => ({ nli, referenceSet: REF_FEATURES ? refFile!.questions[key].set : undefined });

const t0 = performance.now();
const rows = [];
for (const it of items) {
  const features = await extractExtendedFeatures(featureInput(it, it.studentAnswer), embedder, optsFor(refKeyOf(it)));
  rows.push({ id: it.id, baseId: it.baseId ?? it.id, type: it.type, lang: it.lang, groupId: it.groupId, fold: folds.get(it.groupId), label: it.label, tag: it.tag, features });
}
const evalSeconds = (performance.now() - t0) / 1000;

// Contrast rows: one set per question, built from the reference (rules) and/or the question-time reference set (LLM).
const synthetic = [];
const questions = new Map<string, GroundTruthItem>();
for (const it of items) if (!questions.has(refKeyOf(it))) questions.set(refKeyOf(it), it);
const kinds: Record<string, number> = {};
for (const [qkey, q] of questions) {
  const groupId = q.groupId;
  const examples: ContrastExample[] = [];
  if (CONTRAST.has("rule")) examples.push(...ruleContrasts(q.expected, q.prompt, q.lang));
  if (CONTRAST.has("llm")) {
    if (!refFile) throw new Error("--contrast=llm needs --refs");
    const set = refFile.questions[qkey].set;
    examples.push(
      ...set.paraphrases.map((text) => ({ text, label: "correct" as const, kind: "llm_paraphrase" as const })),
      ...set.partials.map((text) => ({ text, label: "partial" as const, kind: "llm_partial" as const })),
      ...set.wrongs.map((text) => ({ text, label: "incorrect" as const, kind: "llm_wrong" as const })),
    );
  }
  for (const ex of examples) {
    // Leave-one-out: a row built from a reference-set entry never sees that entry in its own reference features.
    const features = await extractExtendedFeatures(featureInput(q, ex.text, ex.text), embedder, optsFor(qkey));
    synthetic.push({ id: `${qkey}::${ex.kind}::${synthetic.length}`, type: q.type, lang: q.lang, groupId, fold: folds.get(groupId), label: ex.label, kind: ex.kind, text: ex.text, features });
    kinds[ex.kind] = (kinds[ex.kind] ?? 0) + 1;
  }
}
embedder.flush();
nli?.flush();

// Latency probe: NLI cost per answer with an uncached scorer on one thread (student-side pairs only;
// reference-side work is done once per question in production).
let nliLatency: Record<string, number> | null = null;
if (NLI_MODEL && LATENCY_PROBE > 0) {
  const probe = await createTransformersNli({ modelId: NLI_MODEL, dtype: "q8", sessionOptions: { intraOpNumThreads: 1, interOpNumThreads: 1 } });
  const sample = items.filter((_, i) => i % Math.max(1, Math.floor(items.length / LATENCY_PROBE)) === 0).slice(0, LATENCY_PROBE);
  const ms: number[] = [];
  const pairCounts: number[] = [];
  for (const it of sample) {
    const f = (t: string) => nliFrame(it.type as any, it.prompt, t);
    const s = f(it.studentAnswer);
    const r = f(it.expected);
    const pairs: Array<[string, string]> = [[s, r], [r, s], ...clauses(it.expected, it.lang).map((c) => [s, f(c)] as [string, string])];
    if (REF_FEATURES) {
      const set = refFile!.questions[refKeyOf(it)].set;
      pairs.push(...[it.expected, ...set.paraphrases, ...set.partials, ...set.wrongs].map((h) => [s, f(h)] as [string, string]));
    }
    const t = performance.now();
    await probe.score(pairs);
    ms.push(performance.now() - t);
    pairCounts.push(pairs.length);
  }
  ms.sort((a, b) => a - b);
  nliLatency = {
    n: ms.length,
    meanMs: ms.reduce((a, b) => a + b, 0) / ms.length,
    p50Ms: ms[Math.floor(ms.length / 2)],
    p95Ms: ms[Math.min(ms.length - 1, Math.floor(0.95 * ms.length))],
    meanPairs: pairCounts.reduce((a, b) => a + b, 0) / pairCounts.length,
  };
}

const dir = ensureDir(join(OUT, "arms", ARM));
writeJsonl(join(dir, "features.jsonl"), rows);
writeJsonl(join(dir, "synthetic.jsonl"), synthetic);
writeFileSync(
  join(dir, "meta.json"),
  JSON.stringify(
    {
      arm: ARM,
      featureNames: names,
      config: { dataset: process.env.BENCH_DATASET ?? "en", embed: EMBED, embedPrefix: EMBED_PREFIX || null, embedDtype: EMBED_DTYPE, embedMode: EMBED_MODE, transformersVersion: await transformersVersion(), nli: NLI_MODEL, refs: REFS, refModel: refFile?.model ?? null, refFeatures: REF_FEATURES, contrast: [...CONTRAST] },
      counts: { evalRows: rows.length, syntheticRows: synthetic.length, syntheticKinds: kinds },
      timing: { evalSeconds, nliLatency, machine: `${process.platform} ${process.arch}`, node: process.version },
      generated: new Date().toISOString(),
    },
    null,
    2,
  ),
);
console.log(`${ARM}: ${rows.length} rows x ${names.length} features, ${synthetic.length} synthetic rows ${JSON.stringify(kinds)} in ${evalSeconds.toFixed(1)}s` + (nliLatency ? `; NLI ${nliLatency.meanMs.toFixed(0)} ms/answer (${nliLatency.meanPairs.toFixed(1)} pairs, 1 thread)` : ""));
