/** Shared helpers for benchmark scripts (Node only). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CachedEmbedder, createTransformersEmbedder, type Embedder } from "../src/grader/embedder";
import type { Lexicon } from "../src/grader/spelling";
import type { GradeRequest, VocabEntry, Verdict } from "../src/grader/types";
import type { GroundTruthItem } from "./build-dataset";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** BENCH_OUT lets a test run write somewhere other than the committed out/ folder. */
export const OUT = process.env.BENCH_OUT ?? join(ROOT, "out");
export type { GroundTruthItem };

export function ensureDir(p: string): string {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
  return p;
}

const readItems = (rel: string): GroundTruthItem[] =>
  readFileSync(join(ROOT, rel), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

/** The hand-written ground truth (English plus Japanese word recall and one Japanese criteria question). */
export function loadEnglishDataset(): GroundTruthItem[] {
  return readItems("data/ground-truth.jsonl");
}

/**
 * The dataset a script runs on. BENCH_DATASET=ml selects the translated multilingual set
 * (data/multilingual/ground-truth-ml.jsonl, from scripts/translate-dataset.ts); pair it with
 * BENCH_OUT=out/ml so its results stay apart from the English ones.
 */
export function loadDataset(): GroundTruthItem[] {
  return process.env.BENCH_DATASET === "ml" ? readItems("data/multilingual/ground-truth-ml.jsonl") : loadEnglishDataset();
}

/** Answer-key lookup key: the question for English items, question@language for translated ones. */
export const refKeyOf = (it: Pick<GroundTruthItem, "groupId" | "refKey">) => it.refKey ?? it.groupId;

export interface Unit {
  id: string;
  language: "en" | "ja";
  words: VocabEntry[];
}
export function loadUnits(): Map<string, Unit> {
  const units: Unit[] = JSON.parse(readFileSync(join(ROOT, "data/units.json"), "utf8"));
  return new Map(units.map((u) => [u.id, u]));
}

export function loadLexicon(): Lexicon {
  const words = new Set(readFileSync(join(ROOT, "src/grader/lexicon/en-scowl60.txt"), "utf8").split("\n").filter(Boolean));
  return { has: (w: string) => words.has(w.toLowerCase()) };
}

export function toRequest(item: GroundTruthItem, units: Map<string, Unit>): GradeRequest {
  const req: GradeRequest = {
    type: item.type,
    lang: item.lang,
    studentAnswer: item.studentAnswer,
    expected: item.expected,
    prompt: item.prompt,
    criteria: item.criteria,
  };
  if (item.type === "word") {
    const unit = units.get(item.unit)!;
    req.target = unit.words.find((w) => w.id === item.targetId)!;
    req.unitWords = unit.words;
  }
  return req;
}

export const DEFAULT_EMBED_MODEL = "Xenova/all-MiniLM-L6-v2";
/** File-system-safe model name for cache files ("Xenova/nli-deberta-v3-xsmall" -> "Xenova__nli-deberta-v3-xsmall"). */
export const modelSlug = (modelId: string) => modelId.replace(/[^A-Za-z0-9._-]+/g, "__");

/**
 * Bench embedder. Production loads Xenova/all-MiniLM-L6-v2 (q8) from the HF hub;
 * when the weights are under models/ they are read from there (no hub access needed).
 * Other model ids (the multilingual arm) download from the hub on first use.
 * Embeddings are cached on disk keyed by text so reruns are fast.
 */
export async function createBenchEmbedder(
  dtype: "q8" | "fp32" | "q4" | "fp16" = "q8",
  modelId = DEFAULT_EMBED_MODEL,
  prefix = "",
  mode: "pooled" | "sentence_embedding" = "pooled",
): Promise<CachedEmbedder & { flush(): void }> {
  const localModelPath = join(ROOT, "models") + "/";
  const hasLocal = existsSync(join(localModelPath, modelId, "config.json"));
  const inner = await createTransformersEmbedder({
    modelId,
    dtype,
    localModelPath: hasLocal ? localModelPath : undefined,
    allowRemoteModels: !hasLocal,
    prefix,
    mode,
  });
  // The default model keeps its original cache file name so existing caches stay valid.
  const prefixTag = prefix ? `-p${[...prefix].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261).toString(16)}` : "";
  const cacheName = modelId === DEFAULT_EMBED_MODEL && !prefix ? `embeddings-${dtype}.json` : `embeddings-${modelSlug(modelId)}-${dtype}${prefixTag}${mode === "sentence_embedding" ? "-se" : ""}.json`;
  const cachePath = join(ensureDir(join(ROOT, "data/cache")), cacheName);
  const disk: Record<string, number[]> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  const counting: Embedder = {
    id: inner.id,
    async embed(texts) {
      const vecs = await inner.embed(texts);
      texts.forEach((t, i) => (disk[t] = Array.from(vecs[i]).map((v) => Math.round(v * 1e6) / 1e6)));
      return vecs;
    },
  };
  const cached = new CachedEmbedder(counting, 1e9);
  cached.prime(Object.entries(disk).map(([t, v]) => [t, Float32Array.from(v)]));
  return Object.assign(cached, { flush: () => writeFileSync(cachePath, JSON.stringify(disk)) });
}

export function writeJsonl(path: string, rows: unknown[]): void {
  ensureDir(dirname(path));
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}
export function readJsonl<T = any>(path: string): T[] {
  return readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

export interface Prediction {
  id: string;
  arm: string;
  verdict: Verdict;
  score: number;
  confidence?: number;
  needsReview?: boolean;
  feedback?: string;
  latencyMs?: number;
  usage?: { inputTokens: number; outputTokens: number; model: string; reasoningTokens?: number };
  fold?: number;
  extra?: Record<string, unknown>;
}

function fnv(s: string): number {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic grouped K-fold. A group (one word or one question) always lands in
 * a single fold. Within each exercise type, groups are shuffled by hash and dealt
 * round-robin so folds are balanced.
 */
export function assignFolds(items: GroundTruthItem[], k = 5): Map<string, number> {
  const folds = new Map<string, number>();
  const byType = new Map<string, string[]>();
  for (const it of items) {
    const g = byType.get(it.type) ?? [];
    if (!g.includes(it.groupId)) g.push(it.groupId);
    byType.set(it.type, g);
  }
  for (const groups of byType.values()) {
    groups.sort((a, b) => fnv(a) - fnv(b)).forEach((g, i) => folds.set(g, i % k));
  }
  return folds;
}
