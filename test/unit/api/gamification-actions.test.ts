/**
 * Gamification server actions forward to the gamificationAction mutation.
 *
 * Students can only read their XP logs, profiles, section progress and AI
 * memory, so the actions no longer run the engine themselves: the
 * gamification Lambda checks the caller and runs the flow with backend
 * credentials. Caller checks are tested in
 * amplify/functions/gamification/engineActions.test.ts; the flows in
 * test/unit/gamification/gamificationFlows.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGamificationAction = vi.hoisted(() => vi.fn());

vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: vi.fn(() => ({
    models: {},
    mutations: { gamificationAction: mockGamificationAction },
  })),
}));

vi.mock("../../../app/actions/chat", () => ({
  chatCompletion: vi.fn(),
}));

import {
  awardXP,
  recordGradeCompletion,
  updateLearningMemory,
  advanceSkill,
  discoverEasterEgg,
  generateSkillTreeFromUnit,
  rebuildLeaderboard,
} from "../../../app/actions/gamification";

function lastCall() {
  const [{ action, args }] = mockGamificationAction.mock.calls.at(-1)!;
  return { action, args: JSON.parse(args) };
}

beforeEach(() => {
  mockGamificationAction.mockReset();
});

describe("gamification server actions", () => {
  it("awardXP forwards every argument and returns the parsed result", async () => {
    mockGamificationAction.mockResolvedValue({
      data: JSON.stringify({ alreadyAwarded: false, xpAmount: 50, totalXP: 150 }),
    });

    const result = await awardXP("stu", "HOMEWORK_SUBMITTED", "grade-1", "s1", "u1", 90, 25);

    expect(result).toEqual({ alreadyAwarded: false, xpAmount: 50, totalXP: 150 });
    expect(lastCall()).toEqual({
      action: "awardXP",
      args: {
        studentId: "stu",
        reason: "HOMEWORK_SUBMITTED",
        referenceId: "grade-1",
        sectionID: "s1",
        unitID: "u1",
        accuracy: 90,
        overrideAmount: 25,
      },
    });
  });

  it("returns null when the Lambda refuses", async () => {
    mockGamificationAction.mockResolvedValue({ data: null, errors: [{ message: "Unauthorized" }] });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await awardXP("someone-else", "HOMEWORK_SUBMITTED", "g")).toBeNull();
    expect(await advanceSkill("someone-else", "skill-1", "MASTERED")).toBeNull();
    expect(await discoverEasterEgg("someone-else", "egg-1")).toBeNull();
    expect(await generateSkillTreeFromUnit("unit-1")).toBeNull();
    error.mockRestore();
  });

  it("recordGradeCompletion forwards the grade reference and falls back to an empty result", async () => {
    mockGamificationAction.mockResolvedValueOnce({
      data: { xp: { alreadyAwarded: false, xpAmount: 50, totalXP: 50 }, personalBest: null, easterEggs: null },
    });
    const ok = await recordGradeCompletion("stu", "u1", 85, "grade-1", "text", "s1", 0);
    expect(ok.xp?.xpAmount).toBe(50);
    expect(lastCall()).toEqual({
      action: "recordGradeCompletion",
      args: {
        studentId: "stu",
        unitID: "u1",
        accuracy: 85,
        referenceId: "grade-1",
        submissionText: "text",
        sectionID: "s1",
        xpOverrideAmount: 0,
      },
    });

    mockGamificationAction.mockRejectedValueOnce(new Error("network"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await recordGradeCompletion("stu", "u1", 85, "grade-1")).toEqual({
      xp: null,
      personalBest: null,
      easterEggs: null,
    });
    error.mockRestore();
  });

  it("updateLearningMemory leaves the student to the Lambda when the caller passes none", async () => {
    mockGamificationAction.mockResolvedValue({ data: { success: true } });
    expect(await updateLearningMemory("", "u1", 70, ["a"], ["b"], { sectionID: "s1" })).toEqual({
      success: true,
    });
    const { action, args } = lastCall();
    expect(action).toBe("updateLearningMemory");
    expect(args.studentId).toBeUndefined();
    expect(args).toMatchObject({ unitID: "u1", accuracy: 70, weakAreas: ["a"], strongAreas: ["b"], sectionID: "s1" });
  });

  it("rebuildLeaderboard forwards the section and swallows errors", async () => {
    mockGamificationAction.mockRejectedValue(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(rebuildLeaderboard("s1")).resolves.toBeUndefined();
    expect(lastCall()).toEqual({ action: "rebuildLeaderboard", args: { sectionID: "s1" } });
    warn.mockRestore();
  });
});
