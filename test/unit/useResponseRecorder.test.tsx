import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useResponseRecorder } from "../../src/hooks/useResponseRecorder";
import { buildResponse } from "../../src/utils/studentResponses";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  gradeAction: vi.fn(),
  enqueueGradeAction: vi.fn(),
  enqueueGradeAnswer: vi.fn(),
}));

vi.mock("../../src/utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    models: { GradeResponse: { get: mocks.get } },
    mutations: { gradeAction: mocks.gradeAction },
  }),
}));

vi.mock("../../src/offline/gradeSync", () => ({
  enqueueGradeAction: mocks.enqueueGradeAction,
  enqueueGradeAnswer: mocks.enqueueGradeAnswer,
}));

function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { value: online, configurable: true });
}

const sentArgs = (call = 0) => JSON.parse(mocks.gradeAction.mock.calls[call][0].args);

describe("useResponseRecorder", () => {
  beforeEach(() => {
    setOnline(true);
    mocks.get.mockReset().mockResolvedValue({ data: null });
    mocks.gradeAction.mockReset().mockResolvedValue({
      data: JSON.stringify({ grade: { id: "grade-1", data: "{}", _version: 2 } }),
    });
    mocks.enqueueGradeAction.mockReset().mockResolvedValue(undefined);
    mocks.enqueueGradeAnswer.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => setOnline(true));

  it("creates the grade before saving the first answer through gradeAction", async () => {
    const createGrade = vi.fn().mockResolvedValue({ id: "grade-1", unitID: "unit-1" });
    const onServerGrade = vi.fn();
    const { result } = renderHook(() =>
      useResponseRecorder({ grade: null, blockKey: "block-1", createGrade, onServerGrade }),
    );

    await act(async () => {
      await result.current(
        "question-1",
        buildResponse({ inputMethod: "text", text: "answer" }),
        { token: "signed-verdict" },
      );
    });

    expect(createGrade).toHaveBeenCalledWith(0, false, undefined, false);
    expect(mocks.gradeAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "saveResponse" }),
    );
    expect(sentArgs()).toMatchObject({
      gradeId: "grade-1",
      blockKey: "block-1",
      questionKey: "question-1",
      token: "signed-verdict",
      response: expect.objectContaining({ text: "answer" }),
    });
    expect(onServerGrade).toHaveBeenCalledWith(
      expect.objectContaining({ id: "grade-1", data: {}, _version: 2 }),
    );
  });

  it("does not write when loading the prior response fails", async () => {
    mocks.get.mockResolvedValue({ data: null, errors: [{ message: "Read failed" }] });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderHook(() =>
      useResponseRecorder({ grade: { id: "grade-1", unitID: "unit-1" }, blockKey: "block-1" }),
    );

    await act(async () => {
      await result.current("question-1", buildResponse({ inputMethod: "text", text: "answer" }));
    });

    expect(mocks.gradeAction).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("queues answers that still need server grading", async () => {
    const pending = {
      unitId: "unit-1",
      blockRef: "block-ref",
      questionKey: "question-1",
      answer: { inputMethod: "text", text: "answer" },
    };
    const { result } = renderHook(() =>
      useResponseRecorder({ grade: { id: "grade-1", unitID: "unit-1" }, blockKey: "block-1" }),
    );

    await act(async () => {
      await result.current(
        "question-1",
        buildResponse({ inputMethod: "text", text: "answer" }),
        { pending },
      );
    });

    expect(mocks.gradeAction).not.toHaveBeenCalled();
    expect(mocks.enqueueGradeAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ gradeId: "grade-1", blockKey: "block-1", request: pending }),
    );
  });

  it("queues the save itself when offline", async () => {
    setOnline(false);
    const { result } = renderHook(() =>
      useResponseRecorder({ grade: { id: "grade-1", unitID: "unit-1" }, blockKey: "block-1" }),
    );

    await act(async () => {
      await result.current("question-1", buildResponse({ inputMethod: "text", text: "answer" }));
    });

    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.enqueueGradeAction).toHaveBeenCalledWith(
      "saveResponse",
      expect.objectContaining({ gradeId: "grade-1", questionKey: "question-1" }),
    );
  });
});
