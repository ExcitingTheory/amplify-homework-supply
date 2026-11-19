/**
 * Natural-language inference (entailment) scorer for the semantic grader.
 *
 * An NLI cross-encoder reads two texts together and says whether the first
 * implies the second (entailment), contradicts it, or neither (neutral).
 * Embedding cosine cannot see negation or swapped roles ("A turns into B"
 * vs "B turns into A" embed almost identically); a cross-encoder can.
 *
 * Isomorphic like embedder.ts: transformers.js runs it in Node
 * (onnxruntime-node) and in the browser (onnxruntime-web) with the same code.
 * Candidate models with ONNX weights on the Hugging Face hub:
 *   Xenova/nli-deberta-v3-xsmall    22M params, 87 MB quantized
 *   Xenova/nli-deberta-v3-small     44M params, 172 MB quantized
 */

export interface NliScores {
  entailment: number;
  neutral: number;
  contradiction: number;
}

export interface NliScorer {
  readonly id: string;
  /** Each pair is [premise, hypothesis]. Returns softmax probabilities per pair. */
  score(pairs: Array<[string, string]>): Promise<NliScores[]>;
}

const SEP = "\u0000";

/** Memoizes by exact pair. Reference-side pairs repeat across students. */
export class CachedNli implements NliScorer {
  readonly id: string;
  private cache = new Map<string, NliScores>();
  constructor(
    private inner: NliScorer,
    private maxEntries = 20000,
  ) {
    this.id = inner.id;
  }
  async score(pairs: Array<[string, string]>): Promise<NliScores[]> {
    const key = (p: [string, string]) => p[0] + SEP + p[1];
    const missing: Array<[string, string]> = [];
    const seen = new Set<string>();
    for (const p of pairs) {
      const k = key(p);
      if (!this.cache.has(k) && !seen.has(k)) {
        seen.add(k);
        missing.push(p);
      }
    }
    if (missing.length) {
      const scores = await this.inner.score(missing);
      missing.forEach((p, i) => this.cache.set(key(p), scores[i]));
      while (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value as string);
    }
    return pairs.map((p) => this.cache.get(key(p))!);
  }
  entries(): Array<[string, NliScores]> {
    return [...this.cache];
  }
  prime(entries: Array<[string, NliScores]>): void {
    for (const [k, v] of entries) this.cache.set(k, v);
  }
}

/** Maps a model's id2label onto the three NLI classes. Two-class models get neutral = -1 (absent). */
export function nliLabelIndex(id2label: Record<string, string>): { entailment: number; neutral: number; contradiction: number } {
  const idx = { entailment: -1, neutral: -1, contradiction: -1 };
  for (const [i, label] of Object.entries(id2label)) {
    const l = label.toLowerCase();
    if (l.startsWith("entail")) idx.entailment = Number(i);
    else if (l.startsWith("neutral")) idx.neutral = Number(i);
    else if (l.startsWith("contra")) idx.contradiction = Number(i);
    else if (l.startsWith("not_entail") || l.startsWith("non_entail") || l.startsWith("not entail")) idx.neutral = Number(i);
  }
  if (idx.entailment < 0) throw new Error(`NLI model has no entailment label: ${JSON.stringify(id2label)}`);
  return idx;
}

export function softmaxRow(logits: ArrayLike<number>, offset: number, n: number): number[] {
  let max = -Infinity;
  for (let j = 0; j < n; j++) max = Math.max(max, logits[offset + j]);
  const exps = Array.from({ length: n }, (_, j) => Math.exp(logits[offset + j] - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

/** transformers.js implementation (AutoModelForSequenceClassification). */
export async function createTransformersNli(opts: {
  modelId?: string;
  dtype?: "fp32" | "q8";
  localModelPath?: string;
  allowRemoteModels?: boolean;
  sessionOptions?: Record<string, unknown>;
  maxLength?: number;
  batchSize?: number;
}): Promise<NliScorer> {
  const { AutoTokenizer, AutoModelForSequenceClassification, env } = await import("@huggingface/transformers");
  if (opts.localModelPath) env.localModelPath = opts.localModelPath;
  if (opts.allowRemoteModels !== undefined) env.allowRemoteModels = opts.allowRemoteModels;
  const modelId = opts.modelId ?? "Xenova/nli-deberta-v3-xsmall";
  const dtype = opts.dtype ?? "q8";
  const tokenizer = await AutoTokenizer.from_pretrained(modelId);
  const model = await AutoModelForSequenceClassification.from_pretrained(modelId, {
    dtype,
    ...(opts.sessionOptions ? { session_options: opts.sessionOptions } : {}),
  } as any);
  const idx = nliLabelIndex((model as any).config.id2label);
  const maxLength = opts.maxLength ?? 256;
  const batchSize = opts.batchSize ?? 16;
  return {
    id: `${modelId}@${dtype}`,
    async score(pairs) {
      const out: NliScores[] = [];
      for (let b = 0; b < pairs.length; b += batchSize) {
        const batch = pairs.slice(b, b + batchSize);
        const inputs = (tokenizer as any)(
          batch.map((p) => p[0] || " "),
          { text_pair: batch.map((p) => p[1] || " "), padding: true, truncation: true, max_length: maxLength },
        );
        const { logits } = await (model as any)(inputs);
        const n = logits.dims[logits.dims.length - 1];
        const data = logits.data as Float32Array;
        batch.forEach((_, i) => {
          const p = softmaxRow(data, i * n, n);
          out.push({
            entailment: p[idx.entailment],
            neutral: idx.neutral >= 0 ? p[idx.neutral] : 0,
            contradiction: idx.contradiction >= 0 ? p[idx.contradiction] : 0,
          });
        });
      }
      return out;
    },
  };
}
