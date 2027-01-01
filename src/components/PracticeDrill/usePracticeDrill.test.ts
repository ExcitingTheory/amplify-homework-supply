import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  createSession: vi.fn(),
  getSession: vi.fn(),
  updateSession: vi.fn(),
  runGradeAction: vi.fn(),
}));

vi.mock("../../utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    models: {
      PracticeSession: { create: mocks.createSession, get: mocks.getSession, update: mocks.updateSession },
    },
  }),
}));
// Practice grades are written by the backend from the saved session.
vi.mock("../../utils/gradeActions", () => ({ runGradeAction: mocks.runGradeAction }));
vi.mock("../../../app/actions/drill", () => ({ generatePracticeDrill: mocks.generate }));
vi.mock("../../../app/actions/gamification", () => ({ updateLearningMemory: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../utils/analytics", () => ({
  trackPracticeDrillStarted: vi.fn(),
  trackPracticeDrillCompleted: vi.fn(),
}));
vi.mock("./buildPracticeDrillFeedback", () => ({
  buildFeedbackData: () => ({ weakAreas: [], strongAreas: [], blockBreakdown: {} }),
  buildFeedbackMarkdown: () => "",
}));

import { usePracticeDrill } from "./usePracticeDrill";

describe("practice drill answers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.generate.mockResolvedValue({ blocks: [{ type: "quiz" }] });
    mocks.createSession.mockResolvedValue({ data: { id: "session-1" } });
    mocks.updateSession.mockResolvedValue({ data: {} });
    mocks.runGradeAction.mockResolvedValue({ grade: { id: "grade-1", data: {} } });
  });

  it("persists the latest answers and accuracy when completed immediately", async () => {
    const { result } = renderHook(() => usePracticeDrill());
    await act(async () => {
      await result.current.generateDrill("unit-1", {
        drillType: "mixed",
        count: 1,
        sources: { vocabulary: true, questions: false, text: false, documents: false },
      });
    });

    await act(async () => {
      result.current.saveAnswers(
        { block: { complete: true, accuracy: 1, userAnswer: "answer" } },
        { blocksCompleted: 1, accuracy: 100, complete: true },
      );
      await result.current.completeDrill();
    });

    expect(mocks.updateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "session-1",
        complete: true,
        accuracy: 100,
        data: JSON.stringify({ block: { complete: true, accuracy: 1, userAnswer: "answer" } }),
      }),
    );
    expect(mocks.runGradeAction).toHaveBeenCalledWith("recordPracticeGrade", {
      practiceSessionId: "session-1",
    });
  });

  it("stores the drill's content signature and records the server's accuracy", async () => {
    mocks.generate.mockResolvedValue({ blocks: [{ type: "quiz" }], contentToken: "signed-drill" });
    mocks.runGradeAction.mockResolvedValue({ grade: { id: "grade-1", complete: true, accuracy: 40, data: {} } });
    const { result } = renderHook(() => usePracticeDrill());
    await act(async () => {
      await result.current.generateDrill("unit-1", {
        drillType: "mixed",
        count: 1,
        sources: { vocabulary: true, questions: false, text: false, documents: false },
      });
    });
    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ contentToken: "signed-drill" }),
    );

    await act(async () => {
      result.current.saveAnswers(
        { block: { complete: true, accuracy: 1, userAnswer: "answer" } },
        { blocksCompleted: 1, accuracy: 100, complete: true },
      );
      await result.current.completeDrill();
    });
    // The browser estimated 100%; the backend verified 40%.
    expect(mocks.updateSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: "session-1", complete: true, accuracy: 40 }),
    );
    expect(result.current.session.accuracy).toBe(40);
  });

  it("reports a rejected grade creation without marking local state complete", async () => {
    const { result } = renderHook(() => usePracticeDrill());
    await act(async () => {
      await result.current.generateDrill("unit-1", {
        drillType: "mixed",
        count: 1,
        sources: { vocabulary: true, questions: false, text: false, documents: false },
      });
    });
    mocks.runGradeAction.mockRejectedValue(new Error("Grade save failed"));
    await act(async () => result.current.completeDrill());
    expect(result.current.error).toBe("Grade save failed");
    expect(result.current.session.complete).toBe(false);
  });

  it("does not reuse answers from the previous attempt after retrying missed blocks", async () => {
    const { result } = renderHook(() => usePracticeDrill());
    await act(async () => {
      await result.current.generateDrill("unit-1", {
        drillType: "mixed",
        count: 1,
        sources: { vocabulary: true, questions: false, text: false, documents: false },
      });
    });
    await act(async () => {
      result.current.saveAnswers(
        { block: { complete: true, accuracy: 50, userAnswer: "old answer" } },
        { blocksCompleted: 1, accuracy: 50, complete: true },
      );
    });
    act(() => result.current.retryMissed());
    await act(async () => result.current.completeDrill());
    expect(mocks.updateSession).toHaveBeenCalledWith(
      expect.objectContaining({ complete: true, data: "{}", accuracy: 0 }),
    );
  });

  it("reports an answer save without an active session", () => {
    const { result } = renderHook(() => usePracticeDrill());
    act(() => result.current.saveAnswers({}, { blocksCompleted: 0, accuracy: 0, complete: false }));
    expect(result.current.error).toBe("Cannot save drill answers without a session");
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it("reports a saved session without blocks instead of resuming it", async () => {
    mocks.getSession.mockResolvedValue({ data: { id: "session-1", generatedContent: null } });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderHook(() => usePracticeDrill());
    await act(async () => result.current.resumeSession("session-1"));
    expect(result.current.error).toBe("This drill session has no saved blocks");
    expect(result.current.session.id).toBeNull();
    expect(result.current.generating).toBe(false);
    log.mockRestore();
  });

  it("resumes a saved session with generated blocks", async () => {
    mocks.getSession.mockResolvedValue({
      data: {
        id: "session-1",
        unitID: "unit-1",
        generatedContent: JSON.stringify([{ type: "quiz" }]),
        data: "{}",
      },
    });
    const { result } = renderHook(() => usePracticeDrill());
    await act(async () => result.current.resumeSession("session-1"));
    expect(result.current.error).toBeNull();
    expect(result.current.session.id).toBe("session-1");
    expect(result.current.session.blocks).toEqual([{ type: "quiz" }]);
  });
});
