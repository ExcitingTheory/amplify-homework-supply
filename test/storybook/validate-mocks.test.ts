/**
 * @fileoverview Vitest test suite for validating Storybook mock data
 *
 * Validates all mock data files against their Zod schemas to ensure
 * data structure consistency and catch regressions.
 *
 * Run with: npm run storybook:validate-mocks
 *
 * @module test/storybook/validate-mocks
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import {
  chatMessagesSchema,
  chatMessageSchema,
} from "../../.github/skills/storybook-audit/schemas/chat.schema";
import { lexicalEditorStateSchema } from "../../.github/skills/storybook-audit/schemas/lexical.schema";
import {
  fileSchema,
  filesSchema,
} from "../../.github/skills/storybook-audit/schemas/file.schema";
import {
  gradeSchema,
  gradeDataSchema,
} from "../../.github/skills/storybook-audit/schemas/grade.schema";
import {
  wordSchema,
  wordsSchema,
  questionSchema,
  questionsSchema,
} from "../../.github/skills/storybook-audit/schemas/word.schema";

const MOCKS_DIR = path.resolve(process.cwd(), ".storybook/__mocks__");
const UI_DATA_DIR = path.join(MOCKS_DIR, "ui-data");

/**
 * Load and parse JSON file
 */
function loadJSON(filePath: string): any {
  const content = fs.readFileSync(filePath, "utf-8");
  return JSON.parse(content);
}

/**
 * Load and evaluate JavaScript module
 */
async function loadJS(filePath: string): Promise<any> {
  return import(filePath);
}

function expectSchemaSuccess(
  result: {
    success: boolean;
    error?: { issues: { path: (string | number)[]; message: string }[] };
  },
  label: string,
) {
  const details = result.success
    ? ""
    : Array.from(
        new Set(
          result.error?.issues.map((issue) => {
            const path =
              issue.path.filter((part) => typeof part !== "number").join(".") ||
              "<root>";
            return `${path}: ${issue.message}`;
          }) ?? [],
        ),
      ).join("\n");

  expect(result.success, details ? `${label}\n${details}` : label).toBe(true);
}

describe("Chat Mock Data Validation", () => {
  it("should validate chat-bot-2.0.json", () => {
    const chatData = loadJSON(path.join(UI_DATA_DIR, "chat-bot-2.0.json"));

    // Validate as array of messages
    const result = chatMessagesSchema.safeParse(chatData);

    expectSchemaSuccess(result, "chat-bot-2.0.json does not match its schema");
  });

  it("should validate chat-bot-2.1.json", () => {
    const chatData = loadJSON(path.join(UI_DATA_DIR, "chat-bot-2.1.json"));
    const result = chatMessagesSchema.safeParse(chatData);

    expectSchemaSuccess(result, "chat-bot-2.1.json does not match its schema");
  });

  it("should validate chat-bot-2.3.json", () => {
    const chatData = loadJSON(path.join(UI_DATA_DIR, "chat-bot-2.3.json"));
    const result = chatMessagesSchema.safeParse(chatData);

    expectSchemaSuccess(result, "chat-bot-2.3.json does not match its schema");
  });

  it("should validate individual message structure", () => {
    const chatData = loadJSON(path.join(UI_DATA_DIR, "chat-bot-2.0.json"));

    // Pick first message
    expect(chatData.length).toBeGreaterThan(0);
    const firstMessage = chatData[0];
    const result = chatMessageSchema.safeParse(firstMessage);

    expectSchemaSuccess(result, "chat message does not match its schema");
  });
});

describe("File Mock Data Validation", () => {
  it("should validate files.json", () => {
    const filesData = loadJSON(path.join(UI_DATA_DIR, "files.json"));
    const result = filesSchema.safeParse(filesData);

    expectSchemaSuccess(result, "files.json does not match its schema");
  });

  it("should validate file-details.json", () => {
    const fileData = loadJSON(path.join(UI_DATA_DIR, "file-details.json"));
    const result = fileSchema.safeParse(fileData);

    expectSchemaSuccess(result, "file-details.json does not match its schema");
  });
});

describe("Grade Mock Data Validation", () => {
  it("should validate grade-examples.js exports", async () => {
    const gradeModule = await loadJS(path.join(MOCKS_DIR, "grade-examples.js"));

    expect(gradeModule.inProgressGrade).toBeDefined();
    expect(gradeModule.completeHighScoreGrade).toBeDefined();
    const inProgressResult = gradeSchema.safeParse(gradeModule.inProgressGrade);
    const completeResult = gradeSchema.safeParse(
      gradeModule.completeHighScoreGrade,
    );

    expectSchemaSuccess(inProgressResult, "In-progress grade is invalid");
    expectSchemaSuccess(completeResult, "Complete grade is invalid");
  });

  it("should validate grade data structure (parsed JSON)", async () => {
    const gradeModule = await loadJS(path.join(MOCKS_DIR, "grade-examples.js"));

    expect(gradeModule.inProgressGrade?.data).toBeDefined();
    const gradeData = JSON.parse(gradeModule.inProgressGrade.data);
    const result = gradeDataSchema.safeParse(gradeData);

    expectSchemaSuccess(result, "In-progress grade data is invalid");
  });
});

