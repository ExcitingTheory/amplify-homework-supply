import { OfflinePageContent } from "./OfflinePageContent";

// Rendered per request: the CSP only lets scripts with that request's nonce run,
// and a prerendered page has none, so it would stay blank.
export const dynamic = "force-dynamic";

/**
 * Offline fallback page shown by the service worker when a navigation
 * request fails and no cached page is available. The service worker stores it
 * when it installs; the list of available assignments is hydrated client-side from
 * the OfflineDataStore (IndexedDB).
 */
export default async function OfflinePage() {
  return <OfflinePageContent />;
}
