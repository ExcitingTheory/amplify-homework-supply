import WorkbookOfflineClient from "./WorkbookOfflineClient";

// Rendered per request: the CSP only lets scripts with that request's nonce run,
// and a prerendered page has none, so it would stay blank.
export const dynamic = "force-dynamic";

/**
 * Offline workbook page — served by the service worker when a /workbook/[id]
 * navigation fails due to being offline. The client component reads unit data
 * from IndexedDB (populated by the "Save offline" prefetch).
 *
 * "Save offline" also stores this page, so the service worker can serve it.
 */
export default async function WorkbookOfflinePage() {
  return <WorkbookOfflineClient />;
}
