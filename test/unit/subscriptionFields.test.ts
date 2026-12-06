import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_SUBSCRIPTION_FIELDS,
  FILE_SUBSCRIPTION_FIELDS,
} from "../../amplify/functions/shared/subscriptionFields";

// AppSync builds subscription messages from the mutation's response, so a
// Lambda mutation that leaves out a field the browser subscribes to sends a
// broken message (or none). The browser's selections live in FilesContext.

const root = resolve(__dirname, "../..");
const fileContext = readFileSync(join(root, "src/context/fileContext.jsx"), "utf8");

/** Top-level field names of the selectionSet passed to Model.observeQuery. */
function observedFields(model: string): string[] {
  const match = fileContext.match(
    new RegExp(`models\\.${model}\\.observeQuery\\(\\{\\s*selectionSet:\\s*\\[([^\\]]*)\\]`),
  );
  if (!match) throw new Error(`No ${model}.observeQuery selectionSet in fileContext.jsx`);
  return [...match[1].matchAll(/"([\w.*]+)"/g)].map(([, field]) => field.split(".")[0]);
}

/** Top-level field names of a GraphQL selection body. */
function selectedFields(selection: string): string[] {
  const topLevel = selection.replace(/\{[^}]*\}/g, "");
  return topLevel.split(/\s+/).filter(Boolean);
}

describe("Lambda mutation selections", () => {
  it.each([
    ["File", FILE_SUBSCRIPTION_FIELDS],
    ["Document", DOCUMENT_SUBSCRIPTION_FIELDS],
  ])("return every %s field the browser subscribes to", (model, selection) => {
    expect(selectedFields(selection).sort()).toEqual([...new Set(observedFields(model))].sort());
  });

  it("use the shared fields in every File and Document mutation", () => {
    const functionsDir = join(root, "amplify/functions");
    const offenders: string[] = [];
    let mutations = 0;
    for (const name of readdirSync(functionsDir)) {
      let source: string;
      try {
        source = readFileSync(join(functionsDir, name, "handler.ts"), "utf8");
      } catch {
        continue;
      }
      for (const match of source.matchAll(/\b(create|update)(File|Document)\(input: \$input[^)]*\)\s*\{([^`]*?)\n\s*\}\s*\n\s*\}/g)) {
        const [, , model, body] = match;
        mutations += 1;
        if (!body.includes(`${model.toUpperCase()}_SUBSCRIPTION_FIELDS`)) {
          offenders.push(`${name}: ${match[1]}${model}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    expect(mutations).toBeGreaterThanOrEqual(12);
  });
});
