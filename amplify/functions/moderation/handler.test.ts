import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "aws-lambda";

const { graphql, moderate, transcribe } = vi.hoisted(() => ({
  graphql: vi.fn(),
  moderate: vi.fn(),
  transcribe: vi.fn(),
}));

vi.mock("aws-amplify", () => ({
  Amplify: { configure: vi.fn() },
}));
vi.mock("aws-amplify/data", () => ({
  generateClient: () => ({ graphql }),
}));
vi.mock("@aws-sdk/credential-providers", () => ({
  fromNodeProviderChain: () => vi.fn(),
}));
vi.mock("openai", () => ({
  default: class {
    moderations = { create: moderate };
    audio = { transcriptions: { create: transcribe } };
  },
}));

import { handler } from "./handler";

const context: Context = {
  callbackWaitsForEmptyEventLoop: false,
  functionName: "moderation",
  functionVersion: "1",
  invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789012:function:moderation",
  memoryLimitInMB: "512",
  awsRequestId: "request-1",
  logGroupName: "moderation",
  logStreamName: "test",
  getRemainingTimeInMillis: () => 60000,
  done: vi.fn(),
  fail: vi.fn(),
  succeed: vi.fn(),
};

function invoke(
  fieldName: string,
  input: Record<string, string>,
  groups: string[] = [],
) {
  return handler(
    {
      info: { fieldName },
      arguments: { modelName: "File", recordId: "file-1", ...input },
      identity: {
        sub: "user-1",
        username: "test-user",
        claims: { "cognito:groups": groups },
      },
    },
    context,
    vi.fn(),
  );
}

describe("File moderation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    graphql.mockResolvedValueOnce({
      data: { getFile: { id: "file-1", owner: "user-1::test-user", _version: 7 } },
    }).mockResolvedValue({ data: { updateFile: { id: "file-1" } } });
    moderate.mockResolvedValue({
      model: "omni-moderation-latest",
      results: [{
        flagged: true,
        categories: { violence: true },
        category_scores: { violence: 0.9 },
      }],
    });
    transcribe.mockResolvedValue({ text: "transcribed content" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", {
      headers: { "Content-Type": "audio/mpeg" },
    })));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each<[string, Record<string, string>]>([
    ["moderateContent", { content: "file text" }],
    ["moderateImage", { imageUrl: "https://example.com/image.png" }],
    ["moderateAudio", { audioUrl: "https://example.com/audio.mp3" }],
  ])("persists %s results to File using the current version", async (operation, input) => {
    await expect(invoke(operation, input)).resolves.toMatchObject({ flagged: true });

    expect(graphql.mock.calls[0][0].query).toContain("getFile");
    expect(graphql.mock.calls[1][0]).toMatchObject({
      query: expect.stringContaining("updateFile"),
      variables: {
        input: {
          id: "file-1",
          _version: 7,
          moderation: {
            status: "flagged",
            checkedAt: expect.any(String),
            flags: JSON.stringify({
              categories: { violence: true },
              categoryScores: { violence: 0.9 },
              model: "omni-moderation-latest",
            }),
          },
        },
      },
    });
  });

  it("clears previous flags when a file passes moderation", async () => {
    moderate.mockResolvedValueOnce({
      results: [{ flagged: false, categories: {}, category_scores: {} }],
    });
    await invoke("moderateContent", { content: "file text" });

    expect(graphql.mock.calls[1][0].variables.input.moderation).toMatchObject({
      status: "approved",
      flags: null,
    });
  });

  it("does not allow a learner to write moderation on another owner's file", async () => {
    graphql.mockReset().mockResolvedValueOnce({
      data: { getFile: { id: "file-1", owner: "another-user", _version: 7 } },
    });
    await expect(invoke("moderateContent", { content: "file text" }, ["Learners"]))
      .rejects.toThrow("Unauthorized");
    expect(graphql).toHaveBeenCalledOnce();
  });

  it.each(["Admins", "Instructors"])("allows %s to moderate another owner's file", async (group) => {
    graphql.mockReset().mockResolvedValueOnce({
      data: { getFile: { id: "file-1", owner: "another-user", _version: 7 } },
    }).mockResolvedValue({ data: { updateFile: { id: "file-1" } } });

    await expect(invoke("moderateContent", { content: "file text" }, [group]))
      .resolves.toMatchObject({ flagged: true });
    expect(graphql).toHaveBeenCalledTimes(2);
  });

  it("reports failed persistence instead of returning a successful moderation", async () => {
    graphql.mockReset().mockResolvedValueOnce({
      data: { getFile: { id: "file-1", owner: "user-1", _version: 7 } },
    }).mockResolvedValueOnce({ errors: [{ message: "Write failed" }] });

    await expect(invoke("moderateContent", { content: "file text" }))
      .rejects.toThrow("Failed to persist moderation to File");
  });

  it.each([429, 500])("does not approve a file when OpenAI returns %s", async (status) => {
    moderate.mockRejectedValueOnce(Object.assign(new Error("Service unavailable"), { status }));

    await expect(invoke("moderateContent", { content: "file text" }))
      .rejects.toThrow("Service unavailable");
    expect(graphql).not.toHaveBeenCalled();
  });
});
