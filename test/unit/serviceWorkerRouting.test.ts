// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { strategies } = vi.hoisted(() => ({ strategies: [] as any[] }));

vi.mock("@serwist/next/worker", () => ({ defaultCache: [] }));
vi.mock("serwist", () => {
  class Strategy {
    options: any;
    handle = vi.fn();
    matchPrecache = vi.fn();
    constructor(options?: any) {
      this.options = options;
      strategies.push(this);
    }
    addEventListeners() {}
  }
  return {
    CacheFirst: Strategy,
    ExpirationPlugin: Strategy,
    CacheableResponsePlugin: Strategy,
    NetworkFirst: Strategy,
    StaleWhileRevalidate: Strategy,
    Serwist: Strategy,
  };
});

type FetchEventLike = { request: Request; respondWith: ReturnType<typeof vi.fn> };

describe("service worker request routing", () => {
  let fetchHandler: (event: FetchEventLike) => void;
  let activateHandler: (event: { waitUntil: ReturnType<typeof vi.fn> }) => void;
  const cachedResponse = new Response("cached media");
  const networkResponse = new Response("from the network");
  const cacheDelete = vi.fn();
  const networkFetch = vi.fn();

  const mediaStrategy = () =>
    strategies.find((s) => s.options?.cacheName === "s3-media-v4");

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    strategies.length = 0;
    cacheDelete.mockResolvedValue(true);
    networkFetch.mockResolvedValue(networkResponse);
    vi.stubGlobal("self", {
      __SW_MANIFEST: [{ url: "/_next/static/build-1/_buildManifest.js", revision: null }],
      __CDN_DOMAIN__: "cdn.example.com",
      addEventListener(type: string, handler: typeof fetchHandler & typeof activateHandler) {
        if (type === "fetch") fetchHandler = handler;
        if (type === "activate") activateHandler = handler;
      },
    });
    vi.stubGlobal("caches", { delete: cacheDelete });
    vi.stubGlobal("fetch", networkFetch);
    await import("../../src/sw");
    mediaStrategy().handle.mockResolvedValue(cachedResponse);
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["POST", "https://bucket.s3.us-east-1.amazonaws.com/file"],
    ["POST", "https://example.appsync-api.us-east-1.amazonaws.com/graphql"],
    ["GET", "https://example.appsync-api.us-east-1.amazonaws.com/graphql"],
    ["GET", "https://cognito-idp.us-east-1.amazonaws.com/"],
    ["GET", "https://example.execute-api.us-east-1.amazonaws.com/"],
    ["GET", "https://bucket.s3.amazonaws.com.attacker.test/file"],
  ])("does not media-cache %s %s", (method, url) => {
    const respondWith = vi.fn();
    fetchHandler({ request: new Request(url, { method }), respondWith });
    expect(respondWith).not.toHaveBeenCalled();
    expect(mediaStrategy().handle).not.toHaveBeenCalled();
  });

  it.each([
    "https://bucket.s3.us-east-1.amazonaws.com/protected/us-east-1%3Aabc/audio.mp3?signature=first",
    "https://s3.amazonaws.com/bucket/public/audio.mp3?signature=second",
    "https://bucket.s3-us-west-2.amazonaws.com/audio.mp3",
    "https://bucket.s3.cn-north-1.amazonaws.com.cn/audio.mp3",
    "https://cdn.example.com/protected/abc/lesson.pdf?Signature=x",
  ])("caches shared media through the expiring strategy: %s", async (url) => {
    const respondWith = vi.fn();
    const event = { request: new Request(url), respondWith };
    fetchHandler(event);
    expect(respondWith).toHaveBeenCalledOnce();
    expect(await respondWith.mock.calls[0][0]).toBe(cachedResponse);
    expect(mediaStrategy().handle).toHaveBeenCalledWith(event);
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("keys media by path so a fresh signature reuses the cached file", async () => {
    const keyPlugin = mediaStrategy().options.plugins.find(
      (plugin: any) => typeof plugin.cacheKeyWillBeUsed === "function",
    );
    const url = "https://bucket.s3.us-east-1.amazonaws.com/public/audio.mp3?X-Amz-Signature=abc";
    await expect(
      keyPlugin.cacheKeyWillBeUsed({ request: new Request(url), mode: "read" }),
    ).resolves.toBe("https://bucket.s3.us-east-1.amazonaws.com/public/audio.mp3");
  });

  it.each([
    "https://bucket.s3.us-east-1.amazonaws.com/private/us-east-1%3Aabc/call-response/take.webm?X-Amz-Signature=a",
    "https://s3.amazonaws.com/bucket/private/us-east-1:abc/submission.png?X-Amz-Signature=b",
    "https://bucket.s3.us-east-1.amazonaws.com/private%2Fus-east-1%3Aabc%2Fdebug%2Fsnapshot.json",
    "https://cdn.example.com/private/us-east-1:abc/submission.jpg?Signature=c",
  ])("never caches owner-only files: %s", async (url) => {
    const respondWith = vi.fn();
    const request = new Request(url);
    fetchHandler({ request, respondWith });
    expect(respondWith).toHaveBeenCalledOnce();
    expect(await respondWith.mock.calls[0][0]).toBe(networkResponse);
    expect(networkFetch).toHaveBeenCalledWith(request);
    expect(mediaStrategy().handle).not.toHaveBeenCalled();
  });

  it("answers offline when neither the cache nor the network has the file", async () => {
    mediaStrategy().handle.mockRejectedValue(new Error("no-response"));
    const respondWith = vi.fn();
    fetchHandler({
      request: new Request("https://bucket.s3.us-east-1.amazonaws.com/public/a.mp3"),
      respondWith,
    });
    const response = await respondWith.mock.calls[0][0];
    expect(response.status).toBe(503);
  });

  it("stores the offline page at install and serves it when a workbook can't load", async () => {
    const worker = strategies.find((s) => s.options?.precacheEntries);
    expect(worker.options.precacheEntries).toContainEqual({
      url: "/offline",
      revision: "/_next/static/build-1/_buildManifest.js",
    });

    const offlinePage = new Response("offline page");
    worker.matchPrecache.mockResolvedValue(offlinePage);
    networkFetch.mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("caches", {
      open: vi.fn().mockResolvedValue({ match: vi.fn() }),
      match: vi.fn().mockResolvedValue(undefined),
    });
    const respondWith = vi.fn();
    const request = { method: "GET", mode: "navigate", url: "https://app.test/workbook/abc-123" };
    fetchHandler({ request: request as Request, respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe(offlinePage);
    expect(worker.matchPrecache).toHaveBeenCalledWith("/offline");
  });

  it("removes earlier media caches on activation", async () => {
    const waitUntil = vi.fn();
    activateHandler({ waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(cacheDelete).toHaveBeenCalledWith("s3-media-v2");
    expect(cacheDelete).toHaveBeenCalledWith("s3-media-v3");
  });
});
