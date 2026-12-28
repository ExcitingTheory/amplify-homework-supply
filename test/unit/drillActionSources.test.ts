import { beforeEach, describe, expect, it, vi } from "vitest";

const { generateObject, models } = vi.hoisted(() => ({
  generateObject: vi.fn(),
  models: {
    Unit: { get: vi.fn() },
    UnitWord: { list: vi.fn() },
    QuestionUnit: { list: vi.fn() },
    UnitDocument: { list: vi.fn() },
    Word: { get: vi.fn() },
    Question: { get: vi.fn() },
    Document: { get: vi.fn() },
    ParsedContent: { list: vi.fn() },
  } as Record<string, any>,
}));

vi.mock("ai", () => ({
  generateObject,
}));
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: () => () => "mock-model" }));
vi.mock("../../src/utils/amplifyServerClient", () => ({
  getServerClient: () => ({ models }),
}));

import { generatePracticeDrill } from "../../app/actions/drill";

const wordLinks = (links: any[]) => vi.fn(async () => ({ data: links, nextToken: null }));
const link = (documentID: string) => ({ id: `l-${documentID}`, documentID });

// Each document's own content says which page an entry is on.
const contentOf: Record<string, any> = {
  d1: {
    vocabularyJSON: [{ word: "one (reworded since)", wordID: "w1", pages: [2] }],
    questionsJSON: [{ prompt: "Why? (reworded since)", questionID: "q1", pages: [4] }],
  },
  d2: { vocabularyJSON: [{ word: "two", wordID: "w2", pages: [9] }] },
};

const block = (over: Record<string, unknown> = {}) => ({
  type: "answer",
  instruction: "Define it",
  choices: null,
  expectedAnswer: "x",
  pairs: null,
  hint: null,
  sourceIndex: 0,
  sourceIndices: null,
  sourceType: "vocabulary",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.OPENAI_API_KEY = "test";
  models.Unit.get.mockResolvedValue({ data: { id: "u1", name: "Unit" } });
  models.UnitWord.list.mockResolvedValue({ data: [{ wordID: "w1" }, { wordID: "w2" }] });
  models.QuestionUnit.list.mockResolvedValue({ data: [{ questionID: "q1" }] });
  models.UnitDocument.list.mockResolvedValue({ data: [] });
  models.ParsedContent.list.mockResolvedValue({ data: [] });
  models.Document.get.mockImplementation(async ({ id }: { id: string }) => ({
    data: {
      id,
      filename: `${id}.pdf`,
      parsedContent: vi.fn(async () => ({
        data: [{ id: `${id}-chunk-0`, chunkIndex: 0, ...contentOf[id] }],
        nextToken: null,
      })),
    },
  }));

  const words: Record<string, any> = {
    w1: { id: "w1", phrase: "one", definition: "1", documentWords: wordLinks([link("d1")]) },
    w2: { id: "w2", phrase: "two", definition: "2", documentWords: wordLinks([link("d2")]) },
  };
  models.Word.get.mockImplementation(async ({ id }: { id: string }) => ({ data: words[id] }));
  models.Question.get.mockResolvedValue({
    data: {
      id: "q1",
      prompt: "Why?",
      answer: "Because",
      documentQuestions: wordLinks([link("d1")]),
    },
  });

  // Build a block from the first source index, as the model would
  generateObject.mockResolvedValue({ object: { blocks: [block()] } });
});

const promptOf = () => generateObject.mock.calls[0][0].prompt as string;

