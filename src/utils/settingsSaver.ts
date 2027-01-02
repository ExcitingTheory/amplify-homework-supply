export interface SettingsSaver<T> {
  /** Record the local value; schedules a write when it needs persisting. */
  edit(value: T): void;
  /**
   * Record a subscription value; returns true if local state should adopt it.
   * A remote value that arrives during a write is passed to `adopt` instead,
   * once the write settles. `revision` is the record's server `updatedAt`, which
   * tells a genuine reversion apart from a replay of an older value.
   */
  receive(value: T, revision?: string): boolean;
}

/**
 * Debounced, serialized persistence for a setting that is also kept in sync by
 * a subscription. Edits are compared with what has been written, not only with
 * the last subscription value, so reverting before the echo arrives still saves.
 */
export function createSettingsSaver<T>(
  /** Resolves with the server revision of the saved record, when known. */
  write: (value: T) => Promise<string | void>,
  adopt: (value: T) => void = () => {},
  delayMs = 500,
): SettingsSaver<T> {
  let loaded = false;
  // null after a failed write, when the stored value is unknown
  let persisted: string | null = null;
  let desired: { key: string; value: T };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;
  let edits = 0;
  // latest remote value seen during a write, unless an echo has since outdated it
  let deferred:
    | { key: string; value: T; revision?: string; stale: boolean }
    | undefined;
  // server revision of the last successful write
  let writtenAt: string | undefined;
  // writes the subscription has not echoed yet, and the values they replaced
  let unacknowledged: string[] = [];
  const superseded = new Set<string | null>();

  const flush = async () => {
    timer = undefined;
    if (writing || desired.key === persisted) return;

    const { key, value } = desired;
    const editsAtStart = edits;
    writing = true;
    superseded.add(persisted);
    unacknowledged.push(key);
    let revision: string | undefined;
    try {
      revision = (await write(value)) || undefined;
      writtenAt = revision ?? writtenAt;
      persisted = key;
    } catch (error) {
      persisted = null;
      const index = unacknowledged.lastIndexOf(key);
      if (index !== -1) unacknowledged.splice(index, 1);
      console.error("Error saving settings:", error);
    }
    writing = false;

    const edited = edits !== editsAtStart;
    const remote = deferred;
    deferred = undefined;
    const predatesWrite =
      remote &&
      (revision && remote.revision
        ? remote.revision <= revision
        : remote.stale);
    if (remote && !predatesWrite) {
      persisted = remote.key;
      if (!edited && remote.key !== desired.key) {
        desired = remote;
        adopt(remote.value);
      }
    }

    // Edits made during the write whose debounce has already elapsed
    if (edited && timer === undefined) void flush();
  };

  return {
    edit(value) {
      const key = JSON.stringify(value);
      if (!loaded || key === desired.key) return;

      desired = { key, value };
      edits += 1;
      clearTimeout(timer);
      timer = undefined;
      if (writing || key !== persisted) timer = setTimeout(flush, delayMs);
    },

    receive(value, revision) {
      const key = JSON.stringify(value);
      const index = unacknowledged.indexOf(key);
      const isEcho = index !== -1;
      if (isEcho) {
        unacknowledged = unacknowledged.slice(index + 1);
        deferred = undefined;
        if (unacknowledged.length === 0) superseded.clear();
      }

      if (loaded) {
        const isNewer = !!revision && !!writtenAt && revision > writtenAt;
        const isStale =
          unacknowledged.length > 0 && superseded.has(key) && !isNewer;
        if (timer !== undefined || writing) {
          if (writing) {
            // Only the pending write's revision can settle a superseded value
            if (!isEcho && (!isStale || revision)) {
              deferred = { key, value, revision, stale: isStale };
            }
          } else if (!isStale && (!isEcho || unacknowledged.length === 0)) {
            persisted = key;
          }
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
