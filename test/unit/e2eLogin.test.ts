import type { Page } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";

vi.mock("@playwright/test", () => ({ expect: vi.fn() }));
vi.mock("../devCredentials", () => ({ passwordForTestUser: () => "unused" }));

import { login } from "../e2e/helpers";

const user = { username: "student1@example.com", password: "unused" };

/** A page that already has a session for `email`, so no sign-in form shows. */
const signedInPage = (email: string) => {
  const prefix = "CognitoIdentityServiceProvider.client";
  const token = `h.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.s`;
  const cookies = [
    { name: `${prefix}.LastAuthUser`, value: "sub-1" },
    { name: `${prefix}.sub-1.idToken.chunks`, value: "2" },
    { name: `${prefix}.sub-1.idToken.chunk.0`, value: token.slice(0, 10) },
    { name: `${prefix}.sub-1.idToken.chunk.1`, value: token.slice(10) },
  ];
  return {
    goto: async () => null,
    waitForFunction: async () => null,
    locator: () => ({ isVisible: async () => false }),
    url: () => "http://localhost:3000/",
    context: () => ({ cookies: async () => cookies }),
  } as unknown as Page;
};

describe("e2e login with an existing session", () => {
  it("accepts a session belonging to the requested user", async () => {
    await expect(login(signedInPage("Student1@example.com"), user)).resolves.toBeUndefined();
  });

  it("rejects a session belonging to another user", async () => {
    await expect(login(signedInPage("instructor1@example.com"), user)).rejects.toThrow(
      "Already signed in as instructor1@example.com",
    );
  });
});
