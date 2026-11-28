import { describe, expect, it } from "vitest";
import { DEFAULT_CHAT_MODEL, resolveChatModel } from "./chatModel";

describe("resolveChatModel", () => {
  it.each(["gpt-4", "gpt-4-0613", "gpt-4-turbo", "gpt-4-32k", "gpt-3.5-turbo"])(
    "replaces the retired model %s with the default",
    (model) => {
      expect(resolveChatModel(model)).toBe(DEFAULT_CHAT_MODEL);
    },
  );

  it.each(["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-5", "o3"])(
    "keeps the current model %s",
    (model) => {
      expect(resolveChatModel(model)).toBe(model);
    },
  );

  it("uses the handler's fallback when no model or a retired one is given", () => {
    expect(resolveChatModel(undefined, "gpt-4o-mini")).toBe("gpt-4o-mini");
    expect(resolveChatModel("  ", "gpt-4o-mini")).toBe("gpt-4o-mini");
    expect(resolveChatModel("gpt-3.5-turbo", "gpt-4o-mini")).toBe("gpt-4o-mini");
  });
});
