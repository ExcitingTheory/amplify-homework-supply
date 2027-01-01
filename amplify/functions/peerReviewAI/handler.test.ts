import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ graphql: vi.fn(), readPublished: vi.fn() }));
vi.mock("aws-amplify", () => ({ Amplify: { configure: vi.fn() } }));
vi.mock("aws-amplify/data", () => ({ generateClient: () => ({ graphql: mocks.graphql }) }));
vi.mock("../shared/notificationUtils", () => ({ createNotification: vi.fn() }));
vi.mock("../shared/unitContent", () => ({
  readPublishedUnitContent: mocks.readPublished,
  summarizeUnitText: () => "",
}));

import { handler } from "./handler";

const room = {
  id: "room-1", gradeId: "grade-1", ownerId: "owner-sub",
  status: "OPEN", invitedUserIds: ["peer-sub"], _version: 2,
};
const grade = {
  id: "grade-1", unitID: "unit-1", owner: "owner-sub::owner",
  reviewRoomId: "room-1", reviewerIds: ["peer-sub"],
};

describe("peer review AI handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.graphql.mockImplementation(async ({ query }: { query: string }) => {
      if (query.includes("query GetHomeworkRoom")) return { data: { getHomeworkRoom: room } };
      if (query.includes("query GetGrade")) return { data: { getGrade: grade } };
      if (query.includes("query GetUnit")) return { data: { getUnit: {} } };
      throw new Error("Unexpected GraphQL operation");
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("denies outsiders before loading context or calling the model", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(handler({
        info: { fieldName: "handleAIMention" },
        arguments: { roomId: "room-1", message: "Help" },
        identity: { sub: "outsider" },
      }, {} as never, vi.fn())).rejects.toThrow("Unauthorized");
      expect(mocks.graphql).toHaveBeenCalledTimes(2);
      expect(mocks.readPublished).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("denies a reviewer closing the owner's room", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(handler({
        fieldName: "generateReviewSummary",
        arguments: { roomId: "room-1", chatLog: "Feedback" },
        identity: { sub: "peer-sub" },
      }, {} as never, vi.fn())).rejects.toThrow("Unauthorized");
      expect(mocks.graphql).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
    }
  });

  it("allows an invited peer without fetching the student's private learning memory", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "Advice" } }] }),
    });
    vi.stubGlobal("fetch", fetch);
    mocks.readPublished.mockResolvedValue(null);
    await expect(handler({
      fieldName: "handleAIMention",
      arguments: { roomId: "room-1", message: "Help" },
      identity: { sub: "peer-sub" },
    }, {} as never, vi.fn())).resolves.toMatchObject({ response: "Advice" });
    expect(mocks.graphql).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses a version guard when the owner closes a room", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "Summary" } }] }),
    }));
    mocks.graphql.mockImplementation(async ({ query }: { query: string }) => {
      if (query.includes("query GetHomeworkRoom")) return { data: { getHomeworkRoom: room } };
      if (query.includes("query GetGrade")) return { data: { getGrade: grade } };
      if (query.includes("mutation UpdateHomeworkRoom")) return { data: { updateHomeworkRoom: { id: room.id } } };
      throw new Error("Unexpected GraphQL operation");
    });
    await expect(handler({
      fieldName: "generateReviewSummary",
      arguments: { roomId: "room-1", chatLog: "Feedback" },
      identity: { sub: "owner-sub", username: "owner" },
    }, {} as never, vi.fn())).resolves.toMatchObject({ summary: "Summary" });
    expect(mocks.graphql).toHaveBeenLastCalledWith(expect.objectContaining({
      variables: expect.objectContaining({
        condition: { _version: { eq: 2 } },
        input: expect.objectContaining({ id: "room-1", _version: 3 }),
      }),
    }));
  });
});
