import { afterEach, describe, expect, it, vi } from "vitest";

const streamText = vi.hoisted(() => vi.fn((_options: {
  system: string;
  messages: Array<{ role: string; content: string }>;
}) => ({
  async *toUIMessageStream() {},
})));

vi.mock("@ai-sdk/openai", () => ({ createOpenAI: () => () => "model" }));
vi.mock("ai", () => ({
  streamText,
  tool: (definition: unknown) => definition,
  convertToModelMessages: async () => [{ role: "user", content: "help" }],
}));

describe("Lambda chat context", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("sends context and memory as user data, not system instructions", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-api-key");
    const responseStream = { write: vi.fn(), end: vi.fn() };
    vi.stubGlobal("awslambda", {
      streamifyResponse: (handler: unknown) => handler,
      HttpResponseStream: { from: () => responseStream },
    });
    const { handler } = await import("../../../amplify/functions/chatStream/handler");
    await (handler as unknown as (event: unknown, stream: unknown, context: unknown) => Promise<void>)(
      {
        requestContext: {},
        body: JSON.stringify({
          messages: [{ role: "user", content: "help" }],
          context: { unit: { name: "distinct-unit-marker" }, studentMemory: "distinct-memory-marker" },
        }),
      },
      responseStream,
      {},
    );
    const args = streamText.mock.calls[0][0];
    expect(args.system).toContain("Nailed It Evaluation");
    expect(args.system).not.toContain("distinct-unit-marker");
    expect(args.system).not.toContain("distinct-memory-marker");
    expect(args.messages[0].role).toBe("user");
    expect(args.messages[0].content).toContain("distinct-unit-marker");
    expect(args.messages[0].content).toContain("distinct-memory-marker");
  });

  it("keeps Lambda completion context out of the system prompt", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-api-key");
    const responseStream = { write: vi.fn(), end: vi.fn() };
    vi.stubGlobal("awslambda", {
      streamifyResponse: (handler: unknown) => handler,
      HttpResponseStream: { from: () => responseStream },
    });
    const { handler } = await import("../../../amplify/functions/contentCompletionStream/handler");
    await (handler as unknown as (event: unknown, stream: unknown, context: unknown) => Promise<void>)(
      {
        requestContext: {},
        body: JSON.stringify({ prompt: "Continue", context: { unitName: "distinct-completion-marker" } }),
      },
      responseStream,
      {},
    );
    const args = streamText.mock.calls[0][0];
    expect(args.system).not.toContain("distinct-completion-marker");
    expect(args.messages[0].role).toBe("user");
    expect(args.messages[0].content).toContain("distinct-completion-marker");
  });
});
