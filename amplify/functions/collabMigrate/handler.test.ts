import { describe, expect, it } from "vitest";
import {
  CollabWriteConflictError,
  type CollabObjectStore,
  type CollabStoredObject,
} from "../shared/collabCompactor";
import {
  decodeProgress,
  loadProgress,
  migrationLimit,
  saveProgress,
  type MigrationProgress,
} from "./handler";

class MemoryStore implements CollabObjectStore {
  private readonly objects = new Map<string, CollabStoredObject>();
  private nextEtag = 0;

  async get(key: string): Promise<CollabStoredObject | null> {
    return this.objects.get(key) ?? null;
  }

  async put(
    key: string,
    body: Uint8Array,
    condition: { ifMatch: string } | { ifNoneMatch: true },
  ): Promise<void> {
    const existing = this.objects.get(key);
    if (
      ("ifNoneMatch" in condition && existing) ||
      ("ifMatch" in condition && existing?.etag !== condition.ifMatch)
    ) {
      throw new CollabWriteConflictError();
    }
    this.objects.set(key, {
      body: body.slice(),
      etag: `"${++this.nextEtag}"`,
    });
  }

  async *listKeys(): AsyncIterable<string> {}

  async move(): Promise<void> {}
}

describe("collaboration migration handler cursor", () => {
  it("defaults the batch limit and rejects invalid bounds", () => {
    expect(migrationLimit(undefined)).toBe(50);
    expect(migrationLimit(250)).toBe(250);
    expect(() => migrationLimit(0)).toThrow("maxRecords");
    expect(() => migrationLimit(251)).toThrow("maxRecords");
    expect(() => migrationLimit(1.5)).toThrow("maxRecords");
  });

  it("loads and conditionally advances a resumable cursor", async () => {
    const store = new MemoryStore();
    const key = "collab/sandbox/migration/progress.json";
    const initial = await loadProgress(store, key);
    expect(initial).toEqual({
      progress: { version: 1, modelIndex: 0 },
      etag: null,
    });

    const pageProgress: MigrationProgress = {
      version: 1,
      modelIndex: 0,
      exclusiveStartKey: { id: "unit-1" },
    };
    const firstEtag = await saveProgress(
      store,
      key,
      pageProgress,
      initial.etag,
    );
    const resumed = await loadProgress(store, key);
    expect(resumed).toEqual({ progress: pageProgress, etag: firstEtag });

    const completedModelProgress: MigrationProgress = {
      version: 1,
      modelIndex: 1,
    };
    const secondEtag = await saveProgress(
      store,
      key,
      completedModelProgress,
      resumed.etag,
    );
    expect((await loadProgress(store, key)).progress).toEqual(
      completedModelProgress,
    );
    expect(secondEtag).not.toBe(firstEtag);
    await expect(
      saveProgress(store, key, pageProgress, firstEtag),
    ).rejects.toThrow("Another collaboration migration invocation advanced");
  });

  it("rejects malformed or out-of-range stored cursors", () => {
    expect(() => decodeProgress(new TextEncoder().encode("{"))).toThrow(
      "Collaboration migration progress is malformed",
    );
    expect(() =>
      decodeProgress(
        new TextEncoder().encode(
          JSON.stringify({ version: 1, modelIndex: 99 }),
        ),
      ),
    ).toThrow("Collaboration migration progress is out of range");
  });
});
