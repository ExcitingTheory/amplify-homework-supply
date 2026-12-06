import { afterEach, describe, expect, it, vi } from "vitest";

const submitAnswer = vi.fn();
vi.mock("../../../app/actions/submitAnswer", () => ({
  submitAnswer: (...args: unknown[]) => submitAnswer(...args),
}));
const runGradeAction = vi.fn();
vi.mock("../../../src/utils/gradeActions", () => ({
  runGradeAction: (...args: unknown[]) => runGradeAction(...args),
}));
vi.mock("../../../src/offline/SyncQueue", () => ({ enqueue: vi.fn() }));
vi.mock("../../../src/utils/getCachedUrl", () => ({ default: vi.fn(async () => "https://example.test/rec") }));

import {
  ANSWER_GRADED_EVENT,
  executeGradeSync,
  GRADE_ANSWER_MODEL,
} from "../../../src/offline/gradeSync";

const entry = {
  gradeId: "g1",
  blockKey: "vocab",
  questionKey: "1",
  response: { text: "A stiff layer outside the cell membrane" },
  request: {
    unitId: "u",
    blockRef: "vocab",
    questionKey: "1",
    answer: { inputMethod: "text", text: "A stiff layer outside the cell membrane" },
  },
};

describe("grade sync", () => {
  afterEach(() => {
    submitAnswer.mockReset();
    runGradeAction.mockReset();
  });

  it("tells open exercises the verdict for an answer graded at sync", async () => {
    const result = { answer: true, correct: true, verdict: "correct", score: 90, reason: "Right idea" };
    submitAnswer.mockResolvedValue({ ok: true, token: "t", result });
    runGradeAction.mockResolvedValue({});
    const seen: unknown[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(ANSWER_GRADED_EVENT, listener);
    try {
      await expect(executeGradeSync(GRADE_ANSWER_MODEL, entry)).resolves.toBe(true);
    } finally {
      window.removeEventListener(ANSWER_GRADED_EVENT, listener);
    }
    expect(runGradeAction).toHaveBeenCalledWith("saveResponse", expect.objectContaining({ token: "t", questionKey: "1" }));
    expect(seen).toEqual([{ gradeId: "g1", blockKey: "vocab", questionKey: "1", result }]);
  });

  it("announces nothing when grading fails, so the entry stays queued", async () => {
    submitAnswer.mockResolvedValue({ ok: false, error: "Grading failed" });
    const seen: unknown[] = [];
    const listener = (event: Event) => seen.push(event);
    window.addEventListener(ANSWER_GRADED_EVENT, listener);
    try {
      await expect(executeGradeSync(GRADE_ANSWER_MODEL, entry)).rejects.toThrow("Grading failed");
    } finally {
      window.removeEventListener(ANSWER_GRADED_EVENT, listener);
    }
    expect(seen).toEqual([]);
  });
});
