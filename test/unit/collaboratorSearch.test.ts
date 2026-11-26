/**
 * searchInstructors returns instructors' names and emails, so it must only
 * answer signed-in instructors and admins, and take "who am I" from the
 * session rather than the arguments.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetchAuthSession, mockSend } = vi.hoisted(() => ({
  mockFetchAuthSession: vi.fn(),
  mockSend: vi.fn(),
}));

vi.mock("@/utils/amplifyServerUtils", () => ({
  runWithAmplifyServerContext: vi.fn(
    async ({ operation }: { operation: (ctx: object) => Promise<unknown> }) =>
      operation({}),
  ),
}));
vi.mock("aws-amplify/auth/server", () => ({
  fetchAuthSession: (...args: unknown[]) => mockFetchAuthSession(...args),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn(() => ({})) }));
vi.mock("@/utils/amplifyServerClient", () => ({ getServerClient: vi.fn(() => ({})) }));
vi.mock("@aws-sdk/client-cognito-identity-provider", () => ({
  CognitoIdentityProviderClient: class {
    send = mockSend;
  },
  ListUsersInGroupCommand: class {
    constructor(public input: unknown) {}
  },
}));

import { searchInstructors } from "../../app/actions/collaborator";

function signedInAs(username: string, groups: string[]) {
  mockFetchAuthSession.mockResolvedValue({
    tokens: {
      idToken: { payload: { "cognito:username": username, sub: username } },
      accessToken: { payload: { "cognito:groups": groups } },
    },
  });
}

const instructor = (username: string, email: string) => ({
  Username: username,
  Attributes: [
    { Name: "email", Value: email },
    { Name: "name", Value: username },
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.USER_POOL_ID = "pool-1";
  mockSend.mockResolvedValue({
    Users: [
      instructor("teacher-a", "a@school.test"),
      instructor("teacher-b", "b@school.test"),
      instructor("teacher-owner", "owner@school.test"),
    ],
  });
});

describe("searchInstructors", () => {
  it("refuses callers who aren't signed in", async () => {
    mockFetchAuthSession.mockResolvedValue({ tokens: undefined });

    const result = await searchInstructors("teacher", "teacher-a", "teacher-owner");

    expect(result.success).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("refuses signed-in learners", async () => {
    signedInAs("student-1", ["Learners"]);

    const result = await searchInstructors("teacher", "student-1", "teacher-owner");

    expect(result).toEqual({
      success: false,
      error: "Only instructors can add collaborators.",
    });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("lets instructors search, excluding themselves by session and the owner", async () => {
    signedInAs("teacher-a", ["Instructors"]);

    // The client claims to be someone else; the session decides.
    const result = await searchInstructors("teacher", "someone-else", "teacher-owner");

    expect(result.success).toBe(true);
    expect(result.data).toEqual([
      { username: "teacher-b", email: "b@school.test", name: "teacher-b" },
    ]);
  });

  it("lets admins search", async () => {
    signedInAs("admin-1", ["Admins"]);

    const result = await searchInstructors("teacher-b", "admin-1", "teacher-owner");

    expect(result.success).toBe(true);
    expect(result.data).toHaveLength(1);
  });
});
