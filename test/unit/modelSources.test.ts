import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../../src/offline/modelManifest.json";
import {
  configureTransformers,
  modelsBaseUrl,
  tutorAppConfig,
  TUTOR_MODEL_ID,
  type TransformersEnv,
} from "../../src/offline/modelSources";

const CDN = "d111111abcdef8.cloudfront.net";

function transformersEnv(version = manifest.onnx.version): TransformersEnv {
  return {
    version,
    allowLocalModels: true,
    allowRemoteModels: false,
    useBrowserCache: false,
    remoteHost: "https://huggingface.co/",
    remotePathTemplate: "{model}/resolve/{revision}/",
    backends: { onnx: { wasm: {} } },
  };
}

const prebuilt = {
  use_web_worker: true,
  model_list: [
    { model_id: "Other-Model", model: "https://huggingface.co/x/y", model_lib: "https://raw.githubusercontent.com/x.wasm" },
    {
      model_id: TUTOR_MODEL_ID,
      model: `https://huggingface.co/mlc-ai/${TUTOR_MODEL_ID}`,
      model_lib: "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/x.wasm",
      vram_required_MB: 3672.07,
      overrides: { context_window_size: 4096 },
    },
  ],
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("modelSources", () => {
  it("has no model source without a CDN", () => {
    vi.stubEnv("NEXT_PUBLIC_CDN_DOMAIN", "");
    expect(modelsBaseUrl()).toBeNull();
    expect(() => configureTransformers(transformersEnv())).toThrow(/NEXT_PUBLIC_CDN_DOMAIN/);
    expect(tutorAppConfig({ prebuiltAppConfig: prebuilt })).toBeNull();
  });

  it("points transformers.js at the pinned copy on the CDN", () => {
    vi.stubEnv("NEXT_PUBLIC_CDN_DOMAIN", CDN);
    const env = transformersEnv();

    const options = configureTransformers(env);

    expect(options).toEqual({ revision: manifest.embedding.revision, dtype: "q8" });
    expect(env.allowLocalModels).toBe(false);
    expect(env.allowRemoteModels).toBe(true);
    expect(env.remoteHost).toBe(`https://${CDN}/models/hf/`);
    // The default Hugging Face layout, so the manifest prefix lines up.
    expect(`${env.remoteHost}${manifest.embedding.repo}/resolve/${options.revision}/`).toBe(
      `https://${CDN}/models/${manifest.embedding.prefix}`,
    );
    expect(env.backends.onnx.wasm?.wasmPaths).toBe(`https://${CDN}/models/${manifest.onnx.prefix}`);
  });

  it("refuses a transformers.js version whose runtime was not copied", () => {
    vi.stubEnv("NEXT_PUBLIC_CDN_DOMAIN", CDN);
    expect(() => configureTransformers(transformersEnv("0.0.1"))).toThrow(/sync-models/);
  });

  it("builds a WebLLM config with only the tutor, from the CDN, with integrity checks", () => {
    vi.stubEnv("NEXT_PUBLIC_CDN_DOMAIN", CDN);

    const config = tutorAppConfig({ prebuiltAppConfig: prebuilt }) as any;

    expect(config.use_web_worker).toBe(true);
    expect(config.model_list).toHaveLength(1);
    const [record] = config.model_list;
    expect(record.model_id).toBe(TUTOR_MODEL_ID);
    expect(record.model).toBe(`https://${CDN}/models/${manifest.tutor.prefix}`);
    expect(record.model_lib).toBe(`https://${CDN}/models/${manifest.tutor.lib.key}`);
    expect(record.vram_required_MB).toBe(3672.07);
    expect(record.overrides).toEqual({ context_window_size: 4096 });
    expect(record.integrity).toEqual({ ...manifest.tutor.integrity, onFailure: "error" });
    // WebLLM keeps a model URL as is only when it already has /resolve/<rev>/.
    expect(record.model).toMatch(/.+\/resolve\/.+\/$/);
  });

  it("fails loudly when the installed WebLLM has no prebuilt tutor", () => {
    vi.stubEnv("NEXT_PUBLIC_CDN_DOMAIN", CDN);
    expect(() =>
      tutorAppConfig({ prebuiltAppConfig: { model_list: [prebuilt.model_list[0]] } }),
    ).toThrow(TUTOR_MODEL_ID);
  });

  it("records hashes for everything it loads", () => {
    for (const section of [manifest.embedding, manifest.onnx, manifest.tutor]) {
      for (const entry of Object.values(section.files) as Array<{ size: number; sha256: string }>) {
        expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(entry.size).toBeGreaterThan(0);
      }
    }
    expect(manifest.tutor.integrity.model_lib).toMatch(/^sha256-[A-Za-z0-9+/]+=*$/);
  });
});
