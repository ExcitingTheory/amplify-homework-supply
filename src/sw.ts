/// <reference lib="webworker" />

/**
 * Homework Supply Service Worker
 *
 * Provides offline caching for the PWA:
 * - App shell (HTML/JS/CSS) via StaleWhileRevalidate
 * - Fonts via CacheFirst (30 days)
 * - Static images via CacheFirst (7 days)
 * - S3 media (audio/video/PDF) via CacheFirst (7 days, 300 files), keyed by
 *   object path. Owner-only files under private/ are never cached: the cache
 *   key drops the signed URL's signature, so a cached copy would be served
 *   to anyone using this browser without S3 checking their access.
 * - API calls via NetworkFirst with IndexedDB fallback
 * - PDF.js worker via CacheFirst
 */

import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import {
  CacheFirst,
  ExpirationPlugin,
  CacheableResponsePlugin,
  NetworkFirst,
  StaleWhileRevalidate,
  Serwist,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// ── Offline page ──────────────────────────────────────────────────────────────

const OFFLINE_PAGE = "/offline";

/**
 * The build's own files, plus the offline page. The page is rendered per
 * request (its scripts need the nonce sent in the same response's CSP header),
 * so the build has no prerendered copy to list. Fetching it at install keeps
 * the page and its headers together. The build manifest's URL holds the build
 * id, which makes it a revision that changes exactly once per deployment.
 */
function precacheEntries(): (PrecacheEntry | string)[] {
  const manifest = self.__SW_MANIFEST ?? [];
  const urls = manifest.map((entry) =>
    typeof entry === "string" ? entry : entry.url,
  );
  const revision =
    urls.find((url) => url.endsWith("/_buildManifest.js")) ?? "unversioned";
  return [...manifest, { url: OFFLINE_PAGE, revision }];
}

// ── Custom runtime caching rules ──────────────────────────────────────────────

const fontCache = new CacheFirst({
  cacheName: "fonts-cache",
  plugins: [
    new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 30 * 24 * 60 * 60 }),
    new CacheableResponsePlugin({ statuses: [0, 200] }),
  ],
});

const imageCache = new CacheFirst({
  cacheName: "images-cache",
  plugins: [
    new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 7 * 24 * 60 * 60 }),
    new CacheableResponsePlugin({ statuses: [0, 200] }),
  ],
});

const S3_MEDIA_CACHE = "s3-media-v4";

const s3MediaCache = new CacheFirst({
  cacheName: S3_MEDIA_CACHE,
  plugins: [
    // Key by object path, not by the signed URL's short-lived token.
    { cacheKeyWillBeUsed: async ({ request }) => stripS3QueryParams(new URL(request.url)) },
    new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 7 * 24 * 60 * 60 }),
    new CacheableResponsePlugin({ statuses: [0, 200] }),
  ],
});

const apiCache = new NetworkFirst({
  cacheName: "api-cache",
  networkTimeoutSeconds: 10,
  plugins: [
    new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 24 * 60 * 60 }),
  ],
});

const pdfWorkerCache = new CacheFirst({
  cacheName: "pdf-worker-cache",
  plugins: [
    new ExpirationPlugin({ maxEntries: 5, maxAgeSeconds: 30 * 24 * 60 * 60 }),
    new CacheableResponsePlugin({ statuses: [0, 200] }),
  ],
});

/**
 * Strip presigned URL query params so S3 objects are cached by their path key,
 * not by ephemeral tokens.
 */
function stripS3QueryParams(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

/**
 * Owner-only objects (recordings, submissions, debug snapshots) live under
 * private/. Matches both bucket-host and path-style S3 URLs and the CDN.
 */
function isPrivateObject(url: URL): boolean {
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path if it isn't valid percent-encoding.
  }
  return /(?:^|\/)private\//.test(path);
}

/**
 * Detect S3 media requests (audio, video, PDF, images from S3 buckets)
 * or requests to the CloudFront CDN distribution.
 */
