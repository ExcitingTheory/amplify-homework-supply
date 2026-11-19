import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import {
  collabKeys,
  decodeCollabManifest,
  type CollabDocLocation,
} from "./collabStorage";
import {
  CollabWriteConflictError,
  type CollabObjectStore,
  type CollabStoredObject,
} from "./collabCompactor";
import { migrateCollabDocument } from "./collabMigrate";
import { createLexicalYjsSeedUpdate } from "./collabLexical";

class MemoryStore implements CollabObjectStore {
  readonly objects = new Map<string, Uint8Array>();

  async get(key: string): Promise<CollabStoredObject | null> {
    const body = this.objects.get(key);
    return body ? { body, etag: `"${key}"` } : null;
  }

  async put(
    key: string,
    body: Uint8Array,
    condition: { ifMatch: string } | { ifNoneMatch: true },
  ): Promise<void> {
    if ("ifNoneMatch" in condition && this.objects.has(key)) {
      throw new CollabWriteConflictError();
    }
    this.objects.set(key, body);
  }

  async *listKeys(prefix: string): AsyncIterable<string> {
    for (const key of this.objects.keys()) {
      if (key.startsWith(prefix)) yield key;
    }
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const body = this.objects.get(fromKey);
    if (!body) return;
    this.objects.set(toKey, body);
    this.objects.delete(fromKey);
  }
}

const location: CollabDocLocation = {
  env: "sandbox",
  docType: "workbook",
  docId: "grade-1",
};

function updateFor(key: string, value: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap("workbookData").set(key, value);
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

describe("collaboration migration", () => {
  it("merges legacy and S3 snapshots into an immutable checkpoint", async () => {
    const store = new MemoryStore();
    const legacy = updateFor("block-1", "done");
    const s3 = updateFor("block-2", "in-progress");

    const result = await migrateCollabDocument(
      location,
      {
        legacySnapshotBase64: Buffer.from(legacy).toString("base64"),
        s3Snapshots: [s3],
      },
      {
        store,
        createId: () => "00000000-0000-4000-8000-000000000001",
      },
    );

    expect(result).toMatchObject({
      status: "migrated",
      source: "legacy-and-s3",
      snapshotCount: 2,
    });
    expect(result.manifest.checkpoint?.n).toBe(1);
    expect(result.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(store.objects.has(collabKeys.manifest(location))).toBe(true);

    const checkpoint = await store.get(result.manifest.checkpoint!.key);
    expect(checkpoint).toBeDefined();
    const restored = new Y.Doc();
    Y.applyUpdate(restored, checkpoint!.body);
    expect(Object.fromEntries(restored.getMap("workbookData"))).toEqual({
      "block-1": "done",
      "block-2": "in-progress",
    });
    restored.destroy();
  });

  it("uses the supplied single-writer JSON seed when snapshots are absent", async () => {
    const store = new MemoryStore();

    const result = await migrateCollabDocument(
      location,
      { jsonSeedUpdate: updateFor("block-1", "done") },
      {
        store,
        createId: () => "00000000-0000-4000-8000-000000000002",
      },
    );

    expect(result).toMatchObject({
      status: "migrated",
      source: "json",
      snapshotCount: 1,
    });
  });

  it("uses the Unit JSON seed when a legacy snapshot has no Lexical root", async () => {
    const store = new MemoryStore();
    const oldSnapshot = new Y.Doc();
    oldSnapshot.getText("editorContent").insert(0, "legacy editor text");
    const legacySnapshotBase64 = Buffer.from(
      Y.encodeStateAsUpdate(oldSnapshot),
    ).toString("base64");
    const jsonSeedUpdate = createLexicalYjsSeedUpdate(
      JSON.stringify({
        root: {
          children: [
            {
              children: [
                {
                  detail: 0,
                  format: 0,
                  mode: "normal",
                  style: "",
                  text: "Current Unit draft",
                  type: "text",
                  version: 1,
                },
              ],
              direction: null,
              format: "",
              indent: 0,
              type: "paragraph",
              version: 1,
            },
          ],
          direction: null,
          format: "",
          indent: 0,
          type: "root",
          version: 1,
        },
      }),
    );
    const result = await migrateCollabDocument(
      { ...location, docType: "unit", docId: "unit-1" },
      { legacySnapshotBase64, jsonSeedUpdate },
      {
        store,
        createId: () => "00000000-0000-4000-8000-000000000004",
      },
    );
    const checkpoint = await store.get(result.manifest.checkpoint!.key);
    const restored = new Y.Doc();
    Y.applyUpdate(restored, checkpoint!.body);

    expect(result.source).toBe("legacy-and-json");
    expect(restored.get("root", Y.XmlText).length).toBeGreaterThan(0);
    oldSnapshot.destroy();
    restored.destroy();
  });

  it("does not decode sources or overwrite a document already initialized", async () => {
    const store = new MemoryStore();
    await migrateCollabDocument(
      location,
      { jsonSeedUpdate: updateFor("block-1", "done") },
      {
        store,
        createId: () => "00000000-0000-4000-8000-000000000003",
      },
    );

    const result = await migrateCollabDocument(
      location,
      { legacySnapshotBase64: "not-base64" },
      { store },
    );

    expect(result.status).toBe("already-initialized");
    expect(result.source).toBe("existing");
    expect(result.snapshotCount).toBe(0);
    const manifestObject = await store.get(collabKeys.manifest(location));
    expect(decodeCollabManifest(manifestObject!.body)).toEqual(result.manifest);
  });

  it("fails closed for malformed snapshots and missing migration sources", async () => {
    const malformedStore = new MemoryStore();
    await expect(
      migrateCollabDocument(
        location,
        { legacySnapshotBase64: "not-base64" },
        { store: malformedStore },
      ),
    ).rejects.toThrow("canonical base64");

    const emptyStore = new MemoryStore();
    await expect(
      migrateCollabDocument(location, {}, { store: emptyStore }),
    ).rejects.toThrow("No collaboration snapshots or JSON seed");
    expect(malformedStore.objects.size).toBe(0);
    expect(emptyStore.objects.size).toBe(0);
  });
});
