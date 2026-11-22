import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import { getAmplifyClient } from "../utils/amplifyClient";
import {
  assembleCollabChunks,
  decodeCollabPersistPayload,
  type CollabPersistPayload,
} from "./collabPersist";

export interface CollabHistorySnapshot {
  stateVector: Uint8Array;
  updates: Uint8Array[];
  logCursor: string | null;
}

export interface CollabHistoryProgress {
  stateVector: Uint8Array;
  logCursor: string | null;
}

function parseDocKey(docKey: string): { docType: string; docId: string } {
  const separator = docKey.indexOf(":");
  if (separator <= 0 || separator === docKey.length - 1) {
    throw new Error(`Invalid collaboration document key: ${docKey}`);
  }
  return {
    docType: docKey.slice(0, separator),
    docId: docKey.slice(separator + 1),
  };
}

class HistoryFetchError extends Error {
  constructor(
    readonly status: number,
    resource: string,
    statusText: string,
  ) {
    super(`Unable to load collaboration ${resource} (${status} ${statusText})`);
  }
}

async function fetchBinary(url: string, resource: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new HistoryFetchError(response.status, resource, response.statusText);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function decodeLogs(logs: Uint8Array[]): Uint8Array[] {
  const updates: Uint8Array[] = [];
  const chunks = new Map<
    string,
    Array<Extract<CollabPersistPayload, { type: "chunk" }>>
  >();
  for (const log of logs) {
    const payload = decodeCollabPersistPayload(log);
    if (payload.type === "update") {
      updates.push(payload.update);
    } else {
      const parts = chunks.get(payload.messageId) ?? [];
      parts.push(payload);
      chunks.set(payload.messageId, parts);
    }
  }
  for (const [messageId, parts] of chunks) {
    const assembled = assembleCollabChunks(parts);
    if (!assembled) {
      throw new Error(`Incomplete collaboration history chunks for ${messageId}`);
    }
    const payload = decodeCollabPersistPayload(assembled);
    if (payload.type !== "update") {
      throw new Error("Nested chunk frame in collaboration history");
    }
    updates.push(payload.update);
  }
  return updates;
}

function mergeStateVectors(vectors: Uint8Array[]): Uint8Array {
  const merged = new Map<number, number>();
  for (const vector of vectors) {
    for (const [clientId, clock] of Y.decodeStateVector(vector)) {
      merged.set(clientId, Math.max(clock, merged.get(clientId) ?? 0));
    }
  }
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, merged.size);
  for (const [clientId, clock] of [...merged].sort(([a], [b]) => b - a)) {
    encoding.writeVarUint(encoder, clientId);
    encoding.writeVarUint(encoder, clock);
  }
  return encoding.toUint8Array(encoder);
}

function decodeStateVector(bytes: number[] | null | undefined): Uint8Array {
  if (
    !Array.isArray(bytes) ||
    bytes.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)
  ) {
    throw new Error("getCollabHistory returned an invalid state vector");
  }
  return Uint8Array.from(bytes);
}

export async function loadCollabHistory(
  docKey: string,
  progress: CollabHistoryProgress = {
    stateVector: new Uint8Array([0]),
    logCursor: null,
  },
): Promise<CollabHistorySnapshot> {
  if (progress.logCursor !== null && !progress.logCursor) {
    throw new Error("Collaboration history cursor must be a non-empty S3 key");
  }
  const { docType, docId } = parseDocKey(docKey);
  const localEndpoint = process.env.NEXT_PUBLIC_COLLAB_LOCAL_ENDPOINT;
  if (localEndpoint) {
    const localSubject =
      process.env.NEXT_PUBLIC_COLLAB_LOCAL_SUBJECT || "local-user";
    const url = new URL("/history", localEndpoint);
    url.searchParams.set("docKey", docKey);
    const response = await fetch(url, {
      headers: { "x-collab-local-subject": localSubject },
    });
    if (!response.ok) {
      throw new Error(
        `Unable to load local collaboration history (${response.status} ${response.statusText})`,
      );
    }
    const update = new Uint8Array(await response.arrayBuffer());
    return {
      stateVector: Y.encodeStateVectorFromUpdate(update),
      updates: [update],
      logCursor: null,
    };
  }

  return loadRemoteHistory(docKey, docType, docId, progress, true);
}

async function loadRemoteHistory(
  docKey: string,
  docType: string,
  docId: string,
  progress: CollabHistoryProgress,
  retry: boolean,
): Promise<CollabHistorySnapshot> {
  let expiresAt = 0;
  try {
    const updates: Uint8Array[] = [];
    const logs: Uint8Array[] = [];
    const stateVectors = [progress.stateVector];
    let cursor = progress.logCursor;
    const seenCursors = new Set<string>();

    while (true) {
      const response = await getAmplifyClient().queries.getCollabHistory({
        docType,
        docId,
        ...(cursor
          ? { logCursor: cursor }
          : { haveCheckpoint: 0, haveLogTs: 0 }),
      });
      if (response.errors?.length) {
        throw new AggregateError(
          response.errors.map((error) => new Error(error.message)),
          `Unable to load history for ${docKey}`,
        );
      }
      const history = response.data;
      if (!history) {
        throw new Error(`getCollabHistory returned no data for ${docKey}`);
      }
      expiresAt = history.expiresAt;
      stateVectors.push(decodeStateVector(history.stateVector));

      const [compactedUpdates, pageLogs] = await Promise.all([
        Promise.all(
          [history.checkpointUrl, ...history.segmentUrls]
            .filter((url): url is string => typeof url === "string" && !!url)
            .map((url, index) =>
              fetchBinary(url, `history checkpoint/segment ${index}`),
            ),
        ),
        Promise.all(
          history.logUrls.map((url, index) =>
            fetchBinary(url, `history log ${index}`),
          ),
        ),
      ]);
      updates.push(...compactedUpdates);
      logs.push(...pageLogs);

      const nextCursor = history.nextLogCursor ?? cursor;
      if (!history.hasMoreLogs) {
        cursor = nextCursor;
        break;
      }
      if (!nextCursor || nextCursor === cursor || seenCursors.has(nextCursor)) {
        throw new Error("getCollabHistory returned a non-advancing log cursor");
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    updates.push(...decodeLogs(logs));
    const appliedUpdates = updates.length
      ? Y.encodeStateVectorFromUpdate(Y.mergeUpdates(updates))
      : new Uint8Array([0]);
    // The mutable manifest may advance between pages. Merge only the vectors
    // represented by the local snapshot, each page's manifest, and fetched logs.
    return {
      stateVector: mergeStateVectors([...stateVectors, appliedUpdates]),
      updates,
      logCursor: cursor,
    };
  } catch (error) {
    const refreshable =
      error instanceof HistoryFetchError &&
      (error.status === 404 ||
        (error.status === 403 && Date.now() >= expiresAt));
    if (!retry || !refreshable) throw error;
    console.warn(
      `[collabHistoryClient] Refreshing history for ${docKey} after a failed download`,
      error,
    );
    return loadRemoteHistory(docKey, docType, docId, progress, false);
  }
}
