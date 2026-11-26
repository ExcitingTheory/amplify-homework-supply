/**
 * Uploads queued offline changes. Shared by sign-out, which tries to upload
 * a student's unsynced answers before it clears this browser.
 */

import { getPendingCount, processQueue, type SyncResult } from "./SyncQueue";

/** Runs one queued mutation with the Amplify Data client. Throws on failure. */
export async function executeSyncOperation(
  model: string,
  operation: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const { generateClient } = await import("aws-amplify/data");
  const client = generateClient() as any;

  if (model === "Grade" && operation === "update" && payload.id) {
    const { syncGradeWithConflictResolution } = await import(
      "./conflictResolution"
    );
    const gradeData = payload.data
      ? typeof payload.data === "string"
        ? JSON.parse(payload.data)
        : payload.data
      : {};
    await syncGradeWithConflictResolution(
      client,
      payload.id as string,
      gradeData,
      payload._version as number | undefined,
      payload.outsideSectionDateRange as boolean | undefined,
    );
    return;
  }

  const modelClient = client.models[model];
  if (!modelClient) throw new Error(`Unsupported sync model: ${model}`);
  if (operation === "update") {
    await modelClient.update(payload);
  } else if (operation === "create") {
    await modelClient.create(payload);
  } else if (operation === "delete") {
    await modelClient.delete({ id: payload.id, _version: payload._version });
  }
}

/** Uploads everything in the queue that can be uploaded now. */
export function flushSyncQueue(): Promise<SyncResult> {
  return processQueue(executeSyncOperation);
}

/**
 * Number of offline changes still waiting to upload. Reads nothing (and
 * creates no database) when the browser has no offline store yet.
 */
export async function countUnsyncedChanges(): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  if (typeof indexedDB.databases === "function") {
    try {
      const databases = await indexedDB.databases();
      if (!databases.some((db) => db.name === "OfflineDataStore")) return 0;
    } catch {
      // Fall through and open the store.
    }
  }
  try {
    return await getPendingCount();
  } catch {
    return 0;
  }
}
