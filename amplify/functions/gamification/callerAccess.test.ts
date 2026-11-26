import { describe, it, expect } from "vitest";
import {
  AUTHORIZED_OPERATIONS,
  authorizeGamificationCall,
  gamificationCaller,
} from "./callerAccess";

/** A Cognito user pool identity as AppSync passes it to a Lambda resolver. */
function user(username: string, groups: string[] = []) {
  return {
    sub: `${username}-sub`,
    username,
    groups,
    claims: { sub: `${username}-sub`, "cognito:username": username, "cognito:groups": groups },
  };
}

const student = user("stu", ["Learners", "section-s1-learners"]);
const teacher = user("teach", ["Instructors", "section-s1-instructors"]);
const admin = user("boss", ["Admins"]);

describe("gamificationCaller", () => {
  it("treats no identity and backend IAM as the backend", () => {
    expect(gamificationCaller(undefined)).toEqual({ kind: "backend" });
    expect(gamificationCaller({ accountId: "123", userArn: "arn:aws:sts::123:assumed-role/fn" })).toEqual({
      kind: "backend",
    });
  });

  it("refuses IAM callers from a Cognito identity pool", () => {
    expect(gamificationCaller({ cognitoIdentityPoolId: "pool", cognitoIdentityId: "id" })).toBeNull();
  });

  it("reads ids and groups from a user pool identity, groups as a JSON string too", () => {
    expect(gamificationCaller(user("stu", ["A"]))).toEqual({ kind: "user", ids: ["stu", "stu-sub"], groups: ["A"] });
    expect(
      gamificationCaller({ sub: "x", claims: { sub: "x", "cognito:groups": '["Admins"]' } }),
    ).toEqual({ kind: "user", ids: ["x"], groups: ["Admins"] });
  });
});

describe("authorizeGamificationCall", () => {
  it("leaves gamificationAction to check the caller itself", () => {
    expect(() => authorizeGamificationCall("gamificationAction", { action: "awardXP" }, student)).not.toThrow();
  });

  it("refuses the single-step operations to students and instructors, even for themselves", () => {
    for (const op of ["awardXP", "upsertStudentMemory", "rebuildStudentMemoryProfile", "discoverEasterEgg", "checkBadges"]) {
      expect(() => authorizeGamificationCall(op, { studentId: "stu" }, student)).toThrow(/admins only/);
      expect(() => authorizeGamificationCall(op, { studentId: "stu" }, teacher)).toThrow(/admins only/);
    }
  });

  it("lets only that section's instructors run section operations", () => {
    expect(() => authorizeGamificationCall("rebuildLeaderboard", { sectionID: "s1" }, teacher)).not.toThrow();
    expect(() => authorizeGamificationCall("generateSkillTree", { unitID: "u1", sectionID: "s1" }, teacher)).not.toThrow();
    expect(() => authorizeGamificationCall("rebuildLeaderboard", { sectionID: "s2" }, teacher)).toThrow(/instructor/);
    expect(() => authorizeGamificationCall("generateSkillTree", { unitID: "u1" }, teacher)).toThrow(/instructor/);
    expect(() => authorizeGamificationCall("rebuildLeaderboard", { sectionID: "s1" }, student)).toThrow(/instructor/);
  });

  it("keeps batch and squad or challenge XP operations to admins and the backend", () => {
    for (const op of ["checkBadgesBatch", "contributeToChallenge", "updateSquadXP", "applyBattleStakes"]) {
      expect(() => authorizeGamificationCall(op, { studentId: "stu" }, student)).toThrow(/admins only/);
      expect(() => authorizeGamificationCall(op, {}, admin)).not.toThrow();
      expect(() => authorizeGamificationCall(op, {}, undefined)).not.toThrow();
    }
  });

  it("lets anyone claim storybook badges for themselves", () => {
    expect(() => authorizeGamificationCall("claimStorybookBadges", { completedTasks: [] }, student)).not.toThrow();
  });

  it("lets admins and the backend act on anyone", () => {
    expect(() => authorizeGamificationCall("awardXP", { studentId: "anyone" }, admin)).not.toThrow();
    expect(() => authorizeGamificationCall("awardXP", { studentId: "anyone" }, { sub: "test" })).not.toThrow();
  });

  it("refuses operations it does not know", () => {
    expect(() => authorizeGamificationCall("somethingNew", {}, student)).toThrow(/not available/);
  });

  it("covers every operation once", () => {
    expect(new Set(AUTHORIZED_OPERATIONS).size).toBe(AUTHORIZED_OPERATIONS.length);
  });
});
