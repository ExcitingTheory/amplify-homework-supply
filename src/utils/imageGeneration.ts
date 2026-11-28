/**
 * Image generation settings shared by the generateImage Server Action and the
 * openai Lambda.
 *
 * OpenAI removed dall-e-2 and dall-e-3 from the API on May 12, 2026. Requests
 * that still name them now fail ("400 Unknown parameter: 'response_format'"),
 * so those names map to the GPT image model OpenAI recommends instead. GPT
 * image models return base64 image data and reject response_format, and they
 * have no 1792-pixel sizes.
 * https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst
 */
export const IMAGE_MODEL = "gpt-image-2.5-sunburst";

const GPT_IMAGE_SIZE: Record<string, string> = {
  "1792x1024": "1536x1024",
  "1024x1792": "1024x1536",
};

export function resolveImageModel(model?: string | null): string {
  const name = model?.trim() ?? "";
  return name && !/^dall-e/i.test(name) ? name : IMAGE_MODEL;
}

export function resolveImageSize(size?: string | null): string {
  if (!size) return "1024x1024";
  return GPT_IMAGE_SIZE[size] ?? size;
}

/** The request body for POST /v1/images/generations, one image. */
export function imageGenerationRequest(params: {
  prompt: string;
  model?: string | null;
  size?: string | null;
}) {
  return {
    model: resolveImageModel(params.model),
    prompt: params.prompt,
    size: resolveImageSize(params.size),
    n: 1,
  };
}
