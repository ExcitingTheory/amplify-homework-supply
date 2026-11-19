import type { CollabConnectionsStore } from "./collabConnections";

/** JSON event published by AWS IoT on `$aws/events/presence/disconnected/{clientId}`. */
export interface CollabPresenceEvent {
  clientId?: unknown;
  timestamp?: unknown;
  eventType?: unknown;
  disconnectReason?: unknown;
}

/**
 * Removes connection rows when a client disconnects. A DUPLICATE_CLIENTID
 * disconnect means a newer session with the same client ID took over, so its
 * rows must stay; other stale events are rejected by the authorizedAt guard.
 */
export async function handleCollabPresenceEvent(
  event: CollabPresenceEvent,
  store: Pick<CollabConnectionsStore, "removeDisconnectedClient">,
): Promise<number> {
  if (event.eventType !== "disconnected") return 0;
  if (event.disconnectReason === "DUPLICATE_CLIENTID") return 0;
  if (typeof event.clientId !== "string" || !event.clientId) {
    throw new Error("Presence event is missing clientId");
  }
  if (typeof event.timestamp !== "number" || !Number.isSafeInteger(event.timestamp)) {
    throw new Error("Presence event is missing a millisecond timestamp");
  }
  return store.removeDisconnectedClient(event.clientId, event.timestamp);
}
