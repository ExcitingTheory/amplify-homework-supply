import { describe, it, expect, vi } from "vitest";

vi.mock("@aws-amplify/backend/function/runtime", () => ({
  getAmplifyDataClientConfig: vi.fn(),
}));

import { authorizeFlow, parseActionArgs, runGamificationAction } from "./engineActions";

/** A Cognito user pool identity as AppSync passes it to a Lambda resolver. */
function user(username: string, groups: string[] = []) {
  return {
    sub: username,
    username,
    groups,
    claims: { sub: username, "cognito:username": username, "cognito:groups": groups },
  };
}

const student = user("stu", ["Learners", "section-s1-learners"]);
const teacher = user("teach", ["Instructors", "section-s1-instructors"]);
const otherTeacher = user("other", ["Instructors", "section-s9-instructors"]);
const admin = user("boss", ["Admins"]);

/** Data client with just what the caller checks read. */
function client(opts: { progressSections?: string[]; gradeSections?: string[]; unitOwner?: string } = {}) {
  return {
    models: {
      SectionProgress: {
        listSectionProgressByStudentId: vi.fn(async () => ({
          data: (opts.progressSections ?? []).map((sectionId) => ({ sectionId })),
        })),
      },
      Grade: {
        listGradeByOwnerAndSectionID: vi.fn(async (args: any) => ({
          data: (opts.gradeSections ?? []).includes(args.sectionID.eq) ? [{ id: "g" }] : [],
        })),
      },
      Unit: {
        get: vi.fn(async () => ({ data: opts.unitOwner ? { owner: opts.unitOwner } : null })),
      },
    },
  };
}

describe("authorizeFlow: student flows", () => {
  it("lets a student act for themselves, unprivileged", async () => {
    const result = await authorizeFlow(client(), student, "awardXP", { studentId: "stu", reason: "X" });
    expect(result).toEqual({ caller: { privileged: false }, args: { studentId: "stu", reason: "X" } });
  });

  it("fills in the caller when no student is given", async () => {
    const result = await authorizeFlow(client(), student, "updateLearningMemory", { unitID: "u1" });
    expect(result.args.studentId).toBe("stu");
  });

  it("refuses a student acting for another student", async () => {
    await expect(authorizeFlow(client(), student, "awardXP", { studentId: "pal" })).rejects.toThrow(/Unauthorized/);
    await expect(authorizeFlow(client(), student, "updateLearningMemory", { studentId: "pal" })).rejects.toThrow(
      /Unauthorized/,
    );
  });

  it("lets admins act for anyone, privileged", async () => {
    const result = await authorizeFlow(client(), admin, "recordGradeCompletion", { studentId: "pal" });
    expect(result.caller).toEqual({ privileged: true });
  });

  it("lets an instructor act for a student in one of their sections", async () => {
    const viaProgress = await authorizeFlow(client({ progressSections: ["s1"] }), teacher, "awardXP", {
      studentId: "pal",
    });
    expect(viaProgress.caller).toEqual({ privileged: true });
    const viaGrade = await authorizeFlow(client({ gradeSections: ["s1"] }), teacher, "awardXP", { studentId: "pal" });
    expect(viaGrade.caller).toEqual({ privileged: true });
  });

  it("refuses an instructor for a student outside their sections", async () => {
    await expect(
      authorizeFlow(client({ progressSections: ["s1"] }), otherTeacher, "awardXP", { studentId: "pal" }),
    ).rejects.toThrow(/Unauthorized/);
  });

  it("syncs only the caller's own avatar", async () => {
    const result = await authorizeFlow(client(), admin, "syncAvatar", { studentId: "pal", avatarSeed: "x" });
    expect(result.args).toEqual({ studentId: "boss", avatarSeed: "x" });
  });

  it("refuses browser IAM identities", async () => {
    await expect(
      authorizeFlow(client(), { cognitoIdentityPoolId: "pool", cognitoIdentityId: "id" }, "awardXP", {}),
    ).rejects.toThrow(/signed-in user/);
  });
});

describe("authorizeFlow: section flows", () => {
  it("generateSkillTree: section instructors and the unit's owner", async () => {
    await expect(authorizeFlow(client(), teacher, "generateSkillTree", { unitID: "u1", sectionID: "s1" })).resolves
      .toBeTruthy();
    await expect(
      authorizeFlow(client({ unitOwner: "other::other" }), otherTeacher, "generateSkillTree", { unitID: "u1" }),
    ).resolves.toBeTruthy();
    await expect(
      authorizeFlow(client({ unitOwner: "teach::teach" }), otherTeacher, "generateSkillTree", { unitID: "u1" }),
    ).rejects.toThrow(/Unauthorized/);
    await expect(authorizeFlow(client(), student, "generateSkillTree", { unitID: "u1", sectionID: "s1" })).rejects
      .toThrow(/Unauthorized/);
  });

  it("rebuildLeaderboard: members of the section", async () => {
    await expect(authorizeFlow(client(), student, "rebuildLeaderboard", { sectionID: "s1" })).resolves.toBeTruthy();
    await expect(authorizeFlow(client(), student, "rebuildLeaderboard", { sectionID: "s2" })).rejects.toThrow(
      /Unauthorized/,
    );
  });
});

describe("runGamificationAction and parseActionArgs", () => {
  it("refuses unknown and inherited action names before doing anything", async () => {
    await expect(runGamificationAction(student, { action: "toString" })).rejects.toThrow(/Unknown gamification action/);
    await expect(runGamificationAction(student, { action: "engineAwardXP" })).rejects.toThrow(
      /Unknown gamification action/,
    );
  });

  it("parses JSON-string or object args, and rejects anything else", () => {
    expect(parseActionArgs('{"a":1}')).toEqual({ a: 1 });
    expect(parseActionArgs({ a: 1 })).toEqual({ a: 1 });
    expect(parseActionArgs(undefined)).toEqual({});
    expect(() => parseActionArgs("{bad")).toThrow(/JSON/);
    expect(() => parseActionArgs("[1]")).toThrow(/JSON object/);
  });
});
