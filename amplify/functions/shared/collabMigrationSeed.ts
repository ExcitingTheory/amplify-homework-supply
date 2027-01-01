import { Y } from "../../../src/yjs/yjs";
import { createLexicalYjsSeedUpdate } from "./collabLexical";
import type { CollabDocType } from "./collabTicket";

function parseJsonRecord(value: unknown, label: string): Record<string, unknown> {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      throw new Error(`${label} must contain valid JSON`, { cause: error });
    }
  }
  if (parsed == null) return {};
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must contain a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

function mapSeedUpdate(
  maps: Record<string, Record<string, unknown>>,
): Uint8Array {
  const doc = new Y.Doc();
  try {
    for (const [mapName, values] of Object.entries(maps)) {
      const map = doc.getMap(mapName);
      for (const [key, value] of Object.entries(values)) {
        if (value !== undefined) map.set(key, value);
      }
    }
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

function fields(
  record: Record<string, unknown>,
  names: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    names
      .filter((name) => record[name] !== undefined)
      .map((name) => [name, record[name]]),
  );
}

export function createCollabJsonSeedUpdate(
  docType: CollabDocType,
  record: Record<string, unknown>,
  unitDraft?: string,
): Uint8Array | null {
  switch (docType) {
    case "unit":
      return unitDraft == null
        ? null
        : createLexicalYjsSeedUpdate(unitDraft);
    case "word":
      return mapSeedUpdate({
        metadata: fields(record, [
          "id",
          "phrase",
          "pronunciation",
          "definition",
          "audio",
          "rubyTags",
          "definitionAudio",
        ]),
      });
    case "question":
      return mapSeedUpdate({
        metadata: fields(record, [
          "id",
          "prompt",
          "hint",
          "answer",
          "audio",
        ]),
      });
    case "file": {
      const metadata = Object.fromEntries(
        Object.entries(record).filter(([key, value]) => {
          if (
            key.startsWith("_") ||
            key.includes("ID") ||
            key === "createdAt" ||
            key === "updatedAt"
          ) {
            return false;
          }
          return (
            value === null ||
            typeof value === "string" ||
            typeof value === "number" ||
            typeof value === "boolean"
          );
        }),
      );
      return mapSeedUpdate({ metadata });
    }
    case "workbook":
      return mapSeedUpdate({
        workbookData: parseJsonRecord(record.data, "Grade.data"),
        feedback: parseJsonRecord(record.feedback, "Grade.feedback"),
      });
    case "document":
      return mapSeedUpdate({
        metadata: {
          ...fields(record, [
            "id",
            "status",
            "filename",
            "s3Key",
            "pageCount",
            "fileSize",
            "mimeType",
            "sourceFormat",
            "uploadedAt",
          ]),
          ...parseJsonRecord(record.metadata, "Document.metadata"),
        },
      });
    case "parsedContent":
      return mapSeedUpdate({
        parsedContent: fields(record, [
          "vocabularyJSON",
          "summariesJSON",
          "objectivesJSON",
          "conceptsJSON",
          "questionsJSON",
          "pendingMediaJSON",
        ]),
      });
    default:
      return null;
  }
}
