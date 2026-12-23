import * as Y from "yjs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  CollabWriteConflictError,
  type CollabObjectStore,
  type CollabStoredObject,
} from "./collabCompactor";
import {
  collabKeys,
  decodeCollabManifest,
} from "./collabStorage";
import { seedCollabUnitHistory } from "../../seed/collabHistorySeed";

class MemoryStore implements CollabObjectStore {
  readonly objects = new Map<string, CollabStoredObject>();

  async get(key: string): Promise<CollabStoredObject | null> {
    return this.objects.get(key) ?? null;
  }

  async put(
    key: string,
    body: Uint8Array,
    condition: { ifMatch: string } | { ifNoneMatch: true },
  ): Promise<void> {
    const current = this.objects.get(key);
    if (
      ("ifNoneMatch" in condition && current) ||
      ("ifMatch" in condition && current?.etag !== condition.ifMatch)
    ) {
      throw new CollabWriteConflictError();
    }
    this.objects.set(key, { body, etag: `"${key}"` });
  }

  async *listKeys(prefix: string): AsyncIterable<string> {
    for (const key of this.objects.keys()) {
      if (key.startsWith(prefix)) yield key;
    }
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const object = this.objects.get(fromKey);
    if (!object) throw new Error(`Missing collaboration object ${fromKey}`);
    this.objects.set(toKey, object);
    this.objects.delete(fromKey);
  }
}

const unitContent = JSON.stringify({
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: "Seeded collaboration content",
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
});

describe("seedCollabUnitHistory", () => {
  it("seeds and projects Unit content through the sandbox tsx loader", () => {
    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
          import { readFileSync } from "node:fs";
          import { tsImport } from "tsx/esm/api";
          const { seedCollabUnitHistory } = await tsImport("./amplify/seed/collabHistorySeed.ts", import.meta.url);
          const objects = new Map();
          const store = {
            get: async (key) => objects.get(key) ?? null,
            put: async (key, body) => objects.set(key, { body, etag: key }),
          };
          const content = readFileSync(0, "utf8");
          const results = await seedCollabUnitHistory("sandbox", [{ id: "unit-1", content }], store);
          const checkpoint = [...objects].find(([key]) => key.includes("/ckpt/"))[1].body;
          process.stdout.write(JSON.stringify({ results, checkpoint: Buffer.from(checkpoint).toString("base64") }));
        `,
      ],
      { input: unitContent, encoding: "utf8" },
    );
    const { results, checkpoint } = JSON.parse(output);
    expect(results).toEqual([{ id: "unit-1", status: "migrated" }]);
    const projection = execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
          import { readFileSync } from "node:fs";
          import { projectLexicalYjsUpdate } from "./amplify/functions/shared/collabLexical.ts";
          const update = Buffer.from(readFileSync(0, "utf8"), "base64");
          process.stdout.write(JSON.stringify(projectLexicalYjsUpdate(update)));
        `,
      ],
      { input: checkpoint, encoding: "utf8" },
    );
    const projected = JSON.parse(projection);
    expect(projected.root.children[0].children[0].text).toBe(
      "Seeded collaboration content",
    );
  });

  it("writes a readable initial checkpoint and manifest for seeded Unit content", async () => {
    const store = new MemoryStore();
    const [result] = await seedCollabUnitHistory(
      "sandbox",
      [{ id: "unit-1", content: unitContent }],
      store,
    );
    const location = {
      env: "sandbox",
      docType: "unit" as const,
      docId: "unit-1",
    };
    const manifestObject = await store.get(collabKeys.manifest(location));
    expect(manifestObject).not.toBeNull();
    const manifest = decodeCollabManifest(manifestObject!.body);
    expect(result).toEqual({ id: "unit-1", status: "migrated" });
    expect(manifest.checkpoint?.n).toBe(1);

    const checkpoint = await store.get(manifest.checkpoint!.key);
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, checkpoint!.body);
      expect(doc.get("root", Y.XmlText).length).toBeGreaterThan(0);
    } finally {
      doc.destroy();
    }
  });

  it("does not overwrite an existing collaboration history", async () => {
    const store = new MemoryStore();
    await seedCollabUnitHistory(
      "sandbox",
      [{ id: "unit-1", content: unitContent }],
      store,
    );

    await expect(
      seedCollabUnitHistory(
        "sandbox",
        [{ id: "unit-1", content: JSON.stringify({ root: {} }) }],
        store,
      ),
    ).resolves.toEqual([{ id: "unit-1", status: "already-initialized" }]);
  });
});
