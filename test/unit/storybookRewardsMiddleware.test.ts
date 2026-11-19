import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../../middleware";

describe("rewards popup login routing", () => {
  it("preserves the connection parameters so the login gate can stay on the popup route", () => {
    const url = new URL("https://school.homework.supply/storybook-rewards");
    url.searchParams.set("origin", "http://localhost:6006");
    url.searchParams.set("connection", "connection-id");
    const response = middleware(new NextRequest(url));
    const rewrite = new URL(response.headers.get("x-middleware-rewrite")!);
    expect(rewrite.pathname).toBe("/en/storybook-rewards");
    expect(rewrite.searchParams.get("origin")).toBe("http://localhost:6006");
    expect(rewrite.searchParams.get("connection")).toBe("connection-id");
  });

  it("keeps a non-default locale popup route accessible to the login gate", () => {
    const response = middleware(
      new NextRequest("https://school.homework.supply/fr/storybook-rewards"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.has("location")).toBe(false);
  });

  it("still redirects other unauthenticated application routes to login", () => {
    const response = middleware(
      new NextRequest("https://school.homework.supply/sections"),
    );
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/");
    expect(location.searchParams.get("returnUrl")).toBe("/sections");
  });
});
