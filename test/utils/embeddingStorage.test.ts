import { afterEach, describe, expect, it, vi } from "vitest";
import { embeddingKey } from "@/utils/embeddingKey";

const { uploadData, getCachedUrl } = vi.hoisted(() => ({
  uploadData: vi.fn(),
  getCachedUrl: vi.fn(),
}));

vi.mock("aws-amplify/storage", () => ({ uploadData }));
vi.mock("@/utils/getCachedUrl", () => ({ default: getCachedUrl }));

import { loadEmbedding, saveEmbedding } from "@/utils/embeddingStorage";

describe("embedding storage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["unit", "word", "question"] as const)(
    "loads and saves %s embeddings at the seed's private key",
    async (model) => {
      const path = embeddingKey("identity", model, "item");
      const data = {
        model: "test",
        dimensions: 2,
        generatedAt: 1,
        wordCount: 1,
        pages: [{ page: 0, embedding: [0.1, 0.2] }],
      };
      uploadData.mockReturnValue({ result: Promise.resolve({}) });
      getCachedUrl.mockResolvedValue("https://example.test/embedding");
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: true, json: async () => data }),
      );

      await saveEmbedding("identity", model, "item", data);
      await expect(loadEmbedding("identity", model, "item")).resolves.toEqual(data);
      expect(path).toBe(`private/identity/embeddings/${model}/item.json`);
      expect(uploadData).toHaveBeenLastCalledWith({
        path,
        data: JSON.stringify(data),
        options: { contentType: "application/json" },
      });
      expect(getCachedUrl).toHaveBeenLastCalledWith(path);
    },
  );
});
