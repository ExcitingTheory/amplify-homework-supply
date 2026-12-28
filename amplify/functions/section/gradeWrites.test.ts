import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GradeConflictError,
  runGradeAction,
  type GradeCaller,
  type GradeStore,
  type StoredGrade,
  type StoredResponse,
} from "./gradeWrites";
import {
  answerDigest,
  exactDigest,
  signSummary,
  signVerdict,
} from "../../../src/utils/gradingSignature";

const SECRET = "test-grading-secret-0123456789abcdef";
const IDENTITY = "us-east-1:00000000-0000-0000-0000-000000000001";

const caller: GradeCaller = {
  userId: "sub-1",
  username: "sub-1",
  groups: ["section-s1-learners"],
  ownerIds: ["sub-1", "sub-1::sub-1"],
};

function memoryStore(overrides: Partial<GradeStore> = {}) {
  const grades = new Map<string, StoredGrade>();
  const responses = new Map<string, StoredResponse>();
  const assignmentUpdates: Array<{ id: string; lateStatus: string }> = [];
  let ids = 0;
  const store: GradeStore = {
    async getGrade(id) {
      const g = grades.get(id);
      return g ? { ...g } : null;
    },
    async createGrade(input) {
      const grade = { id: (input.id as string) ?? `g${++ids}`, _version: 1, ...input } as StoredGrade;
      grades.set(grade.id, grade);
      return { ...grade };
    },
    async updateGrade(input, expectedVersion) {
      const current = grades.get(input.id as string)!;
      if ((current._version ?? null) !== (expectedVersion ?? null)) throw new GradeConflictError();
      const next = { ...current, ...input, _version: (expectedVersion ?? 0) + 1 } as StoredGrade;
      grades.set(next.id, next);
      return { ...next };
    },
    async getResponse(id) {
      const r = responses.get(id);
      return r ? { ...r } : null;
    },
    async putResponse(input) {
      responses.set(input.id as string, { ...(responses.get(input.id as string) ?? {}), ...input } as StoredResponse);
    },
    async listResponses(gradeId) {
      return [...responses.values()].filter((r) => r.gradeID === gradeId);
    },
    async getUnit(id) {
      return id === "unit-1" ? { id, owner: "teacher", _version: 3, timeLimitSeconds: 0 } : null;
    },
    async getSection() {
      return { id: "s1", lateWorkPolicy: { acceptLateWork: true, scorePenaltyPercent: 10, xpPenaltyPercent: 50 } };
    },
    async listAssignments() {
      return [{ id: "a1", sectionID: "s1", dueDate: "2000-01-01T00:00:00Z", lateStatus: null }];
    },
    async updateAssignment(input) {
      assignmentUpdates.push(input);
    },
    async platformAcceptsOutsideDates() {
      return true;
    },
    async getPracticeSession(id) {
      return id === "ps1"
        ? { id, owner: "sub-1::sub-1", unitID: "unit-1" }
        : { id, owner: "someone-else", unitID: "unit-1" };
    },
    async listPracticeGrades(practiceSessionId) {
      return [...grades.values()].filter((g) => g.practiceSessionID === practiceSessionId);
    },
    ...overrides,
  };
  return { store, grades, responses, assignmentUpdates };
}

const verdict = (fields: Record<string, unknown> = {}) =>
  signVerdict({
    kind: "verdict",
    sub: "sub-1",
    unitId: "unit-1",
    blockRef: "ref-a",
    blockType: "custom-answer",
    questionKey: "q1",
    questionCount: 1,
    unitBlockCount: 2,
    inputMethod: "text",
    answerDigest: answerDigest("text", "Paris"),
    correct: true,
    verdict: "correct",
    score: 100,
    reason: "Right",
    needsReview: false,
    ...fields,
  } as any);

async function start(store: GradeStore, sectionId: string | undefined = "s1") {
  const { grade } = (await runGradeAction(store, caller, {
    action: "startGrade",
    args: JSON.stringify({ unitId: "unit-1", sectionId, identityId: IDENTITY, accuracy: 100, complete: true }),
  })) as any;
  return grade;
}

const save = (store: GradeStore, gradeId: string, args: Record<string, unknown>) =>
  runGradeAction(store, caller, {
    action: "saveResponse",
    args: { gradeId, blockKey: "a", questionKey: "q1", response: { inputMethod: "TEXT", text: "Paris" }, ...args },
  }) as Promise<any>;

