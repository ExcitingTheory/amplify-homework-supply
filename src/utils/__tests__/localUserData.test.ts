import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const offlineStore = vi.hoisted(() => ({
  closeOfflineDataStore: vi.fn(),
  clearOfflineDataExceptSyncQueue: vi.fn(),
}));
vi.mock("../../offline/OfflineDataStore", () => offlineStore);

import {
  clearLocalUserData,
  forgetLocalDataOwner,
  reconcileLocalDataOwner,
} from "../localUserData";

/** A fake indexedDB whose deletes succeed unless the name is listed as blocked. */
function stubIndexedDB(names: string[], blocked: string[] = []) {
  const deleted: string[] = [];
  vi.stubGlobal("indexedDB", {
    databases: vi.fn(async () => names.map((name) => ({ name, version: 1 }))),
    deleteDatabase: vi.fn((name: string) => {
      const request: { onsuccess?: () => void; onerror?: () => void } = {};
      if (!blocked.includes(name)) {
        queueMicrotask(() => {
          deleted.push(name);
          request.onsuccess?.();
        });
      }
      return request;
    }),
  });
  return deleted;
}

function stubCaches(names: string[]) {
  const deleted: string[] = [];
  vi.stubGlobal("caches", {
    keys: vi.fn(async () => names),
    delete: vi.fn(async (name: string) => {
      deleted.push(name);
      return true;
    }),
  });
  return deleted;
}

const USER_DATABASES = [
  "OfflineDataStore",
  "search-bundles",
  "HomeworkSupplyTemporaryAudio",
  "collab:chat:abc",
  "serwist-expiration",
];

