import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fetchAuthSession, getCurrentUser } from "aws-amplify/auth";
import RewardsAuthorization from "../../app/[locale]/storybook-rewards/RewardsAuthorization";

const params = new URLSearchParams({
  origin: "http://localhost:6006",
  connection: "12345678-1234-1234-1234-123456789abc",
});
const postMessage = vi.fn();

vi.mock("next/navigation", () => ({
  useSearchParams: () => params,
}));
vi.mock("aws-amplify/auth", () => ({
  fetchAuthSession: vi.fn(),
  getCurrentUser: vi.fn(),
}));
vi.mock("../../amplify_outputs.json", () => ({
  default: {
    data: {
      url: "https://example.appsync-api.us-east-1.amazonaws.com/graphql",
    },
  },
}));

beforeEach(() => {
  vi.stubGlobal("opener", { postMessage });
  vi.spyOn(window, "close").mockImplementation(() => {});
  params.set("origin", "http://localhost:6006");
  params.set("connection", "12345678-1234-1234-1234-123456789abc");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("requires approval before sharing a token for the opener to accept and close", async () => {
  vi.mocked(fetchAuthSession).mockResolvedValue({
    tokens: {
      idToken: {
        payload: { exp: Math.floor(Date.now() / 1000) + 60 },
        toString: () => "test-id-token",
      },
      accessToken: { payload: {}, toString: () => "not-shared" },
    },
  });
  vi.mocked(getCurrentUser).mockResolvedValue({
    username: "real-user",
    userId: "real-user-id",
  });
  render(<RewardsAuthorization />);
  expect(fetchAuthSession).not.toHaveBeenCalled();
  expect(postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "approve" }));
  await waitFor(() => expect(postMessage).toHaveBeenCalled());
  expect(postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      token: "test-id-token",
      connectionId: params.get("connection"),
    }),
    "http://localhost:6006",
  );
  expect(postMessage.mock.calls[0][0]).not.toHaveProperty("refreshToken");
  expect(postMessage.mock.calls[0][0]).not.toHaveProperty("accessToken");
  expect(window.close).not.toHaveBeenCalled();
});

it("rejects an opaque or insecure non-local origin before requesting credentials", () => {
  params.set("origin", "http://evil.example");
  render(<RewardsAuthorization />);
  expect(screen.getByRole("alert").textContent).toContain("invalid");
  expect(screen.queryByRole("button", { name: "approve" })).toBeNull();
  expect(fetchAuthSession).not.toHaveBeenCalled();
});

it("surfaces an expired session without sharing credentials", async () => {
  vi.mocked(fetchAuthSession).mockResolvedValue({});
  vi.mocked(getCurrentUser).mockResolvedValue({
    username: "real-user",
    userId: "real-user-id",
  });
  render(<RewardsAuthorization />);
  fireEvent.click(screen.getByRole("button", { name: "approve" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("expired"),
  );
  expect(postMessage).not.toHaveBeenCalled();
  expect(window.close).not.toHaveBeenCalled();
});
