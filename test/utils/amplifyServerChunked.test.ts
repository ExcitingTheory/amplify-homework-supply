import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cookieValues } = vi.hoisted(() => ({
  cookieValues: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieValues.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () =>
      [...cookieValues].map(([name, value]) => ({ name, value })),
    set: vi.fn(),
    delete: vi.fn(),
  }),
}));

import outputs from "../../amplify_outputs.json";
import {
  getServerClient,
  runWithAmplifyServerContext,
} from "@/utils/amplifyServerChunked";
import { cookies } from "next/headers";
import { fetchAuthSession } from "aws-amplify/auth/server";

const issuedAt = Math.floor(Date.now() / 1000);

function token(sub: string): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    sub,
    exp: issuedAt + 3600,
    iat: issuedAt,
  })}.signature`;
}

function setSession(username: string, chunked = false) {
  cookieValues.clear();
  const prefix = `CognitoIdentityServiceProvider.${outputs.auth.user_pool_client_id}`;
  cookieValues.set(`${prefix}.LastAuthUser`, username);
  for (const kind of ["accessToken", "idToken"]) {
    const key = `${prefix}.${username}.${kind}`;
    const value = token(username);
    if (chunked) {
      const midpoint = Math.floor(value.length / 2);
      cookieValues.set(`${key}.chunks`, "2");
      cookieValues.set(`${key}.chunk.0`, value.slice(0, midpoint));
      cookieValues.set(`${key}.chunk.1`, value.slice(midpoint));
    } else {
      cookieValues.set(key, value);
    }
  }
}

describe("server GraphQL authentication", () => {
  const requests: { url: string; authorization: string | null }[] = [];

  beforeEach(() => {
    requests.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push({
          url: request.url,
          authorization: request.headers.get("authorization"),
        });
        if (request.url !== outputs.data.url) {
          return new Response(
            JSON.stringify({
              __type: "TooManyRequestsException",
              message: "Rate exceeded",
            }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify({ data: { getUnit: { id: "unit-1" } } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    cookieValues.clear();
  });

  it.each([false, true])(
    "uses cookie JWTs without requesting Identity Pool credentials (chunked=%s)",
    async (chunked) => {
      setSession("first-user", chunked);
      const client = getServerClient();

      const result = await client.models.Unit.get(
        { id: "unit-1" },
        { selectionSet: ["id"] },
      );

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ id: "unit-1" });
      expect(requests).toEqual([
        { url: outputs.data.url, authorization: token("first-user") },
      ]);
    },
  );

  it("does not reuse another request's tokens", async () => {
    setSession("first-user");
    await getServerClient().models.Unit.get(
      { id: "unit-1" },
      { selectionSet: ["id"] },
    );
    setSession("second-user");
    await getServerClient().models.Unit.get(
      { id: "unit-1" },
      { selectionSet: ["id"] },
    );

    expect(requests.map((request) => request.authorization)).toEqual([
      token("first-user"),
      token("second-user"),
    ]);
  });

  it("rejects a request without authentication instead of making a guest request", async () => {
    await expect(
      getServerClient().models.Unit.get(
        { id: "unit-1" },
        { selectionSet: ["id"] },
      ),
    ).rejects.toMatchObject({ name: "NoValidAuthTokens" });
    expect(requests).toEqual([]);
  });

  it("preserves Identity Pool credentials for callers of the full-auth runner", async () => {
    setSession("first-user");
    const identityId = `${outputs.auth.aws_region}:identity-1`;
    const expiration = Math.floor(Date.now() / 1000) + 3600;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const target = request.headers.get("x-amz-target");
      if (target?.endsWith(".GetId")) {
        return new Response(JSON.stringify({ IdentityId: identityId }));
      }
      if (target?.endsWith(".GetCredentialsForIdentity")) {
        return new Response(JSON.stringify({
          IdentityId: identityId,
          Credentials: {
            AccessKeyId: "test-access-key",
            SecretKey: "test-secret-key",
            SessionToken: "test-session-token",
            Expiration: expiration,
          },
        }));
      }
      throw new Error(`Unexpected request: ${request.url}`);
    });

    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });

    expect(session.identityId).toBe(identityId);
    expect(session.credentials?.accessKeyId).toBe("test-access-key");
  });
});