describe("generatePracticeDrill document sources", () => {
  it("shows where each word and question came from, and cites it on the block", async () => {
    const { blocks } = await generatePracticeDrill({ unitId: "u1", drillType: "VOCABULARY", count: 1 });

    expect(promptOf()).toContain('phrase: "one" | definition: "1" [source: d1.pdf, p.2]');
    expect(promptOf()).toContain('question: "Why?" | answer: "Because" [source: d1.pdf, p.4]');
    expect(blocks[0].documentRef).toEqual({ filename: "d1.pdf", page: 2 });
  });

  it("limits the drill to the chosen documents", async () => {
    await generatePracticeDrill({
      unitId: "u1",
      drillType: "VOCABULARY",
      count: 1,
      sourcesEnabled: { documentIds: ["d2"] },
    });

    const prompt = promptOf();
    expect(prompt).toContain('phrase: "two"');
    expect(prompt).not.toContain('phrase: "one"');
    expect(prompt).not.toContain("Why?");
  });

  it("leaves out the unit's own text when limited to documents", async () => {
    models.Unit.get.mockResolvedValue({
      data: { id: "u1", name: "Unit", data: JSON.stringify({ root: { children: [{ type: "text", text: "Unit text" }] } }) },
    });

    await generatePracticeDrill({
      unitId: "u1",
      drillType: "VOCABULARY",
      count: 1,
      sourcesEnabled: { documentIds: ["d1"] },
    });

    expect(promptOf()).not.toContain("Unit text content");
  });

  it("only reads the chosen documents' content", async () => {
    models.UnitDocument.list.mockResolvedValue({
      data: [{ documentID: "d1" }, { documentID: "d2" }],
    });
    models.ParsedContent.list.mockResolvedValue({
      data: [{ conceptsJSON: [{ concept: "c" }], vocabularyJSON: [], summariesJSON: [] }],
    });

    await generatePracticeDrill({
      unitId: "u1",
      drillType: "COMPREHENSION",
      count: 1,
      sourcesEnabled: { documentIds: ["d2"] },
    });

    expect(models.Document.get.mock.calls.filter(([arg]) => arg.id === "d2")).not.toHaveLength(0);
    expect(models.ParsedContent.list).toHaveBeenCalledTimes(1);
    expect(models.ParsedContent.list).toHaveBeenCalledWith({ filter: { documentID: { eq: "d2" } } });
  });

  it("still generates when a word's sources cannot be loaded", async () => {
    models.Word.get.mockImplementation(async ({ id }: { id: string }) => ({
      data: { id, phrase: id, definition: "d", documentWords: vi.fn().mockRejectedValue(new Error("denied")) },
    }));

    const { blocks } = await generatePracticeDrill({ unitId: "u1", drillType: "VOCABULARY", count: 1 });

    expect(blocks).toHaveLength(1);
    expect(blocks[0].documentRef).toBeUndefined();
  });
});

describe("generatePracticeDrill generation", () => {
  const params = { unitId: "u1", drillType: "VOCABULARY" };

  it("writes a long drill in parallel batches, so it fits the request limit", async () => {
    let running = 0;
    let mostAtOnce = 0;
    let n = 0;
    generateObject.mockImplementation(async ({ abortSignal }: any) => {
      expect(abortSignal).toBeInstanceOf(AbortSignal);
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await Promise.resolve();
      running -= 1;
      return {
        object: {
          blocks: Array.from({ length: 5 }, () => block({ instruction: `Define ${n++}` })),
        },
      };
    });

    const { blocks } = await generatePracticeDrill({ ...params, count: 10 });

    expect(blocks).toHaveLength(10);
    expect(generateObject).toHaveBeenCalledTimes(2);
    expect(mostAtOnce).toBe(2);
  });

  it("replaces a block that cannot be answered instead of returning it", async () => {
    const quiz = (correct: boolean) =>
      block({
        type: "quiz",
        choices: [
          { choice: "a", correct },
          { choice: "b", correct: false },
        ],
      });
    generateObject
      .mockResolvedValueOnce({ object: { blocks: [quiz(false)] } })
      .mockResolvedValueOnce({ object: { blocks: [quiz(true)] } });

    const { blocks } = await generatePracticeDrill({ ...params, count: 1 });

    expect(blocks).toHaveLength(1);
    expect(blocks[0].choices?.[0].correct).toBe(true);
    expect(generateObject.mock.calls[1][0].prompt).toContain("exactly 1 correct choice");
  });

  it("returns the batches that finished when another one fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateObject
      .mockResolvedValueOnce({ object: { blocks: [block()] } })
      .mockRejectedValue(new Error("timed out"));

    const { blocks } = await generatePracticeDrill({ ...params, count: 10 });

    expect(blocks).toHaveLength(1);
  });

  it("fails clearly when nothing could be generated", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateObject.mockRejectedValue(new Error("timed out"));
    await expect(generatePracticeDrill({ ...params, count: 5 })).rejects.toThrow(
      "Could not generate a practice drill",
    );
  });
});
