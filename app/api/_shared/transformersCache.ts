import { env } from "@huggingface/transformers";

/**
 * How the server loads transformers.js models.
 *
 * Each server instance loads a model once and keeps the pipeline in memory,
 * so a disk cache adds nothing. On Amplify Hosting it also broke loading:
 * the default cache folder (beside the package, under /var/task) is
 * read-only, and when it was moved to /tmp, overlapping first loads wrote a
 * corrupt copy ("Protobuf parsing failed").
 */
export function configureServerModelLoading(): void {
  env.allowLocalModels = false;
  env.useFSCache = false;
}

/**
 * Loads a pipeline once per server instance. Concurrent callers share the
 * same load, and a failed load is retried by the next caller.
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= load().catch((error) => {
      pending = null;
      throw error;
    });
    return pending;
  };
}
