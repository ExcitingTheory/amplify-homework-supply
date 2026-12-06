import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const submitAnswer = vi.fn();
vi.mock("../../../app/actions/submitAnswer", () => ({
  submitAnswer: (...args: unknown[]) => submitAnswer(...args),
}));
const gradeAnswerLocally = vi.fn();
vi.mock("../../../src/offline/AIRouter", () => ({
  aiRouter: { gradeAnswer: (...args: unknown[]) => gradeAnswerLocally(...args) },
}));

import { gradeAnswer, gradeInBrowser } from "../../../src/utils/serverGrading";
import { registerUnitGradingData } from "../../../src/utils/grading/browser";
import { blockRefs } from "../../../src/utils/gradedBlocks";

const quizData = [
  { answer: "Paris", correct: true },
  { answer: "Rome", correct: false },
];
const unit = {
  root: {
    type: "root",
    children: [
      { type: "answer", wordIDs: ["w1"], requestDefinition: false, responseBlockId: "vocab" },
      { type: "answer", wordIDs: ["w1"], requestDefinition: true, responseBlockId: "defs" },
      { type: "quiz", data: quizData },
    ],
  },
};
const words = { w1: { id: "w1", phrase: "inu", definition: "dog" } };

const recall = (text: string) => ({
  unitId: "u",
  blockRef: "vocab",
  questionKey: "0",
  answer: { inputMethod: "text" as const, text },
});

function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { value: online, configurable: true });
}

describe("serverGrading", () => {
  let unregister: () => void;
  beforeEach(() => {
    submitAnswer.mockReset();
    gradeAnswerLocally.mockReset();
    setOnline(true);
    unregister = registerUnitGradingData("u", { contents: [unit], words, questions: {} });
  });
  afterEach(() => {
    unregister();
    setOnline(true);
  });

  it("shows the browser's result first, then the server's verdict", async () => {
    submitAnswer.mockResolvedValue({
      ok: true,
      token: "signed",
      result: { answer: false, correct: false, verdict: "misspelled", score: 0, reason: "Spelling" },
    });
    const seen: Array<Record<string, any>> = [];
    const graded = await gradeAnswer(recall("inuu"), (r) => seen.push(r));
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatchObject({ answer: false, verdict: "incorrect", provisional: true });
    expect(seen[1]).toMatchObject({ verdict: "misspelled" });
    expect(graded).toMatchObject({ token: "signed", result: { verdict: "misspelled" } });
  });

  it("grades by the unit's own content in the browser", async () => {
    expect(await gradeInBrowser(recall(" The Inu. "))).toMatchObject({ answer: true, score: 100 });
    expect(
      await gradeInBrowser({
        unitId: "u",
        blockRef: blockRefs.quiz(quizData),
        questionKey: "1",
        answer: { inputMethod: "choice", choice: "1" },
      }),
    ).toMatchObject({ answer: false });
    expect(await gradeInBrowser({ ...recall("x"), unitId: "unknown" })).toBeNull();
    expect(await gradeInBrowser({ ...recall("x"), blockRef: "missing" })).toBeNull();
  });

  it("grades free text on the device and queues it when offline", async () => {
    setOnline(false);
    gradeAnswerLocally.mockResolvedValue({ accurate: true, score: 90, feedback: "Close" });
    const seen: Array<Record<string, any>> = [];
    const request = { ...recall("a dog"), blockRef: "defs" };
    const graded = await gradeAnswer(request, (r) => seen.push(r));
    expect(gradeAnswerLocally).toHaveBeenCalledWith(
      expect.objectContaining({ studentAnswer: "a dog", expectedAnswer: "dog", type: "definition" }),
    );
    expect(submitAnswer).not.toHaveBeenCalled();
    expect(seen).toEqual([expect.objectContaining({ answer: true, score: 90, provisional: true })]);
    expect(graded.pending).toEqual(request);
    expect(graded.token).toBeUndefined();
  });

  it("online, waits for the server instead of showing a free-text estimate", async () => {
    gradeAnswerLocally.mockResolvedValue({ accurate: false, score: 10, feedback: "Try to include: dog" });
    submitAnswer.mockResolvedValue({
      ok: true,
      token: "t",
      result: { answer: true, correct: true, verdict: "correct", score: 95, reason: "Right idea" },
    });
    const seen: Array<Record<string, any>> = [];
    const graded = await gradeAnswer({ ...recall("a pet that barks"), blockRef: "defs" }, (r) => seen.push(r));
    expect(seen).toEqual([expect.objectContaining({ answer: true, score: 95, reason: "Right idea" })]);
    expect(graded.token).toBe("t");
  });

  it("shows the free-text estimate when the server can't be reached", async () => {
    gradeAnswerLocally.mockResolvedValue({ accurate: true, score: 80, feedback: "Close" });
    submitAnswer.mockRejectedValue(new TypeError("Failed to fetch"));
    const seen: Array<Record<string, any>> = [];
    const request = { ...recall("a dog"), blockRef: "defs" };
    const graded = await gradeAnswer(request, (r) => seen.push(r));
    expect(seen).toEqual([expect.objectContaining({ answer: true, estimate: true, provisional: true })]);
    expect(graded.pending).toEqual(request);
  });

  it("keeps the browser's result but stores no verdict when the server fails", async () => {
    submitAnswer.mockResolvedValue({ ok: false, error: "Grading failed" });
    const graded = await gradeAnswer(recall("inu"));
    expect(graded.token).toBeUndefined();
    expect(graded.pending).toBeUndefined();
    expect(graded.result).toMatchObject({ answer: true, provisional: true, serverError: "Grading failed" });
  });

  it("shows the server's error when the browser could not grade", async () => {
    submitAnswer.mockResolvedValue({ ok: false, error: "Grading failed" });
    const seen: Array<Record<string, any>> = [];
    const graded = await gradeAnswer(
      { ...recall(""), answer: { inputMethod: "audio" as const, audioPath: "p" } },
      (r) => seen.push(r),
    );
    expect(seen).toEqual([{ error: "Grading failed" }]);
    expect(graded.error).toBe("Grading failed");
  });

  it("treats an unreachable server like being offline", async () => {
    submitAnswer.mockRejectedValue(new TypeError("Failed to fetch"));
    const request = recall("inu");
    const graded = await gradeAnswer(request);
    expect(graded.pending).toEqual(request);
    expect(graded.result).toMatchObject({ answer: true, provisional: true });
  });
});
