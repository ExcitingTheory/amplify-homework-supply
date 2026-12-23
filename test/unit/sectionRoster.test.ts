// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-cognito-identity-provider", () => ({
  CognitoIdentityProviderClient: class {
    send = send;
  },
  ListUsersInGroupCommand: class {
    constructor(public input: unknown) {}
  },
}));

import { listSectionLearners } from "../../amplify/functions/shared/sectionRoster";

afterEach(() => {
  vi.unstubAllEnvs();
  send.mockReset();
});

describe("listSectionLearners", () => {
  it("returns subs and usernames from every page, excluding disabled users", async () => {
    vi.stubEnv("USER_POOL_ID", "pool");
    send
      .mockResolvedValueOnce({
        Users: [
          { Username: "emma-name", Attributes: [{ Name: "sub", Value: "emma" }] },
          { Username: "disabled", Enabled: false, Attributes: [{ Name: "sub", Value: "disabled" }] },
        ],
        NextToken: "page-2",
      })
      .mockResolvedValueOnce({
        Users: [{ Username: "liam-name", Attributes: [{ Name: "sub", Value: "liam" }] }],
      });

    await expect(listSectionLearners("s1")).resolves.toEqual([
      { sub: "emma", username: "emma-name" },
      { sub: "liam", username: "liam-name" },
    ]);
    expect(send.mock.calls[1][0].input).toMatchObject({
      GroupName: "section-s1-learners",
      NextToken: "page-2",
    });
  });
});
