import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "@huggingface/transformers";

/**
 * transformers.js caches the models it downloads beside its own package by
 * default. On Amplify Hosting that is /var/task, which is read-only, so every
 * model load failed with "ENOENT: mkdir .../@huggingface/transformers/.cache"
 * (semantic search in the agent tools, generateEmbedding). Cache in /tmp.
 */
export function useWritableModelCache(): void {
  env.allowLocalModels = false;
  env.cacheDir = join(tmpdir(), "transformers-cache");
}
