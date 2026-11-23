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
import { z } from "zod";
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
  embeddingInfoSchema,
  wordSchema,
  questionSchema,
} from "../../.github/skills/storybook-audit/schemas/word.schema";

const MOCKS_DIR = path.resolve(process.cwd(), ".storybook/__mocks__");
const UI_DATA_DIR = path.join(MOCKS_DIR, "ui-data");

const fixtureEmbeddingSchema = embeddingInfoSchema.extend({
  model: z.string().min(1),
  dimensions: z.number().int().positive(),
  version: z.number().int().nonnegative(),
});

const wordFixtureSchema = wordSchema.extend({
  phrase: z.string().min(1),
  definition: z.string().min(1),
  embedding: fixtureEmbeddingSchema,
});

const questionFixtureSchema = questionSchema.extend({
  prompt: z.string().min(1),
  answer: z.string().min(1),
  embedding: fixtureEmbeddingSchema,
});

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

    const grades = [
      gradeModule.emptyGrade,
      gradeModule.inProgressGrade,
      gradeModule.completeHighScoreGrade,
      gradeModule.completeLowScoreGrade,
      gradeModule.gradeWithAudioSubmissions,
      gradeModule.gradeWithDrawingSubmissions,
      gradeModule.gradeFlaggedForModeration,
      gradeModule.timedExerciseInProgress,
      ...gradeModule.multipleAttempts,
      ...gradeModule.multipleLearnersGrades,
    ];
    expectSchemaSuccess(
      z.array(gradeSchema).nonempty().safeParse(grades),
      "Grade examples are invalid",
    );
    for (const grade of grades) {
      expectSchemaSuccess(
        gradeDataSchema.safeParse(JSON.parse(grade.data)),
        `Grade data is invalid: ${grade.id}`,
      );
    }
  });

  it("should validate grade data structure (parsed JSON)", async () => {
    const gradeModule = await loadJS(path.join(MOCKS_DIR, "grade-examples.js"));

    expect(gradeModule.inProgressGrade?.data).toBeDefined();
    const gradeData = JSON.parse(gradeModule.inProgressGrade.data);
    const result = gradeDataSchema.safeParse(gradeData);

    expectSchemaSuccess(result, "In-progress grade data is invalid");
  });

  it("requires a unit ID without requiring a nonexistent assignment ID", async () => {
    const { inProgressGrade } = await loadJS(
      path.join(MOCKS_DIR, "grade-examples.js"),
    );

    expect(gradeSchema.safeParse(inProgressGrade).success).toBe(true);
    expect(
      gradeSchema.safeParse({ ...inProgressGrade, unitID: undefined }).success,
    ).toBe(false);
    expect(
      gradeSchema.safeParse({
        ...inProgressGrade,
        moderationStatus: "approved",
      }).success,
    ).toBe(false);
  });
});

describe("Word/Dictionary Mock Data Validation", () => {
  it("should validate mockWordData.js exports", async () => {
    const wordModule = await loadJS(path.join(MOCKS_DIR, "mockWordData.js"));

    expect(wordModule.MOCK_WORDS_ALL).toBeDefined();
    const result = z
      .array(wordFixtureSchema)
      .nonempty()
      .safeParse(wordModule.MOCK_WORDS_ALL);

    expectSchemaSuccess(result, "mock words do not match their schema");
  });

  it("should validate mockQuestionData.js exports", async () => {
    const questionModule = await loadJS(
      path.join(MOCKS_DIR, "mockQuestionData.js"),
    );

    expect(questionModule.MOCK_QUESTIONS_ALL).toBeDefined();
    const result = z
      .array(questionFixtureSchema)
      .nonempty()
      .safeParse(questionModule.MOCK_QUESTIONS_ALL);

    expectSchemaSuccess(result, "mock questions do not match their schema");
  });

  it("generates deterministic finite unit vectors at the requested dimensions", async () => {
    const { generateMockEmbedding } = await loadJS(
      path.join(MOCKS_DIR, "mockEmbeddingUtils.js"),
    );

    for (const dimensions of [8, 384, 512]) {
      const vector = generateMockEmbedding("水: photosynthesis?", dimensions);
      expect(vector).toHaveLength(dimensions);
      expect(vector.every(Number.isFinite)).toBe(true);
      expect(
        Math.sqrt(
          vector.reduce((sum: number, value: number) => sum + value * value, 0),
        ),
      ).toBeCloseTo(1);
      expect(generateMockEmbedding("水: photosynthesis?", dimensions)).toEqual(
        vector,
      );
    }
    expect(() => generateMockEmbedding("test", 0)).toThrow();
    expect(() => generateMockEmbedding("test", 1.5)).toThrow();
    expect(() => generateMockEmbedding(" ")).toThrow();
  });

  it("returns finite similarity scores for semantic fixture searches", async () => {
    const {
      searchWords,
      searchQuestions,
      findSimilarWords,
      findSimilarQuestions,
    } = await loadJS(path.join(MOCKS_DIR, "mockSemanticSearchExample.js"));

    for (const search of [searchWords, searchQuestions]) {
      const results = search("photosynthesis", 3);
      expect(results).toHaveLength(3);
      expect(
        results.every(({ similarity }: { similarity: number }) =>
          Number.isFinite(similarity),
        ),
      ).toBe(true);
    }

    const { MOCK_WORDS_ALL } = await loadJS(
      path.join(MOCKS_DIR, "mockWordData.js"),
    );
    const { MOCK_QUESTIONS_ALL } = await loadJS(
      path.join(MOCKS_DIR, "mockQuestionData.js"),
    );
    expect(findSimilarWords(MOCK_WORDS_ALL[0], 3)).toHaveLength(3);
    expect(findSimilarQuestions(MOCK_QUESTIONS_ALL[0], 3)).toHaveLength(3);
    expect(MOCK_WORDS_ALL[0].audio).toEqual(["file-audio-japanese-1"]);
    expect(MOCK_QUESTIONS_ALL[0].audio).toEqual(["file-audio-japanese-1"]);
  });

  it("rejects legacy field names and inline embedding vectors", async () => {
    const { MOCK_WORDS_ALL } = await loadJS(
      path.join(MOCKS_DIR, "mockWordData.js"),
    );
    const { MOCK_QUESTIONS_ALL } = await loadJS(
      path.join(MOCKS_DIR, "mockQuestionData.js"),
    );
    const word = MOCK_WORDS_ALL[0];
    const question = MOCK_QUESTIONS_ALL[0];

    expect(
      wordFixtureSchema.safeParse({ ...word, word: word.phrase }).success,
    ).toBe(false);
    expect(
      questionFixtureSchema.safeParse({
        ...question,
        question: question.prompt,
      }).success,
    ).toBe(false);
    expect(
      wordFixtureSchema.safeParse({ ...word, embedding: [1, 0] }).success,
    ).toBe(false);
    expect(
      questionFixtureSchema.safeParse({
        ...question,
        embedding: { ...question.embedding, vector: [1, 0] },
      }).success,
    ).toBe(false);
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
