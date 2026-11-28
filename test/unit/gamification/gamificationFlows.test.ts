/**
 * The gamification flows the Lambda runs with backend credentials: which XP
 * reasons may be asked for, that grade XP needs the student's own grade, and
 * that the saved grade's accuracy wins over the number sent with the call.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const engine = vi.hoisted(() => ({
  engineAwardXP: vi.fn(),
  engineCheckBadges: vi.fn(),
  engineUpdateStreak: vi.fn(),
  engineUpdateSquadXP: vi.fn(),
  engineCheckPersonalBest: vi.fn(),
  engineCheckEasterEggs: vi.fn(),
}));

vi.mock("../../../app/actions/gamification-engine", async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, ...engine };
});

vi.mock("../../../app/actions/chat", () => ({ chatCompletion: vi.fn() }));

import {
  flowAwardXP,
  flowRecordGradeCompletion,
  flowSyncAvatar,
} from "../../../app/actions/gamification-flows";

const student = { privileged: false };
const instructor = { privileged: true };

function client(grade: any = null) {
  return {
    models: {
      Grade: { get: vi.fn(async () => ({ data: grade })) },
      Assignment: { list: vi.fn(async () => ({ data: [] })) },
      StudentProfile: {
        listStudentProfileByStudentId: vi.fn(async () => ({ data: [{ id: "p1" }] })),
        update: vi.fn(async () => ({ data: {} })),
      },
      SectionProgress: {
        listSectionProgressByStudentId: vi.fn(async () => ({ data: [{ id: "sp1" }, { id: "sp2" }] })),
        update: vi.fn(async () => ({ data: {} })),
      },
    },
  };
}

const ownGrade = {
  id: "g1",
  owner: "stu::stu",
  unitID: "u-from-grade",
  sectionID: "s-from-grade",
  accuracy: 72,
  complete: true,
};

beforeEach(() => {
  Object.values(engine).forEach((fn) => fn.mockReset());
  engine.engineAwardXP.mockResolvedValue({ alreadyAwarded: false, xpAmount: 50, totalXP: 50 });
  engine.engineCheckPersonalBest.mockResolvedValue({ isNewBest: true });
});

describe("flowAwardXP", () => {
  it("refuses reasons the engine awards itself, and unknown ones", async () => {
    for (const reason of ["STREAK_7DAY", "PERSONAL_BEST", "EASTER_EGG", "PERFECT_SCORE", "ON_TIME_SUBMISSION", "MADE_UP"]) {
      await expect(flowAwardXP(client(), student, { studentId: "stu", reason })).rejects.toThrow(
        /cannot be awarded directly/,
      );
    }
    expect(engine.engineAwardXP).not.toHaveBeenCalled();
  });

  it("lets only privileged callers award the top-reviewer bonus", async () => {
    await expect(
      flowAwardXP(client(), student, { studentId: "stu", reason: "PEER_REVIEW_TOP_REVIEWER", referenceId: "r" }),
    ).rejects.toThrow(/cannot be awarded directly/);
    await flowAwardXP(client(), instructor, { studentId: "stu", reason: "PEER_REVIEW_TOP_REVIEWER", referenceId: "r" });
    expect(engine.engineAwardXP).toHaveBeenCalledTimes(1);
  });

  it("pays homework XP only through grade completion, never on request", async () => {
    await expect(
      flowAwardXP(client(ownGrade), student, {
        studentId: "stu",
        reason: "HOMEWORK_SUBMITTED",
        referenceId: "g1",
        overrideAmount: 10,
      }),
    ).rejects.toThrow(/cannot be awarded directly/);
    expect(engine.engineAwardXP).not.toHaveBeenCalled();
  });

  it("awards a claimable reason and runs badges, streak and squad XP", async () => {
    await flowAwardXP(client(), student, {
      studentId: "stu",
      reason: "NAILED_IT",
      referenceId: "g1:block",
      sectionID: "s1",
    });
    expect(engine.engineAwardXP).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reason: "NAILED_IT", sectionID: "s1" }),
    );
    expect(engine.engineCheckBadges).toHaveBeenCalled();
    expect(engine.engineUpdateSquadXP).toHaveBeenCalledWith(expect.anything(), { studentId: "stu", xpAmount: 50 });
  });
});

describe("flowRecordGradeCompletion", () => {
  it("waits for the backend to mark the grade complete", async () => {
    await expect(
      flowRecordGradeCompletion(client({ ...ownGrade, complete: false }), student, {
        studentId: "stu",
        unitID: "u1",
        referenceId: "g1",
      }),
    ).rejects.toThrow(/not complete/);
    expect(engine.engineAwardXP).not.toHaveBeenCalled();
  });

  it("applies the late policy the backend recorded", async () => {
    await flowRecordGradeCompletion(
      client({ ...ownGrade, latePolicy: JSON.stringify({ lateStatus: "DROPPED" }) }),
      student,
      { studentId: "stu", unitID: "u1", referenceId: "g1" },
    );
    expect(engine.engineAwardXP).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reason: "HOMEWORK_SUBMITTED", overrideAmount: 0 }),
    );
  });

  it("uses the saved grade's accuracy, not the number sent with the call", async () => {
    const result = await flowRecordGradeCompletion(client(ownGrade), student, {
      studentId: "stu",
      unitID: "u-from-browser",
      accuracy: 100,
      referenceId: "g1",
    });
    expect(engine.engineAwardXP).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reason: "HOMEWORK_SUBMITTED", referenceId: "g1", accuracy: 72, unitID: "u-from-grade" }),
    );
    expect(engine.engineCheckPersonalBest).toHaveBeenCalledWith(expect.anything(), {
      studentId: "stu",
      unitID: "u-from-grade",
      score: 72,
    });
    expect(result.personalBest).toEqual({ isNewBest: true });
  });

  it("refuses a grade that belongs to someone else", async () => {
    await expect(
      flowRecordGradeCompletion(client({ ...ownGrade, owner: "pal::pal" }), student, {
        studentId: "stu",
        unitID: "u1",
        referenceId: "g1",
      }),
    ).rejects.toThrow(/Grade not found/);
  });
});

describe("flowSyncAvatar", () => {
  it("writes only avatar fields to the student's profile and section rows", async () => {
    const c = client();
    expect(
      await flowSyncAvatar(c, student, { studentId: "stu", avatarSeed: "seed", avatarOverrides: '{"hair":"long"}' }),
    ).toEqual({ updated: 3 });
    expect(c.models.StudentProfile.update).toHaveBeenCalledWith({
      id: "p1",
      avatarSeed: "seed",
      avatarOverrides: '{"hair":"long"}',
    });
    expect(c.models.SectionProgress.update).toHaveBeenCalledTimes(2);
  });

  it("rejects overrides that are not JSON", async () => {
    await expect(flowSyncAvatar(client(), student, { studentId: "stu", avatarOverrides: "{bad" })).rejects.toThrow();
  });
});
