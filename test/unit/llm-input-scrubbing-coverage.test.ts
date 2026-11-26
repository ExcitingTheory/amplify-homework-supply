import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import * as ts from "typescript";

const MODEL_CALLS = new Set(["generateText", "generateObject", "streamText"]);
const SOURCE_DIRS = ["app/actions", "app/api", "amplify/functions"];

function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") return [];
      return collectSourceFiles(path);
    }

    if (
      entry.isFile() &&
      /\.(ts|tsx|js|jsx)$/.test(entry.name) &&
      !/\.(test|stories)\.(ts|tsx|js|jsx)$/.test(entry.name)
    ) {
      return [path];
    }

    return [];
  });
}

function enclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | null {
  let current: ts.Node | undefined = node.parent;
  while (current && !ts.isFunctionLike(current)) {
    current = current.parent;
  }
  return current && ts.isFunctionLike(current) ? current : null;
}

describe("model input scrubbing coverage", () => {
  it("sanitizes data before every AI SDK text-generation call", () => {
    const sourceFiles = SOURCE_DIRS.flatMap(collectSourceFiles);
    const callSites: string[] = [];

    for (const filePath of sourceFiles) {
      const text = readFileSync(filePath, "utf8");
      if (!/\b(generateText|generateObject|streamText)\s*\(/.test(text)) {
        continue;
      }

      const sourceFile = ts.createSourceFile(
        filePath,
        text,
        ts.ScriptTarget.Latest,
        true,
      );

      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          MODEL_CALLS.has(node.expression.text)
        ) {
          const scope = enclosingFunction(node);
          const body = scope?.body;
          const prefix =
            body && body.getStart(sourceFile) < node.getStart(sourceFile)
              ? text.slice(body.getStart(sourceFile), node.getStart(sourceFile))
              : "";
          const label = `${relative(process.cwd(), filePath)}:${node.expression.text}`;

          callSites.push(label);
          expect(
            prefix,
            `${label} must sanitize prompt input earlier in its function`,
          ).toMatch(/\bsanitize(?:Input|PromptData)\s*\(/);
        }

        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    expect(callSites.length).toBeGreaterThan(0);
  });
});
