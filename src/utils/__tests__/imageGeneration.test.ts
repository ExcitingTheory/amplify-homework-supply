import { describe, expect, it } from "vitest";
import {
  IMAGE_MODEL,
  imageGenerationRequest,
  resolveImageModel,
  resolveImageSize,
} from "../imageGeneration";

describe("image generation settings", () => {
  it.each([undefined, null, "", "dall-e-3", "dall-e-2"])(
    "uses the current GPT image model for %s",
    (model) => {
      expect(resolveImageModel(model)).toBe(IMAGE_MODEL);
    },
  );

  it("keeps a GPT image model the caller names", () => {
    expect(resolveImageModel("gpt-image-1.5")).toBe("gpt-image-1.5");
  });

  it("maps DALL·E's wide and tall sizes to GPT image sizes", () => {
    expect(resolveImageSize("1792x1024")).toBe("1536x1024");
    expect(resolveImageSize("1024x1792")).toBe("1024x1536");
    expect(resolveImageSize("1024x1024")).toBe("1024x1024");
    expect(resolveImageSize(undefined)).toBe("1024x1024");
  });

  it("builds a request without response_format, which GPT image models reject", () => {
    expect(
      imageGenerationRequest({ prompt: "A cat", model: "dall-e-3", size: "1792x1024" }),
    ).toEqual({ model: IMAGE_MODEL, prompt: "A cat", size: "1536x1024", n: 1 });
  });
});
