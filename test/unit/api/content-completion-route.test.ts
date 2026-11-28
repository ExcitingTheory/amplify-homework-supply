import { afterEach, describe, expect, it, vi } from "vitest";

const streamText = vi.hoisted(() => vi.fn((_options: {
  system: string;
  messages: Array<{ role: string; content: string }>;
}) => ({
  toTextStreamResponse: () => new Response("completion"),
})));

vi.mock("ai", () => ({ streamText, tool: (definition: unknown) => definition }));
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: () => () => "model" }));
vi.mock("../../../app/api/_shared/auth", () => ({ requireAuth: async () => null }));
vi.mock("../../../app/api/_shared/rateLimit", () => ({
  checkAiRateLimit: () => ({ allowed: true }),
  getClientKey: () => "test",
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));

import { POST } from "../../../app/api/content-completion/route";
import { POST as suggestBlocks } from "../../../app/api/suggest-blocks/route";

describe("content completion context", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("sends course data as user content rather than system instructions", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test");
    const response = await POST(new Request("http://localhost/api/content-completion", {
      method: "POST",
      body: JSON.stringify({
        prompt: "Continue the lesson",
        context: {
          mode: "block-suggestion",
          unit: { name: "distinct-unit-marker" },
          resources: { vocabulary: [{ ref: "w1", phrase: "distinct-word-marker" }] },
        },
      }),
    }));

    expect(response.status).toBe(200);
    const args = streamText.mock.calls[0][0];
    expect(args.system).toContain("Suggest the next complete");
    expect(args.system).not.toContain("distinct-unit-marker");
    expect(args.system).not.toContain("distinct-word-marker");
    expect(args.messages[0]).toMatchObject({ role: "user" });
    expect(args.messages[0].content).toContain("distinct-unit-marker");
    expect(args.messages[0].content).toContain("distinct-word-marker");
    expect(args.messages[1]).toMatchObject({ role: "user", content: "Continue the lesson" });
  });

  it("keeps the suggest-blocks outline out of the system prompt", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test");
    const response = await suggestBlocks(new Request("http://localhost/api/suggest-blocks", {
      method: "POST",
      body: JSON.stringify({
        unitStructure: { heading: "Lesson" },
        courseOutline: [{ name: "distinct-outline-marker", number: 1 }],
      }),
    }));
    expect(response.status).toBe(200);
    const args = streamText.mock.calls[0][0];
    expect(args.system).not.toContain("distinct-outline-marker");
    expect(args.messages[0].content).toContain("distinct-outline-marker");
  });
});
