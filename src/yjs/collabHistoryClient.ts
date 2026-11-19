import * as Y from "yjs";
import { getAmplifyClient } from "../utils/amplifyClient";
import {
  assembleCollabChunks,
  decodeCollabPersistPayload,
  type CollabPersistPayload,
} from "./collabPersist";

export interface CollabHistorySnapshot {
  stateVector: Uint8Array;
  updates: Uint8Array[];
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

export async function loadCollabHistory(
  docKey: string,
): Promise<CollabHistorySnapshot> {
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
    };
  }

  return loadRemoteHistory(docKey, docType, docId, true);
}

async function loadRemoteHistory(
  docKey: string,
  docType: string,
  docId: string,
  retry: boolean,
): Promise<CollabHistorySnapshot> {
  const response = await getAmplifyClient().queries.getCollabHistory({
    docType,
    docId,
    haveCheckpoint: 0,
    haveLogTs: 0,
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

  try {
    const [compactedUpdates, logs] = await Promise.all([
      Promise.all(
        [history.checkpointUrl, ...history.segmentUrls]
          .filter((url): url is string => typeof url === "string" && !!url)
          .map((url, index) => fetchBinary(url, `history checkpoint/segment ${index}`)),
      ),
      Promise.all(
        history.logUrls.map((url, index) => fetchBinary(url, `history log ${index}`)),
      ),
    ]);
    const updates = [...compactedUpdates, ...decodeLogs(logs)];
    // The mutable manifest can advance after URLs are issued. Use only the
    // immutable updates we actually loaded, including uncompacted logs.
    return {
      stateVector: Y.encodeStateVectorFromUpdate(Y.mergeUpdates(updates)),
      updates,
    };
  } catch (error) {
    const refreshable =
      error instanceof HistoryFetchError &&
      (error.status === 404 ||
        (error.status === 403 && Date.now() >= history.expiresAt));
    if (!retry || !refreshable) throw error;
    console.warn(
      `[collabHistoryClient] Refreshing history for ${docKey} after a failed download`,
      error,
    );
    return loadRemoteHistory(docKey, docType, docId, false);
  }
}
