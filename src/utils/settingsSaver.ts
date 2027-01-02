export interface SettingsSaver<T> {
  /** Record the local value; schedules a write when it needs persisting. */
  edit(value: T): void;
  /** Record a subscription value; returns true if local state should adopt it. */
  receive(value: T): boolean;
}

/**
 * Debounced, serialized persistence for a setting that is also kept in sync by
 * a subscription. Edits are compared with what has been written, not only with
 * the last subscription value, so reverting before the echo arrives still saves.
 */
export function createSettingsSaver<T>(
  write: (value: T) => Promise<void>,
  delayMs = 500,
): SettingsSaver<T> {
  let loaded = false;
  // null after a failed write, when the stored value is unknown
  let persisted: string | null = null;
  let desired: { key: string; value: T };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;
  // writes the subscription has not echoed yet, and the values they replaced
  let unacknowledged: string[] = [];
  const superseded = new Set<string | null>();

  const flush = async () => {
    timer = undefined;
    if (writing || desired.key === persisted) return;

    const { key, value } = desired;
    writing = true;
    superseded.add(persisted);
    unacknowledged.push(key);
    try {
      await write(value);
      persisted = key;
    } catch (error) {
      persisted = null;
      const index = unacknowledged.lastIndexOf(key);
      if (index !== -1) unacknowledged.splice(index, 1);
      console.error("Error saving settings:", error);
    }
    writing = false;

    // Edits made during the write whose debounce has already elapsed
    if (timer === undefined && desired.key !== key) void flush();
  };

  return {
    edit(value) {
      const key = JSON.stringify(value);
      if (!loaded || key === desired.key) return;

      desired = { key, value };
      clearTimeout(timer);
      timer = undefined;
      if (writing || key !== persisted) timer = setTimeout(flush, delayMs);
    },

    receive(value) {
      const key = JSON.stringify(value);
      const index = unacknowledged.indexOf(key);
      const isEcho = index !== -1;
      if (isEcho) {
        unacknowledged = unacknowledged.slice(index + 1);
        if (unacknowledged.length === 0) superseded.clear();
      }

      if (loaded) {
        const isStale = unacknowledged.length > 0 && superseded.has(key);
        if (timer !== undefined || writing) {
          if (!isEcho && !isStale && !writing) persisted = key;
          return false;
        }
        if (isStale || (isEcho && unacknowledged.length > 0)) return false;
      }

      loaded = true;
      persisted = key;
      desired = { key, value };
      unacknowledged = [];
      superseded.clear();
      return true;
    },
  };
}
