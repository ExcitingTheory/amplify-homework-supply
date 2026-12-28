import { beforeEach, describe, expect, it, vi } from "vitest";

const { session, redirect } = vi.hoisted(() => ({
  session: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("aws-amplify/auth/server", () => ({ fetchAuthSession: vi.fn() }));
vi.mock("@/utils/amplifyServerUtils", () => ({
  runWithAmplifyServerContext: session,
}));

import { requireAdmin } from "../../app/[locale]/admin/_components/requireAdmin";

const signedInAs = (...groups: string[]) =>
  session.mockResolvedValue({
    tokens: { idToken: { payload: { sub: "u", "cognito:groups": groups } } },
  });

describe("requireAdmin", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lets people with access through", async () => {
    signedInAs("Admins");
    await requireAdmin("/admin/words");
    signedInAs("Instructors");
    await requireAdmin("/admin/analytics", "staff");
    expect(redirect).not.toHaveBeenCalled();
  });

  it("sends a signed-in user without access home, with no return URL to loop on", async () => {
    signedInAs("Learners");
    await requireAdmin("/admin/analytics", "staff");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  it("brings a signed-out visitor back after sign-in", async () => {
    session.mockResolvedValue({});
    await requireAdmin("/admin/words");
    expect(redirect).toHaveBeenCalledWith("/?returnUrl=%2Fadmin%2Fwords");
  });
});