describe("Word/Dictionary Mock Data Validation", () => {
  it("should validate mockWordData.js exports", async () => {
    const wordModule = await loadJS(path.join(MOCKS_DIR, "mockWordData.js"));

    expect(wordModule.MOCK_WORDS_ALL).toBeDefined();
    const result = wordsSchema.safeParse(wordModule.MOCK_WORDS_ALL);

    expectSchemaSuccess(result, "mock words do not match their schema");
  });

  it("should validate mockQuestionData.js exports", async () => {
    const questionModule = await loadJS(
      path.join(MOCKS_DIR, "mockQuestionData.js"),
    );

    expect(questionModule.MOCK_QUESTIONS_ALL).toBeDefined();
    const result = questionsSchema.safeParse(questionModule.MOCK_QUESTIONS_ALL);

    expectSchemaSuccess(result, "mock questions do not match their schema");
  });
});

describe("Lexical Editor State Validation", () => {
  it("should validate editor state in index-page-examples.js", async () => {
    const indexModule = await loadJS(
      path.join(MOCKS_DIR, "index-page-examples.js"),
    );

    expect(indexModule.mockUnits).toBeDefined();
    const unitsWithData = Object.values(indexModule.mockUnits).filter(
      (unit: any) => unit.data,
    );
    expect(unitsWithData.length).toBeGreaterThan(0);

    unitsWithData.forEach((unit: any, index: number) => {
      const editorState = JSON.parse(unit.data);
      const result = lexicalEditorStateSchema.safeParse(editorState);

      expectSchemaSuccess(result, `Unit ${index} editor state is invalid`);
    });
  });
});

describe("Mock Data File Existence", () => {
  const requiredMockFiles = [
    "chatMockData.js",
    "mockFileData.js",
    "mockWordData.js",
    "mockQuestionData.js",
    "grade-examples.js",
    "index-page-examples.js",
    "ui-data/chat-bot-2.0.json",
    "ui-data/chat-bot-2.1.json",
    "ui-data/chat-bot-2.3.json",
    "ui-data/files.json",
    "ui-data/file-details.json",
  ];

  requiredMockFiles.forEach((file) => {
    it(`should have ${file}`, () => {
      const filePath = path.join(MOCKS_DIR, file);
      expect(fs.existsSync(filePath)).toBe(true);
    });
  });
});

describe("Component Type Compatibility", () => {
  it("should validate chat message structure matches ChatSidebar expectations", () => {
    const chatData = loadJSON(path.join(UI_DATA_DIR, "chat-bot-2.0.json"));

    // ChatSidebar expects messages with 'parts' array (not 'content' string)
    chatData.forEach((msg: any, index: number) => {
      expect(
        msg.parts,
        `Message ${index} should have parts array`,
      ).toBeDefined();
      expect(
        Array.isArray(msg.parts),
        `Message ${index} parts should be array`,
      ).toBe(true);

      // Should NOT have deprecated 'content' field
      expect(msg.content).toBeUndefined();

      // Parts should have correct structure
      if (msg.parts.length > 0) {
        const textParts = msg.parts.filter((p: any) => p.type === "text");
        textParts.forEach((part: any) => {
          expect(part.text).toBeDefined();
          expect(typeof part.text).toBe("string");
        });
      }
    });
  });

  it("should validate File model structure matches component expectations", () => {
    const filesData = loadJSON(path.join(UI_DATA_DIR, "files.json"));

    // Files should have required fields
    filesData.forEach((file: any) => {
      expect(file.id, "File should have id").toBeDefined();
      expect(file.name, "File should have name").toBeDefined();
      expect(file.key, "File should have S3 key").toBeDefined();
      expect(file.type, "File should have type").toBeDefined();
      expect(["public", "protected", "private"]).toContain(file.level);
    });
  });

  it("should validate Grade.data structure is parseable and correct", async () => {
    const gradeModule = await loadJS(path.join(MOCKS_DIR, "grade-examples.js"));

    expect(gradeModule.inProgressGrade?.data).toBeDefined();
    const gradeData = JSON.parse(gradeModule.inProgressGrade.data);

    // Should be an object keyed by block IDs
    expect(typeof gradeData).toBe("object");

    // Each block should have complete and accuracy fields
    Object.entries(gradeData).forEach(
      ([blockId, blockGrade]: [string, any]) => {
        expect(blockId).toBeTruthy();
        expect(blockGrade).toHaveProperty("complete");
        expect(blockGrade).toHaveProperty("accuracy");
        expect(typeof blockGrade.complete).toBe("boolean");
        expect(typeof blockGrade.accuracy).toBe("number");
        expect(blockGrade.accuracy).toBeGreaterThanOrEqual(0);
        expect(blockGrade.accuracy).toBeLessThanOrEqual(100);
      },
    );
  });
});
