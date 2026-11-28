import React, { useState, useEffect, useCallback, useRef } from "react";
import { Snackbar, Slide } from "@mui/material";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { OfflineBannerView } from "./OfflineBannerView";

/**
 * Persistent offline banner displayed at the top of the app when the user
 * loses network connectivity.  Shows pending sync count when available.
 *
 * Also listens for PROCESS_SYNC_QUEUE messages from the service worker
 * (Background Sync) and triggers queue processing on the main thread.
 */
export default function OfflineBanner() {
  const { isOnline } = useNetworkStatus();
  const [pendingCount, setPendingCount] = useState(0);
  const [justReconnected, setJustReconnected] = useState(false);
  const wasOfflineRef = useRef(false);

  // Listen for SW messages: sync queue count updates AND Background Sync triggers
  useEffect(() => {
    const handler = async (event: MessageEvent) => {
      if (event.data?.type === "SYNC_QUEUE_COUNT") {
        setPendingCount(event.data.count ?? 0);
      }
      if (event.data?.type === "PROCESS_SYNC_QUEUE") {
        try {
          const { flushSyncQueue } = await import("../offline/syncExecutor");
          const result = await flushSyncQueue();
          setPendingCount(result.remaining);
          // Notify SW that sync is complete
          navigator.serviceWorker?.controller?.postMessage({
            type: "SYNC_COMPLETE",
            result,
          });
        } catch {
          // Queue processing failed — will retry on next trigger
        }
      }
    };
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener("message", handler);
      return () =>
        navigator.serviceWorker.removeEventListener("message", handler);
    }
  }, []);

  const handleManualSync = useCallback(async () => {
    try {
      // The shared executor knows every queued kind, including grading
      // (gradeAction calls and answers graded on this device).
      const { flushSyncQueue } = await import("../offline/syncExecutor");
      const result = await flushSyncQueue();
      setPendingCount(result.remaining);
    } catch {
      // Sync failed — will retry
    }
  }, []);

  // Work queued in an earlier visit (a reload, a closed tab) is uploaded as
  // soon as the app starts online, not only on an offline → online change.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.onLine) return;
    let cancelled = false;
    (async () => {
      try {
        const { countUnsyncedChanges } = await import("../offline/syncExecutor");
        if (!cancelled && (await countUnsyncedChanges()) > 0) handleManualSync();
      } catch {
        // Nothing queued, or no offline store yet.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handleManualSync]);

  // Track offline → online transitions and AUTO-SYNC
  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
    } else if (wasOfflineRef.current) {
      // Genuinely transitioned from offline → online — auto-sync
      wasOfflineRef.current = false;
      setJustReconnected(true);
      const timer = setTimeout(() => setJustReconnected(false), 4000);
      // Trigger automatic sync
      handleManualSync();
      return () => clearTimeout(timer);
    }
  }, [isOnline, handleManualSync]);

  // Offline banner
  if (!isOnline) {
    return (
      <Snackbar
        open
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        TransitionComponent={Slide}
      >
        <OfflineBannerView
          variant="offline"
          pendingCount={pendingCount}
          onSync={handleManualSync}
        />
      </Snackbar>
    );
  }

  // Brief reconnection banner
  if (justReconnected && pendingCount > 0) {
    return (
      <Snackbar
        open
        autoHideDuration={4000}
        onClose={() => setJustReconnected(false)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        TransitionComponent={Slide}
      >
        <OfflineBannerView
          variant="reconnecting"
          pendingCount={pendingCount}
          onSync={handleManualSync}
        />
      </Snackbar>
    );
  }

  return null;
}
