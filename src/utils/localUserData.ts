/**
 * Removes what a signed-in user leaves behind in this browser: offline copies
 * of their work, collaboration copies, cached pages and media, drafts.
 * Students share school computers and Chromebooks, so whatever one student
 * leaves here is readable by the next person on the same browser profile.
 *
 * Runs at sign-out, and on sign-in when the browser last held someone else's
 * data (people often leave without signing out).
 */

const OWNER_KEY = "hs.localDataOwner";
const PENDING_KEY = "hs.localDataWipePending";
const OFFLINE_DB = "OfflineDataStore";
const DELETE_TIMEOUT_MS = 5000;

// Used when the browser can't list its databases (indexedDB.databases()).
const KNOWN_DATABASES = [
  OFFLINE_DB,
  "search-bundles",
  "HomeworkSupplyTemporaryAudio",
];

// No user data, and the service worker holds serwist-expiration open.
const KEEP_DATABASE = /^(?:serwist|workbox)-|webllm|mlc|transformers/i;

// Caches of public files only: app code, fonts, model weights.
const KEEP_CACHE_NAMES = new Set([
  "fonts-cache",
  "pdf-worker-cache",
  "google-fonts-stylesheets",
  "google-fonts-webfonts",
  "static-font-assets",
  "static-js-assets",
  "static-style-assets",
  "next-static-js-assets",
]);

export function isPublicCache(name: string): boolean {
  return (
    name.startsWith("serwist-precache") ||
    KEEP_CACHE_NAMES.has(name) ||
    /webllm|mlc|transformers/i.test(name)
  );
}

// Display and device preferences that say nothing about the user.
const KEEP_LOCAL_KEYS = new Set([
  OWNER_KEY,
  PENDING_KEY,
  "preferredLocale",
  "appShell.navCollapsed",
  "appShell.navHidden",
  "pdfViewer.darkPages",
  "debug-mode-enabled",
  "hw-narrative-banner-collapsed",
  "fileManager2_activeTab",
  "homework-supply:first-run-complete",
]);
// MUI colour scheme, and Amplify's remembered-device keys (sign-out already
// removed the tokens).
const KEEP_LOCAL_PREFIXES = [
  "mui-",
  "CognitoIdentityServiceProvider.",
  "com.amplify.",
  "amplify-",
];
const KEEP_SESSION_KEYS = new Set(["returnUrl"]);

export function isKeptStorageKey(
  key: string,
  storage: "local" | "session",
): boolean {
  if (storage === "session") return KEEP_SESSION_KEYS.has(key);
  return (
    KEEP_LOCAL_KEYS.has(key) ||
    KEEP_LOCAL_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

export interface ClearLocalUserDataOptions {
  /**
   * Keep the queue of answers waiting to upload (default true), so they
   * still reach the server when the same student signs in again. Pass false
   * to delete them too: the student chose to, or the data is someone else's.
   */
  keepUnsyncedWork?: boolean;
}

let running: Promise<boolean> = Promise.resolve(true);

/**
 * Clears this user's data from the browser. Resolves true when everything
 * was removed; false when a database was still in use, in which case the
 * next sign-in on this browser finishes the job.
 */
export function clearLocalUserData(
  options: ClearLocalUserDataOptions = {},
): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(true);
  const keepUnsyncedWork = options.keepUnsyncedWork !== false;
  // One wipe at a time: two at once would block each other's deletes.
  running = running.catch(() => false).then(() => wipe(keepUnsyncedWork));
  return running;
}

async function wipe(keepUnsyncedWork: boolean): Promise<boolean> {
  const results = await Promise.all([
    clearDatabases(keepUnsyncedWork),
    clearCaches(),
  ]);
  clearStorage(window.localStorage, "local");
  clearStorage(window.sessionStorage, "session");

  const complete = results.every(Boolean);
  if (complete) {
    removeKey(PENDING_KEY);
  } else {
    // A full wipe that didn't finish stays a full wipe on the retry.
    const mode =
      !keepUnsyncedWork || readKey(PENDING_KEY) === "all" ? "all" : "keep";
    writeKey(PENDING_KEY, mode);
  }
  return complete;
}

async function clearDatabases(keepUnsyncedWork: boolean): Promise<boolean> {
  if (typeof indexedDB === "undefined") return true;

  let names = KNOWN_DATABASES;
  if (typeof indexedDB.databases === "function") {
    try {
      const listed = await indexedDB.databases();
      names = listed
        .map((db) => db.name)
        .filter((name): name is string => Boolean(name));
    } catch {
      // Use the known names.
    }
  }

  const { closeOfflineDataStore, clearOfflineDataExceptSyncQueue } =
    await import("../offline/OfflineDataStore");

  const results = await Promise.all(
    names
      .filter((name) => !KEEP_DATABASE.test(name))
      .map(async (name) => {
        if (name === OFFLINE_DB && keepUnsyncedWork) {
          try {
            await clearOfflineDataExceptSyncQueue();
            return true;
          } catch (error) {
            console.warn("[localUserData] Could not clear offline data:", error);
            return false;
          }
        }
        if (name === OFFLINE_DB) closeOfflineDataStore();
        return deleteDatabase(name);
      }),
  );
  return results.every(Boolean);
}

function deleteDatabase(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok) console.warn(`[localUserData] Could not delete database ${name}`);
      resolve(ok);
    };
    // A connection that ignores the close request leaves the delete pending.
    const timer = setTimeout(() => finish(false), DELETE_TIMEOUT_MS);
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => finish(true);
      request.onerror = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

async function clearCaches(): Promise<boolean> {
  if (typeof caches === "undefined") return true;
  try {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => !isPublicCache(name)).map((name) => caches.delete(name)),
    );
    return true;
  } catch (error) {
    console.warn("[localUserData] Could not clear caches:", error);
    return false;
  }
}

function clearStorage(storage: Storage, kind: "local" | "session"): void {
  try {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    for (const key of keys) {
      if (key !== null && !isKeptStorageKey(key, kind)) storage.removeItem(key);
    }
  } catch (error) {
    console.warn(`[localUserData] Could not clear ${kind}Storage:`, error);
  }
}

/**
 * Call once the signed-in user is known, before their data loads. Clears
 * what an earlier user left, finishes an interrupted wipe, then records this
 * user as the owner of what the browser stores from now on.
 */
export async function reconcileLocalDataOwner(sub: string): Promise<void> {
  if (typeof window === "undefined" || !sub) return;
  const owner = readKey(OWNER_KEY);
  const pending = readKey(PENDING_KEY);
  try {
    if (owner && owner !== sub) {
      // Someone else's data, including answers they never uploaded.
      await clearLocalUserData({ keepUnsyncedWork: false });
    } else if (!owner || pending) {
      // No owner on record: data from before this check existed, or an
      // earlier sign-out already cleared everything. Either way it's cheap.
      await clearLocalUserData({ keepUnsyncedWork: pending !== "all" });
    }
  } catch (error) {
    console.warn("[localUserData] Could not clear an earlier user's data:", error);
  }
  writeKey(OWNER_KEY, sub);
}

/** After a full wipe nothing is left to own. */
export function forgetLocalDataOwner(): void {
  removeKey(OWNER_KEY);
}

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode quota); nothing to record.
  }
}

function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable.
  }
}
