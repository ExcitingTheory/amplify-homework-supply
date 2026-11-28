/**
 * Chat model names the Lambdas pass to OpenAI.
 *
 * OpenAI has retired gpt-3.5-turbo and the original gpt-4 family (gpt-4,
 * gpt-4-turbo, gpt-4-0613 and so on): requests for them now fail with
 * "404 The model ... has been deprecated". Callers and saved settings still
 * send those names, so they get the handler's default model instead of an
 * error. Any other name (gpt-4o, gpt-4.1, gpt-5, o-series) passes through.
 */
export const DEFAULT_CHAT_MODEL = "gpt-4o";

const RETIRED_CHAT_MODEL = /^(gpt-3\.5|gpt-4(-|$))/;

export function resolveChatModel(
  model: unknown,
  fallback: string = DEFAULT_CHAT_MODEL,
): string {
  const name = typeof model === "string" ? model.trim() : "";
  return name && !RETIRED_CHAT_MODEL.test(name) ? name : fallback;
}
