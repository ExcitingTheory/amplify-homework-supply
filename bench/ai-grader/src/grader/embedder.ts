/**
 * Sentence embedder abstraction. The production app already runs
 * Xenova/all-MiniLM-L6-v2 (q8) in the browser (src/offline/LocalEmbeddingModel.ts)
 * and in Lambda (amplify/functions/embeddings). The grader reuses that model,
 * so there is no new download for students.
 */
export interface Embedder {
  readonly id: string;
  embed(texts: string[]): Promise<Float32Array[]>;
}

/** Memoizes by exact text. Reference answers repeat across students, so this matters. */
export class CachedEmbedder implements Embedder {
  readonly id: string;
  private cache = new Map<string, Float32Array>();
  constructor(
    private inner: Embedder,
    private maxEntries = 5000,
  ) {
    this.id = inner.id;
  }
  async embed(texts: string[]): Promise<Float32Array[]> {
    const missing = [...new Set(texts.filter((t) => !this.cache.has(t)))];
    if (missing.length) {
      const vecs = await this.inner.embed(missing);
      missing.forEach((t, i) => this.cache.set(t, vecs[i]));
      while (this.cache.size > this.maxEntries) {
        const first = this.cache.keys().next().value as string;
        this.cache.delete(first);
      }
    }
    return texts.map((t) => this.cache.get(t)!);
  }
  /** Seed with precomputed vectors (e.g. reference embeddings saved with the question). */
  prime(entries: Array<[string, Float32Array]>): void {
    for (const [t, v] of entries) this.cache.set(t, v);
  }
}

/**
 * transformers.js implementation. Works in Node (onnxruntime-node) and the
 * browser (onnxruntime-web) with the same code.
 */
export async function createTransformersEmbedder(opts: {
  modelId?: string;
  dtype?: "fp32" | "q8" | "q4" | "fp16";
  localModelPath?: string;
  allowRemoteModels?: boolean;
  /** e.g. { intraOpNumThreads: 1 } to mimic a ~1 vCPU Lambda when benchmarking. */
  sessionOptions?: Record<string, unknown>;
  /** Task prefix some models expect, e.g. EmbeddingGemma's "task: sentence similarity | query: ". */
  prefix?: string;
  /**
   * "pooled" (default): feature-extraction pipeline, mean pooling, L2 norm (MiniLM-style models).
   * "sentence_embedding": the model's own pooled output (EmbeddingGemma exports its projection layers
   * and returns `sentence_embedding`), L2-normalized here.
   */
  mode?: "pooled" | "sentence_embedding";
}): Promise<Embedder> {
  const tf = await import("@huggingface/transformers");
  const { pipeline, env } = tf;
  if (opts.localModelPath) env.localModelPath = opts.localModelPath;
  if (opts.allowRemoteModels !== undefined) env.allowRemoteModels = opts.allowRemoteModels;
  const modelId = opts.modelId ?? "Xenova/all-MiniLM-L6-v2";
  const dtype = opts.dtype ?? "q8";
  const prefix = opts.prefix ?? "";
  if (opts.mode === "sentence_embedding") {
    const tokenizer: any = await (tf as any).AutoTokenizer.from_pretrained(modelId);
    const model: any = await (tf as any).AutoModel.from_pretrained(modelId, {
      dtype,
      ...(opts.sessionOptions ? { session_options: opts.sessionOptions } : {}),
    });
    return {
      id: `${modelId}@${dtype}${prefix ? "+prefix" : ""}`,
      async embed(texts: string[]): Promise<Float32Array[]> {
        if (texts.length === 0) return [];
        const out: Float32Array[] = [];
        for (let b = 0; b < texts.length; b += 16) {
          const batch = texts.slice(b, b + 16).map((t) => prefix + t);
          const inputs = tokenizer(batch, { padding: true, truncation: true, max_length: 512 });
          const res = await model(inputs);
          const emb = res.sentence_embedding ?? res.last_hidden_state;
          if (!res.sentence_embedding) throw new Error(`${modelId} has no sentence_embedding output; use mode "pooled"`);
          const dims = emb.dims[emb.dims.length - 1];
          const data = emb.data as Float32Array;
          batch.forEach((_, i) => {
            const v = data.slice(i * dims, (i + 1) * dims);
            const n = Math.hypot(...v) || 1;
            out.push(v.map((x) => x / n));
          });
        }
        return out;
      },
    };
  }
  const extractor = await pipeline("feature-extraction", modelId, {
    dtype,
    ...(opts.sessionOptions ? { session_options: opts.sessionOptions } : {}),
  } as Parameters<typeof pipeline>[2]);
  return {
    id: `${modelId}@${dtype}${prefix ? `+prefix` : ""}`,
    async embed(texts: string[]): Promise<Float32Array[]> {
      if (texts.length === 0) return [];
      const out = await extractor(prefix ? texts.map((t) => prefix + t) : texts, { pooling: "mean", normalize: true });
      const dims = out.dims[out.dims.length - 1];
      const data = out.data as Float32Array;
      return texts.map((_, i) => data.slice(i * dims, (i + 1) * dims));
    },
  };
}
