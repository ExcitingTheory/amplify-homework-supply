import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../app/api/content-completion/route";

const { streamText } = vi.hoisted(() => ({
  streamText: vi.fn((_options: Record<string, unknown>) => ({
    toTextStreamResponse: () => new Response("A completion."),
  })),
}));

vi.mock("ai", () => ({ streamText }));
vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: () => () => "test-model",
}));
vi.mock("../../app/api/_shared/auth", () => ({
  requireAuth: async () => null,
}));
vi.mock("../../app/api/_shared/rateLimit", () => ({
  checkAiRateLimit: () => ({ allowed: true }),
  getClientKey: () => "test-client",
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("content completion generation contract", () => {
  it.each(["inline-completion", "block-suggestion", "prompted-completion"])(
    "bounds automatic generation without restricting explicit prompts (%s)",
    async (mode) => {
      vi.stubEnv("OPENAI_API_KEY", "test-key");
      const controller = new AbortController();
      const request = new Request("https://example.test/api/content-completion", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ prompt: "Continue the lesson", context: { mode } }),
      });
      const response = await POST(request);
      expect(await response.text()).toBe("A completion.");
      const options = streamText.mock.calls[0][0];
      expect(options.abortSignal).toBe(request.signal);
      expect(options.system).toContain("fenced yaml lesson block");
      if (mode === "prompted-completion") {
        expect(options.system).not.toContain("at most two sentences");
      } else {
        expect(options.system).toContain("at most two sentences OR one complete exercise");
      }
    },
  );
});
