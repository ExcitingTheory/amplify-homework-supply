/**
 * Where on-device model files come from.
 *
 * scripts/sync-models.mjs copies them from upstream (Hugging Face, the MLC
 * model-library repo and the transformers.js package) to our storage bucket
 * at pinned revisions, and modelManifest.json records exactly what it copied.
 * The CDN serves them under /models/, so a student's device never contacts a
 * third party to get a model.
 *
 * Without a CDN (NEXT_PUBLIC_CDN_DOMAIN unset, as in local development) the
 * on-device models are unavailable and callers fall back to the server or to
 * the heuristic grader. Nothing falls back to the upstream hosts.
 */

import manifest from "./modelManifest.json";

type FileEntry = { size: number; sha256: string };

interface TutorManifest {
  modelId: string;
  prefix: string;
  lib: { key: string; size: number; sha256: string };
  integrity: {
    config: string;
    model_lib: string;
    tokenizer: Record<string, string>;
  };
  totalBytes: number;
  files: Record<string, FileEntry>;
}

interface EmbeddingManifest {
  repo: string;
  revision: string;
  dtype: string;
  prefix: string;
  files: Record<string, FileEntry>;
}

interface OnnxManifest {
  version: string;
  prefix: string;
  files: Record<string, FileEntry>;
}

const models = manifest as unknown as {
  embedding: EmbeddingManifest;
  onnx: OnnxManifest;
  tutor: TutorManifest;
};

/** https://{cdn}/models, or null when there is no CDN to load from. */
export function modelsBaseUrl(): string | null {
  const domain = process.env.NEXT_PUBLIC_CDN_DOMAIN;
  return domain ? `https://${domain}/models` : null;
}

// ── Search embeddings (transformers.js) ─────────────────────────────────────

export const EMBEDDING_MODEL_ID = models.embedding.repo;

/** The minimal slice of transformers.js `env` this module configures. */
export interface TransformersEnv {
  version: string;
  allowLocalModels: boolean;
  allowRemoteModels: boolean;
  useBrowserCache: boolean;
  remoteHost: string;
  remotePathTemplate: string;
  backends: { onnx: { wasm?: { wasmPaths?: unknown } } };
}

/**
 * Point transformers.js at our copies. Returns the options to pass to
 * `pipeline()`, or throws when there is no CDN or the installed library is
 * not the version whose ONNX runtime we copied (run sync-models again).
 */
export function configureTransformers(env: TransformersEnv): {
  revision: string;
  dtype: string;
} {
  const base = modelsBaseUrl();
  if (!base) throw new Error("On-device models need NEXT_PUBLIC_CDN_DOMAIN");
  if (env.version !== models.onnx.version) {
    throw new Error(
      `transformers.js ${env.version} is installed but the CDN has the runtime for ${models.onnx.version}; run scripts/sync-models.mjs`,
    );
  }
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = true;
  // Same layout as Hugging Face: {model}/resolve/{revision}/{file}
  env.remoteHost = `${base}/hf/`;
  env.remotePathTemplate = "{model}/resolve/{revision}/";
  const wasm = (env.backends.onnx.wasm ??= {});
  wasm.wasmPaths = `${base}/${models.onnx.prefix}`;
  return { revision: models.embedding.revision, dtype: models.embedding.dtype };
}

// ── Offline tutor (WebLLM) ──────────────────────────────────────────────────

export const TUTOR_MODEL_ID = models.tutor.modelId;
export const TUTOR_MODEL_BYTES = models.tutor.totalBytes;

/** The parts of @mlc-ai/web-llm this module uses. */
export interface WebLlmModule {
  prebuiltAppConfig: { model_list: Array<Record<string, unknown> & { model_id: string }> };
}

/**
 * A WebLLM app config with one model: the tutor, loaded from our CDN, with
 * the config, tokenizer and compiled library checked against the hashes
 * recorded when they were copied. Null without a CDN.
 */
export function tutorAppConfig(webllm: WebLlmModule): Record<string, unknown> | null {
  const base = modelsBaseUrl();
  if (!base) return null;
  const prebuilt = webllm.prebuiltAppConfig;
  const record = prebuilt.model_list.find((m) => m.model_id === TUTOR_MODEL_ID);
  if (!record) {
    throw new Error(`The installed @mlc-ai/web-llm has no prebuilt ${TUTOR_MODEL_ID}`);
  }
  return {
    ...prebuilt,
    model_list: [
      {
        ...record,
        model: `${base}/${models.tutor.prefix}`,
        model_lib: `${base}/${models.tutor.lib.key}`,
        integrity: { ...models.tutor.integrity, onFailure: "error" },
      },
    ],
  };
}

async function loadWebLlm() {
  return import("@mlc-ai/web-llm");
}

/** True when the tutor model is fully downloaded on this device. */
export async function isTutorModelCached(): Promise<boolean> {
  try {
    const webllm = await loadWebLlm();
    const appConfig = tutorAppConfig(webllm as unknown as WebLlmModule);
    if (!appConfig) return false;
    return await webllm.hasModelInCache(TUTOR_MODEL_ID, appConfig as any);
  } catch {
    return false;
  }
}

/**
 * Create a WebLLM engine for the tutor. Downloads the model first when it is
 * not cached, so only call this after the student chose to download it, or
 * after isTutorModelCached() says it is already here.
 */
export async function createTutorEngine(
  onProgress?: (report: { progress: number; text?: string }) => void,
): Promise<any> {
  const webllm = await loadWebLlm();
  const appConfig = tutorAppConfig(webllm as unknown as WebLlmModule);
  if (!appConfig) throw new Error("The offline tutor needs NEXT_PUBLIC_CDN_DOMAIN");
  return webllm.CreateMLCEngine(TUTOR_MODEL_ID, {
    appConfig: appConfig as any,
    initProgressCallback: onProgress,
  });
}

/** Remove the tutor model's files from this device. */
export async function deleteTutorModel(): Promise<void> {
  const webllm = await loadWebLlm();
  const appConfig = tutorAppConfig(webllm as unknown as WebLlmModule);
  if (!appConfig) return;
  await webllm.deleteModelAllInfoInCache(TUTOR_MODEL_ID, appConfig as any);
}