function isS3MediaRequest(url: URL): boolean {
  const hostname = url.hostname;
  // CloudFront CDN domain is injected at build time via NEXT_PUBLIC_CDN_DOMAIN
  const cdnDomain =
    (self as any).__CDN_DOMAIN__ ||
    (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_CDN_DOMAIN) ||
    "";
  return (
    /^(?:.+\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com(?:\.cn)?$/.test(hostname) ||
    (cdnDomain !== "" && hostname === cdnDomain)
  );
}

const customRuntimeCaching = [
  // Fonts - CacheFirst, 30 days
  {
    matcher({ url }: { url: URL }) {
      return (
        url.pathname.startsWith("/Cormorant/") ||
        url.pathname.startsWith("/DM_Sans/") ||
        url.pathname.startsWith("/Inter/") ||
        url.pathname.startsWith("/Noto_Sans_JP/") ||
        url.pathname.startsWith("/Oswald/") ||
        /\.(woff2?|ttf|otf|eot)$/i.test(url.pathname)
      );
    },
    handler: fontCache,
  },
  // PDF.js worker - CacheFirst
  {
    matcher({ url }: { url: URL }) {
      return url.pathname.includes("pdf.worker");
    },
    handler: pdfWorkerCache,
  },
  // S3 media is handled by the custom fetch handler below (strips presigned
  // URL query params for cache keying), so it is NOT included here.
  // Static images - CacheFirst, 7 days
  {
    matcher({ url }: { url: URL }) {
      return /\.(png|jpg|jpeg|svg|gif|webp|ico)$/i.test(url.pathname);
    },
    handler: imageCache,
  },
  // API calls - NetworkFirst
  {
    matcher({ url }: { url: URL }) {
      return (
        url.pathname.startsWith("/api/") ||
        url.hostname.includes("appsync-api") ||
        url.hostname.includes("execute-api")
      );
    },
    handler: apiCache,
  },
  // Default Next.js caching rules for everything else
  ...defaultCache,
];

// ── Background Sync for grade submissions ─────────────────────────────────────

self.addEventListener("sync", (event: ExtendableEvent & { tag?: string }) => {
  if (event.tag === "grade-sync") {
    event.waitUntil(processSyncQueue());
  }
});

/**
 * Process pending sync operations from IndexedDB.
 * This is called by the Background Sync API when connectivity is restored.
 */
async function processSyncQueue(): Promise<void> {
  // Post message to any active client to trigger queue processing
  const clients = await self.clients.matchAll({ type: "window" });
  for (const client of clients) {
    client.postMessage({ type: "PROCESS_SYNC_QUEUE" });
  }
}

// ── Custom fetch handler for S3 presigned URLs ───────────────────────────────

self.addEventListener("fetch", (event: FetchEvent) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // For workbook navigation requests, try network first then redirect to
  // offline workbook shell (which loads data from IndexedDB)
  if (
    event.request.mode === "navigate" &&
    /\/workbook\/[a-f0-9-]+/.test(url.pathname)
  ) {
    event.respondWith(
      fetch(event.request).catch(() => {
        // Extract unit ID from pathname like /en/workbook/uuid or /workbook/uuid
        const match = url.pathname.match(/\/workbook\/([a-f0-9-]+)/);
        const unitId = match?.[1] || "";
        // Determine locale prefix from the URL
        const localeMatch = url.pathname.match(/^\/([a-z]{2})\//);
        const locale = localeMatch?.[1] || "en";
        const offlineUrl = `/${locale}/workbook-offline?id=${unitId}`;
        // Try the offline-workbook-shells cache first (populated by prefetch)
        return caches
          .open("offline-workbook-shells")
          .then((cache) => cache.match(offlineUrl))
          .then((cached) => {
            if (cached) return cached;
            // Fall back to default cache
            return caches.match(offlineUrl);
          })
          .then((cached) => {
            if (cached) return cached;
            // Last resort: generic offline page
            return serwist.matchPrecache(OFFLINE_PAGE).then(
              (fallback) =>
                fallback ||
                new Response("Offline - workbook unavailable", {
                  status: 503,
                  headers: { "Content-Type": "text/plain" },
                }),
            );
          });
      }),
    );
    return;
  }

  // For other navigation requests (sections, section detail, home),
  // check our offline-workbook-shells cache before falling back to /offline
  if (
    event.request.mode === "navigate" &&
    (url.pathname.match(/^\/[a-z]{2}\/(sections|section\/)/) ||
      /^\/[a-z]{2}\/?$/.test(url.pathname))
  ) {
    event.respondWith(
      fetch(event.request).catch(() => {
        return caches
          .open("offline-workbook-shells")
          .then((cache) => cache.match(url.pathname))
          .then((cached) => {
            if (cached) return cached;
            return caches.match(url.pathname);
          })
          .then((cached) => {
            if (cached) return cached;
            return serwist.matchPrecache(OFFLINE_PAGE).then(
              (fallback) =>
                fallback ||
                new Response("Offline", {
                  status: 503,
                  headers: { "Content-Type": "text/plain" },
                }),
            );
          });
      }),
    );
    return;
  }

  if (isS3MediaRequest(url)) {
    // On-device model files (hundreds of MB to GB) are cached by the model
    // libraries themselves; a second copy here would double the storage and
    // push lesson media out of this cache.
    if (url.pathname.startsWith("/models/")) {
      event.respondWith(fetch(event.request));
      return;
    }
    // Owner-only files go straight to the network, so no cache rule
    // (including Serwist's cross-origin default) keeps a copy.
    if (isPrivateObject(url)) {
      event.respondWith(fetch(event.request));
      return;
    }
    event.respondWith(
      s3MediaCache.handle(event).catch(
        () =>
          new Response("Offline - media unavailable", {
            status: 503,
            headers: { "Content-Type": "text/plain" },
          }),
      ),
    );
  }
});

// Earlier media caches: v2 could hold GraphQL responses keyed without query
// bodies, and v3 stored private files with no expiry.
self.addEventListener("activate", (event: ExtendableEvent) => {
  event.waitUntil(
    Promise.all([caches.delete("s3-media-v2"), caches.delete("s3-media-v3")]),
  );
});

// ── Serwist initialization ───────────────────────────────────────────────────

const serwist = new Serwist({
  precacheEntries: precacheEntries(),
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: customRuntimeCaching,
  fallbacks: {
    entries: [
      {
        url: OFFLINE_PAGE,
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

serwist.addEventListeners();
