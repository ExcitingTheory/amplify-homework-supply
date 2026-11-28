import { describe, expect, it } from "vitest";
import { contentTypeFor, hfPrefix, libKey, mergeManifest, parseArgs, SOURCES, sriFromHex } from "../../scripts/sync-models.mjs";

describe("sync-models", () => {
  it("serves each file type with a type the browser accepts", () => {
    expect(contentTypeFor("onnx/model_quantized.onnx")).toBe("application/octet-stream");
    expect(contentTypeFor("params_shard_0.bin")).toBe("application/octet-stream");
    // instantiateStreaming needs application/wasm.
    expect(contentTypeFor("ort-wasm-simd-threaded.jsep.wasm")).toBe("application/wasm");
    expect(contentTypeFor("ort-wasm-simd-threaded.jsep.mjs")).toBe("text/javascript");
    expect(contentTypeFor("mlc-chat-config.json")).toBe("application/json");
  });

  it("writes integrity hashes in the SRI form WebLLM checks", () => {
    const emptySha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    expect(sriFromHex(emptySha256)).toBe("sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=");
  });

  it("keeps the Hugging Face layout and pins every path to a revision", () => {
    expect(hfPrefix("Xenova/all-MiniLM-L6-v2", "abc123")).toBe("hf/Xenova/all-MiniLM-L6-v2/resolve/abc123/");
    expect(libKey({ commit: "c0ffee", path: "web-llm-models/v0_2_84/base/x-webgpu.wasm" })).toBe(
      "webllm-libs/c0ffee/v0_2_84/base/x-webgpu.wasm",
    );
    for (const source of Object.values(SOURCES) as any[]) {
      if (source.revision) expect(source.revision).toMatch(/^[0-9a-f]{40}$/);
      if (source.lib) expect(source.lib.commit).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it("parses options and rejects unknown ones", () => {
    expect(parseArgs([]).only).toEqual(["embedding", "onnx", "tutor"]);
    expect(parseArgs(["--only", "embedding,onnx", "--bucket", "b", "--profile", "p"])).toMatchObject({
      only: ["embedding", "onnx"],
      bucket: "b",
      profile: "p",
    });
    expect(() => parseArgs(["--only", "everything"])).toThrow(/--only/);
    expect(() => parseArgs(["--bucket"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--manifest-only", "--check"])).toThrow();
    expect(() => parseArgs(["--force"])).toThrow(/Unknown option/);
  });

  it("replaces only the sections that ran", () => {
    const merged = mergeManifest(
      { tutor: { revision: "old" }, onnx: { version: "1" } },
      { onnx: { version: "2" } },
    );
    expect(merged.tutor).toEqual({ revision: "old" });
    expect(merged.onnx).toEqual({ version: "2" });
    expect(Object.keys(merged)).toEqual(["note", "onnx", "tutor"]);
  });
});
