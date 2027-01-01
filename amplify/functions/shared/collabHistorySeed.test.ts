import * as Y from "yjs";
import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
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
import { japaneseNumbersContent } from "../../seed/japaneseNumbersUnit";
import { japaneseVerbsContent } from "../../seed/japaneseVerbsUnit";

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
  it("does not read detached Yjs types while creating collaboration history", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      await seedCollabUnitHistory(
        "sandbox",
        [{ id: "unit-1", content: unitContent }],
        new MemoryStore(),
      );

      expect(
        warn.mock.calls.flat().some((value) =>
          String(value).includes(
            "Invalid access: Add Yjs type to a document before reading data.",
          ),
        ),
      ).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    ["Japanese verbs", japaneseVerbsContent],
    ["Japanese numbers", japaneseNumbersContent],
  ])("seeds the actual %s lesson without detached Yjs reads", async (_, content) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const store = new MemoryStore();
      const results = await seedCollabUnitHistory(
        "sandbox",
        [{ id: "unit-1", content: JSON.stringify(content) }],
        store,
      );
      expect(results).toEqual([{ id: "unit-1", status: "migrated" }]);
      const manifest = await store.get(collabKeys.manifest({
        env: "sandbox",
        docType: "unit",
        docId: "unit-1",
      }));
      expect(manifest).not.toBeNull();
      const checkpointKey = decodeCollabManifest(manifest!.body).checkpoint?.key;
      expect(checkpointKey).toBeTruthy();
      const checkpoint = await store.get(checkpointKey!);
      expect(checkpoint).not.toBeNull();
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, checkpoint!.body);
        expect(doc.get("root", Y.XmlText).length).toBeGreaterThan(0);
      } finally {
        doc.destroy();
      }
      expect(
        warn.mock.calls.flat().some((value) =>
          String(value).includes("Invalid access: Add Yjs type to a document before reading data."),
        ),
      ).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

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

  it("uses one Yjs module instance in the sandbox seed loader", () => {
    const processResult = spawnSync(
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
          const results = await seedCollabUnitHistory("sandbox", [
            { id: "unit-1", content: readFileSync(0, "utf8") },
          ], store);
          process.stdout.write(JSON.stringify(results));
        `,
      ],
      { input: unitContent, encoding: "utf8" },
    );
    expect(processResult.status, processResult.stderr).toBe(0);
    expect(JSON.parse(processResult.stdout)).toEqual([{ id: "unit-1", status: "migrated" }]);
    expect(processResult.stderr).not.toContain("Yjs was already imported");
    expect(processResult.stderr).not.toContain(
      "Invalid access: Add Yjs type to a document before reading data.",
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
