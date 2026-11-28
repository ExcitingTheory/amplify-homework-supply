export type ThothSeedMode = "live" | "snapshot" | "off";

/**
 * The Thoth deck is seeded only when asked for: SEED_THOTH_MODE=snapshot
 * replays the saved analysis, live pays for a fresh one. Unset means off, so
 * an ordinary reseed leaves the tarot course out of the sandbox.
 * `hasSnapshot` is kept for callers; the default no longer depends on it.
 */
export function resolveThothSeedMode(
  requestedMode: string | undefined,
  _hasSnapshot: boolean,
): ThothSeedMode {
  if (requestedMode === undefined || requestedMode === "") {
    return "off";
  }
  if (
    requestedMode === "live" ||
    requestedMode === "snapshot" ||
    requestedMode === "off"
  ) {
    return requestedMode;
  }
  throw new Error(
    `Invalid SEED_THOTH_MODE "${requestedMode}"; expected live, snapshot, or off`,
  );
}
