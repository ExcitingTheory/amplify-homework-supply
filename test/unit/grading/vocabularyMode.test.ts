import { describe, expect, it, vi } from "vitest";
import { gradeByRules, type Graders } from "../../../src/utils/grading/core";
import { asksForDefinition } from "../../../src/utils/gradedBlocks";

const words = { w1: { id: "w1", phrase: "Mitochondria", definition: "The organelle that makes energy for the cell" } };

function unitWith(requestDefinition: unknown) {
  return {
    contents: [
      {
        root: {
          type: "root",
          children: [{ type: "answer", wordIDs: ["w1"], requestDefinition, responseBlockId: "vocab" }],
        },
      },
    ],
    words,
    questions: {},
  };
}

const typed = (text: string) => ({
  unitId: "u",
  blockRef: "vocab",
  questionKey: "0",
  answer: { inputMethod: "text" as const, text },
});

const spoken = {
  unitId: "u",
  blockRef: "vocab",
  questionKey: "0",
  answer: { inputMethod: "audio" as const, audioPath: "rec.webm", audioUrl: "https://example.test/rec.webm" },
};

function fakeGraders(): Graders & {
  definition: ReturnType<typeof vi.fn>;
  compareSpoken: ReturnType<typeof vi.fn>;
  vocabularyMismatch: ReturnType<typeof vi.fn>;
} {
  return {
    definition: vi.fn(async ({ definition }: { definition: string }) =>
      /energy/i.test(definition)
        ? { answer: true, reason: "Right idea.", score: 95 }
        : { answer: false, reason: "That repeats the word instead of defining it.", score: 0 },
    ),
    compareSpoken: vi.fn(async () => ({ answer: true, reason: "Said the word.", score: 100 })),
    vocabularyMismatch: vi.fn(async () => ({ verdict: "incorrect" as const, reason: "A different word." })),
    transcribe: vi.fn(async () => ({ transcript: "Mitochondria" })),
  } as never;
}

describe("asksForDefinition", () => {
  it("reads every saved shape the way the learner's view does", () => {
    for (const value of [true, "translation", "definition", "phonetic", "true", "TRUE"]) {
      expect(asksForDefinition(value), String(value)).toBe(true);
    }
    for (const value of [false, undefined, null, "", "false", "0", 0, 1]) {
      expect(asksForDefinition(value), String(value)).toBe(false);
    }
  });
});

describe("vocabulary answer grading", () => {
  // New blocks used to be saved with requestDefinition "translation": the
  // learner was shown the word and asked to define it, but grading treated it
  // as word recall, so typing the word back counted as correct.
  for (const saved of [true, "translation"]) {
    describe(`word shown, definition asked (${JSON.stringify(saved)})`, () => {
      it("grades a typed definition as a definition", async () => {
        const graders = fakeGraders();
        const { graded } = await gradeByRules(unitWith(saved), typed("It makes energy for the cell"), graders);
        expect(graders.definition).toHaveBeenCalledWith({
          word: "Mitochondria",
          definition: "It makes energy for the cell",
          expectedDefinition: words.w1.definition,
        });
        expect(graded).toMatchObject({ correct: true, score: 95 });
      });

      it("doesn't accept the word itself as its definition", async () => {
        const graders = fakeGraders();
        const { graded } = await gradeByRules(unitWith(saved), typed("Mitochondria"), graders);
        expect(graders.vocabularyMismatch).not.toHaveBeenCalled();
        expect(graded).toMatchObject({ correct: false, score: 0 });
      });

      it("grades a spoken answer as a definition, not by matching the word", async () => {
        const graders = fakeGraders();
        const { graded } = await gradeByRules(unitWith(saved), spoken, graders);
        expect(graders.compareSpoken).not.toHaveBeenCalled();
        expect(graders.definition).toHaveBeenCalledWith(expect.objectContaining({ definition: "Mitochondria" }));
        expect(graded).toMatchObject({ correct: false });
      });
    });
  }

  for (const saved of [false, "false", undefined]) {
    describe(`definition shown, word asked (${JSON.stringify(saved)})`, () => {
      it("accepts the exact word", async () => {
        const graders = fakeGraders();
        const { graded } = await gradeByRules(unitWith(saved), typed(" mitochondria. "), graders);
        expect(graders.definition).not.toHaveBeenCalled();
        expect(graded).toMatchObject({ correct: true, score: 100 });
      });

      it("matches a spoken answer against the word", async () => {
        const graders = fakeGraders();
        await gradeByRules(unitWith(saved), spoken, graders);
        expect(graders.compareSpoken).toHaveBeenCalledWith("Mitochondria", "Mitochondria");
        expect(graders.definition).not.toHaveBeenCalled();
      });
    });
  }
});