describe("gradeAction", () => {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env.GRADING_SIGNING_SECRET;
    process.env.GRADING_SIGNING_SECRET = SECRET;
  });
  afterEach(() => {
    process.env.GRADING_SIGNING_SECRET = previous;
  });

  it("starts grades with owner, section and group from the caller", async () => {
    const { store } = memoryStore();
    const grade = await start(store);
    expect(grade).toMatchObject({
      owner: "sub-1::sub-1",
      unitID: "unit-1",
      sectionID: "s1",
      instructorGroup: "section-s1-instructors",
      identityId: IDENTITY,
      instructor: "teacher",
      complete: false,
      accuracy: null,
      data: {},
    });
    await expect(start(store, "other-section")).rejects.toThrow(/not in that section/);
  });

  it("stores answers without a token, but never their verdicts", async () => {
    const { store, responses } = memoryStore();
    const grade = await start(store);
    await save(store, grade.id, {
      response: { inputMethod: "TEXT", text: "Paris", verdict: "CORRECT", correct: true, score: 100, attempts: 1 },
    });
    expect(responses.get(`${grade.id}:a:q1`)).toMatchObject({ text: "Paris", verdict: null, correct: null });
  });

  it("stores a signed verdict and decides the grade from it", async () => {
    const { store, responses, grades, assignmentUpdates } = memoryStore();
    const grade = await start(store);
    const first = await save(store, grade.id, { token: verdict() });
    expect(responses.get(`${grade.id}:a:q1`)).toMatchObject({
      verdict: "CORRECT",
      correct: true,
      blockRef: "ref-a",
      blockType: "custom-answer",
      attempts: 1,
    });
    expect(first.grade).toMatchObject({ complete: false, gradedBlockCount: 2, percentComplete: 50 });

    await runGradeAction(store, caller, {
      action: "saveResponse",
      args: {
        gradeId: grade.id,
        blockKey: "b",
        questionKey: "q2",
        response: { inputMethod: "TEXT", text: "Rome" },
        token: verdict({
          blockRef: "ref-b",
          questionKey: "q2",
          answerDigest: answerDigest("text", "Rome"),
          correct: false,
          verdict: "incorrect",
          score: 0,
        }),
      },
    });
    const decided = grades.get(grade.id)!;
    expect(decided.complete).toBe(true);
    expect(decided.percentComplete).toBe(100);
    // (100% + 0%) / 2 = 50%, less the section's 10% late penalty.
    expect(decided.accuracy).toBe(45);
    expect(JSON.parse(decided.latePolicy as string)).toMatchObject({ lateStatus: "KEPT", xpPenaltyPercent: 50 });
    expect(assignmentUpdates).toEqual([{ id: "a1", lateStatus: "KEPT" }]);
  });

  it("rejects verdicts that do not match the answer, student or question", async () => {
    const { store } = memoryStore();
    const grade = await start(store);
    await expect(
      save(store, grade.id, { response: { inputMethod: "TEXT", text: "Lyon" }, token: verdict() }),
    ).rejects.toThrow(/does not match/);
    await expect(save(store, grade.id, { token: verdict({ sub: "sub-2" }) })).rejects.toThrow(/someone else/);
    await expect(save(store, grade.id, { token: verdict({ questionKey: "q9" }) })).rejects.toThrow(/another question/);
    await expect(save(store, grade.id, { token: verdict({ unitId: "unit-2" }) })).rejects.toThrow(/another unit/);
    await expect(save(store, grade.id, { token: "forged.token" })).rejects.toThrow(/signature|Malformed/);
  });

  it("counts a resent verdict once", async () => {
    const { store, responses } = memoryStore();
    const grade = await start(store);
    const token = verdict();
    await save(store, grade.id, { token });
    await save(store, grade.id, { token });
    expect(responses.get(`${grade.id}:a:q1`)?.attempts).toBe(1);
    await save(store, grade.id, { token: verdict() });
    expect(responses.get(`${grade.id}:a:q1`)).toMatchObject({ attempts: 2 });
    expect(responses.get(`${grade.id}:a:q1`)?.history).toHaveLength(1);
  });

  it("keeps block display state but not its scores", async () => {
    const { store } = memoryStore();
    const grade = await start(store);
    const { grade: saved } = (await runGradeAction(store, caller, {
      action: "saveBlockState",
      args: { gradeId: grade.id, state: { a: { complete: true, accuracy: 1, tabIndex: 2 }, b: { complete: true, accuracy: 1 } } },
    })) as any;
    expect(saved.data).toEqual({ a: { tabIndex: 2 }, b: {} });
    expect(saved.complete).toBe(false);
  });

  it("keeps a completed grade final", async () => {
    const { store, grades } = memoryStore();
    const grade = await start(store);
    grades.set(grade.id, {
      ...grades.get(grade.id)!,
      complete: true,
      accuracy: 88,
      data: JSON.stringify({ a: { complete: true, accuracy: 0.88 } }),
    });
    const { grade: saved } = (await runGradeAction(store, caller, {
      action: "saveBlockState",
      args: { gradeId: grade.id, state: { a: { tabIndex: 1, accuracy: 0 } } },
    })) as any;
    expect(saved).toMatchObject({ complete: true, accuracy: 88, data: { a: { complete: true, accuracy: 0.88, tabIndex: 1 } } });
  });

  it("only writes the caller's own grades", async () => {
    const { store } = memoryStore();
    const grade = await start(store);
    const other = { ...caller, userId: "sub-2", ownerIds: ["sub-2"] };
    await expect(
      runGradeAction(store, other, { action: "saveBlockState", args: { gradeId: grade.id, state: {} } }),
    ).rejects.toThrow(/not owned/);
    await expect(runGradeAction(store, caller, { action: "deleteGrade", args: {} })).rejects.toThrow(/Unknown/);
  });

  it("saves a signed summary of the caller's own grade", async () => {
    const { store } = memoryStore();
    const grade = await start(store);
    const feedback = JSON.stringify({ overall: "Well done" });
    const token = signSummary({ kind: "summary", sub: "sub-1", gradeId: grade.id, digest: exactDigest(feedback) });
    const { grade: saved } = (await runGradeAction(store, caller, {
      action: "saveSummary",
      args: { gradeId: grade.id, feedback, token },
    })) as any;
    expect(saved.feedback).toEqual({ overall: "Well done" });
    await expect(
      runGradeAction(store, caller, {
        action: "saveSummary",
        args: { gradeId: grade.id, feedback: JSON.stringify({ overall: "Forged" }), token },
      }),
    ).rejects.toThrow(/does not match/);
  });

  it("records only the caller's own uploads", async () => {
    const { store } = memoryStore();
    const grade = await start(store);
    const own = `private/${IDENTITY}/user-submissions/x.mp3`;
    const { grade: saved } = (await runGradeAction(store, caller, {
      action: "addFiles",
      args: { gradeId: grade.id, files: [own] },
    })) as any;
    expect(saved.files).toEqual([own]);
    await expect(
      runGradeAction(store, caller, {
        action: "addFiles",
        args: { gradeId: grade.id, files: ["private/us-east-1:someone/x.mp3"] },
      }),
    ).rejects.toThrow(/not your uploads/);
  });

  it("grades practice drills from verified drill answers only", async () => {
    const { store, grades } = memoryStore();
    // The browser cannot pick the unit, section or attempt of a practice grade.
    const { grade } = (await runGradeAction(store, caller, {
      action: "startGrade",
      args: { practiceSessionID: "ps1", unitId: "other-unit", sectionId: "s1", attempt: 9 },
    })) as any;
    expect(grade).toMatchObject({
      practiceSessionID: "ps1",
      unitID: "unit-1",
      sectionID: null,
      instructorGroup: null,
      attempt: 1,
      complete: false,
    });
    await expect(
      runGradeAction(store, caller, { action: "startGrade", args: { practiceSessionID: "ps2" } }),
    ).rejects.toThrow(/not yours/);

    // Verdicts for the unit itself do not count on a drill grade.
    await expect(save(store, grade.id, { token: verdict() })).rejects.toThrow(/another unit/);
    await save(store, grade.id, { token: verdict({ unitId: "drill-ps1" }) });

    // Finishing with one of two blocks done: accuracy over the done block.
    const finished = (await runGradeAction(store, caller, {
      action: "recordPracticeGrade",
      args: { practiceSessionId: "ps1" },
    })) as any;
    expect(finished.grade).toMatchObject({ id: grade.id, complete: true, accuracy: 100, percentComplete: 50 });
    expect(grades.get(grade.id)?.latePolicy ?? null).toBeNull();

    // Finishing again returns the same final grade; a new attempt is a new grade.
    const again = (await runGradeAction(store, caller, {
      action: "recordPracticeGrade",
      args: { practiceSessionId: "ps1" },
    })) as any;
    expect(again.grade.id).toBe(grade.id);
    const next = (await runGradeAction(store, caller, {
      action: "startGrade",
      args: { practiceSessionID: "ps1" },
    })) as any;
    expect(next.grade).toMatchObject({ attempt: 2, complete: false });
  });

  it("records a finished drill with no answers as an empty attempt", async () => {
    const { store } = memoryStore();
    const { grade } = (await runGradeAction(store, caller, {
      action: "recordPracticeGrade",
      args: { practiceSessionId: "ps1" },
    })) as any;
    expect(grade).toMatchObject({ practiceSessionID: "ps1", attempt: 1, accuracy: 0, complete: true, percentComplete: 0 });
    await expect(
      runGradeAction(store, caller, { action: "recordPracticeGrade", args: { practiceSessionId: "ps2" } }),
    ).rejects.toThrow(/not yours/);
  });

  it("stores the cue of a block on a call-response slide and scores it there", async () => {
    const { store, responses, grades } = memoryStore();
    const grade = await start(store);
    await save(store, grade.id, {
      blockKey: "nested",
      token: verdict({ blockRef: "nested", parentBlockRef: "cr", parentQuestionKey: "r1", unitBlockCount: 1 }),
    });
    expect(responses.get(`${grade.id}:nested:q1`)).toMatchObject({
      parentBlockRef: "cr",
      parentQuestionKey: "r1",
    });
    const data = JSON.parse(grades.get(grade.id)!.data as string);
    expect(data.nested).toBeUndefined();
    expect(data.cr.cues.r1.slide.blocks.nested).toMatchObject({ complete: true });
    expect(grades.get(grade.id)!.complete).toBe(false);
  });
});