const CACHES = [
  "serwist-precache-v2-https://app.example/",
  "fonts-cache",
  "next-static-js-assets",
  "webllm/model",
  "transformers-cache",
  "s3-media-v4",
  "api-cache",
  "others",
  "next-data",
  "offline-workbook-shells",
  "cross-origin",
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  offlineStore.clearOfflineDataExceptSyncQueue.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("clearLocalUserData", () => {
  it("clears the user's data and keeps public files and preferences", async () => {
    const deletedDatabases = stubIndexedDB(USER_DATABASES);
    const deletedCaches = stubCaches(CACHES);
    localStorage.setItem("hs.themeDrafts.v1", "{}");
    localStorage.setItem("application.draft", "saved");
    localStorage.setItem("preferredLocale", "ja");
    localStorage.setItem("mui-mode", "dark");
    localStorage.setItem("CognitoIdentityServiceProvider.other-client.user.deviceKey", "d");
    sessionStorage.setItem("draft_file-1", "unsent essay");
    sessionStorage.setItem("returnUrl", "/en/sections");

    await expect(clearLocalUserData()).resolves.toBe(true);

    // Answers waiting to upload survive; the rest of the offline store goes.
    expect(offlineStore.clearOfflineDataExceptSyncQueue).toHaveBeenCalledOnce();
    expect(deletedDatabases.sort()).toEqual(
      ["HomeworkSupplyTemporaryAudio", "collab:chat:abc", "search-bundles"],
    );
    expect(deletedCaches.sort()).toEqual(
      ["api-cache", "cross-origin", "next-data", "offline-workbook-shells", "others", "s3-media-v4"],
    );
    expect(localStorage.getItem("hs.themeDrafts.v1")).toBeNull();
    expect(localStorage.getItem("application.draft")).toBeNull();
    expect(localStorage.getItem("preferredLocale")).toBe("ja");
    expect(localStorage.getItem("mui-mode")).toBe("dark");
    expect(
      localStorage.getItem("CognitoIdentityServiceProvider.other-client.user.deviceKey"),
    ).toBe("d");
    expect(sessionStorage.getItem("draft_file-1")).toBeNull();
    expect(sessionStorage.getItem("returnUrl")).toBe("/en/sections");
  });

  it("deletes unsynced answers too when asked", async () => {
    const deletedDatabases = stubIndexedDB(USER_DATABASES);
    stubCaches([]);

    await expect(clearLocalUserData({ keepUnsyncedWork: false })).resolves.toBe(true);

    expect(offlineStore.closeOfflineDataStore).toHaveBeenCalled();
    expect(offlineStore.clearOfflineDataExceptSyncQueue).not.toHaveBeenCalled();
    expect(deletedDatabases).toContain("OfflineDataStore");
  });

  it("falls back to the known database names when the browser can't list them", async () => {
    stubCaches([]);
    const deleteDatabase = vi.fn((name: string) => {
      const request: { onsuccess?: () => void } = {};
      queueMicrotask(() => request.onsuccess?.());
      return request;
    });
    vi.stubGlobal("indexedDB", { deleteDatabase });

    await clearLocalUserData({ keepUnsyncedWork: false });

    expect(deleteDatabase.mock.calls.map(([name]) => name).sort()).toEqual(
      ["HomeworkSupplyTemporaryAudio", "OfflineDataStore", "search-bundles"],
    );
  });

  it("marks the wipe unfinished when a database stays in use", async () => {
    vi.useFakeTimers();
    stubIndexedDB(USER_DATABASES, ["collab:chat:abc"]);
    stubCaches([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = clearLocalUserData({ keepUnsyncedWork: false });
    // Wait until all four deletes have started, then let the timeout pass.
    await vi.waitFor(() => expect(indexedDB.deleteDatabase).toHaveBeenCalledTimes(4));
    await vi.advanceTimersByTimeAsync(5000);

    await expect(result).resolves.toBe(false);
    expect(localStorage.getItem("hs.localDataWipePending")).toBe("all");
  });
});

describe("reconcileLocalDataOwner", () => {
  it("leaves the browser alone for the same user", async () => {
    stubIndexedDB(USER_DATABASES);
    const deletedCaches = stubCaches(CACHES);
    localStorage.setItem("hs.localDataOwner", "student-a");
    localStorage.setItem("hs.themeDrafts.v1", "{}");

    await reconcileLocalDataOwner("student-a");

    expect(deletedCaches).toEqual([]);
    expect(localStorage.getItem("hs.themeDrafts.v1")).toBe("{}");
  });

  it("clears everything another user left, unsynced answers included", async () => {
    const deletedDatabases = stubIndexedDB(USER_DATABASES);
    stubCaches(CACHES);
    localStorage.setItem("hs.localDataOwner", "student-a");

    await reconcileLocalDataOwner("student-b");

    expect(deletedDatabases).toContain("OfflineDataStore");
    expect(localStorage.getItem("hs.localDataOwner")).toBe("student-b");
  });

  it("clears unowned data but keeps the upload queue", async () => {
    const deletedDatabases = stubIndexedDB(USER_DATABASES);
    stubCaches(CACHES);

    await reconcileLocalDataOwner("student-a");

    expect(offlineStore.clearOfflineDataExceptSyncQueue).toHaveBeenCalledOnce();
    expect(deletedDatabases).not.toContain("OfflineDataStore");
    expect(localStorage.getItem("hs.localDataOwner")).toBe("student-a");
  });

  it("finishes an interrupted full wipe for the same user", async () => {
    const deletedDatabases = stubIndexedDB(USER_DATABASES);
    stubCaches([]);
    localStorage.setItem("hs.localDataOwner", "student-a");
    localStorage.setItem("hs.localDataWipePending", "all");

    await reconcileLocalDataOwner("student-a");

    expect(deletedDatabases).toContain("OfflineDataStore");
    expect(localStorage.getItem("hs.localDataWipePending")).toBeNull();
  });

  it("forgets the owner after a full sign-out wipe", () => {
    localStorage.setItem("hs.localDataOwner", "student-a");
    forgetLocalDataOwner();
    expect(localStorage.getItem("hs.localDataOwner")).toBeNull();
  });
});
