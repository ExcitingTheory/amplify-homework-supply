/**
 * Gamification flows: the multi-step operations the app triggers (award XP,
 * record a completed grade, update learning memory, advance a skill, and so
 * on), built from the engine functions.
 *
 * These run only in the gamification Lambda (engineActions.ts) with an IAM
 * data client, after the Lambda has checked who is calling. Students can only
 * read their XP logs, profiles, section progress and AI memory, so nothing
 * here may run with a student's credentials. The server actions in
 * gamification.ts just forward to the Lambda.
 *
 * Not a "use server" module: it is plain code shared with the Lambda bundle.
 */

import {
  XP_AMOUNTS,
  engineAwardXP,
  engineCheckBadges,
  engineUpdateStreak,
  engineUpdateSquadXP,
  engineCheckPersonalBest,
  engineCheckEasterEggs,
  engineDiscoverEasterEgg,
  engineUpdateStudentUnitMemory,
  engineRebuildStudentMemoryProfile,
  engineRebuildSectionMemory,
  engineAdvanceSkillProgress,
  engineGenerateSkillTree,
  engineRebuildLeaderboard,
} from "./gamification-engine";

/** What the Lambda learned about the caller before running a flow. */
export interface FlowCaller {
  /** Admin, Moderator, or an instructor of a section the student is in. */
  privileged: boolean;
}

/**
 * Reasons the app may ask to award directly. The rest (streaks, personal
 * bests, easter eggs, on-time and challenge bonuses, perfect scores) are only
 * awarded by the engine itself. HOMEWORK_SUBMITTED is paid only by
 * flowRecordGradeCompletion, once the backend has marked the grade complete,
 * so the late policy decided at completion applies to it.
 */
export const CLAIMABLE_XP_REASONS = new Set([
  "AI_FEEDBACK_REVISED",
  "ALL_BLOCKS_COMPLETED",
  "PEER_REVIEW_GIVEN",
  "PEER_REVIEW_HOSTED",
  "NAILED_IT",
  "PRACTICE_DRILL_COMPLETED",
  "PRACTICE_DRILL_ACCURACY_BONUS",
]);

/** Reasons only a privileged caller may award (computed across students). */
export const PRIVILEGED_XP_REASONS = new Set(["PEER_REVIEW_TOP_REVIEWER"]);

function ownerMatchesStudent(owner: unknown, studentId: string): boolean {
  if (typeof owner !== "string" || !owner) return false;
  return owner === studentId || owner.split("::").includes(studentId);
}

/** The student's own grade, or an error: XP for a grade needs a real one. */
async function requireStudentGrade(client: any, gradeId: unknown, studentId: string) {
  if (typeof gradeId !== "string" || !gradeId) {
    throw new Error("A grade reference is required");
  }
  const { data: grade } = await client.models.Grade.get({ id: gradeId });
  if (!grade || grade._deleted || !ownerMatchesStudent(grade.owner, studentId)) {
    throw new Error("Grade not found for this student");
  }
  return grade;
}

/**
 * Submission XP after the late policy the backend applied at completion
 * (Grade.latePolicy): none for dropped work, less for a configured penalty.
 */
function latePolicyXP(value: unknown): number | undefined {
  let policy: any = value;
  if (typeof value === "string") {
    try {
      policy = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!policy || typeof policy !== "object") return undefined;
  if (policy.lateStatus === "DROPPED") return 0;
  const penalty = Number(policy.xpPenaltyPercent);
  if (policy.lateStatus === "KEPT" && Number.isFinite(penalty)) {
    const base = XP_AMOUNTS.HOMEWORK_SUBMITTED ?? 0;
    return Math.max(0, Math.round(base * (1 - Math.min(100, Math.max(0, penalty)) / 100)));
  }
  return undefined;
}

function clampAccuracy(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(100, value));
}

async function afterXP(
  client: any,
  studentId: string,
  sectionID: string | undefined,
  xpResult: any,
) {
  // Awaited: work left running after a Lambda returns can be frozen.
  await Promise.allSettled([
    engineCheckBadges(client, { studentId, sectionID }),
    engineUpdateStreak(client, { studentId }),
    xpResult && !xpResult.alreadyAwarded && xpResult.xpAmount > 0
      ? engineUpdateSquadXP(client, { studentId, xpAmount: xpResult.xpAmount })
      : Promise.resolve(null),
  ]);
}

export async function flowAwardXP(
  client: any,
  caller: FlowCaller,
  args: {
    studentId: string;
    reason: string;
    referenceId?: string;
    sectionID?: string;
    unitID?: string;
    accuracy?: number;
    overrideAmount?: number;
  },
) {
  const { studentId, reason } = args;
  const allowed =
    CLAIMABLE_XP_REASONS.has(reason) ||
    (caller.privileged && PRIVILEGED_XP_REASONS.has(reason));
  if (!allowed || !XP_AMOUNTS[reason]) {
    throw new Error(`XP reason ${reason} cannot be awarded directly`);
  }

  const { sectionID, unitID } = args;
  const xpResult = await engineAwardXP(client, {
    studentId,
    reason,
    referenceId: args.referenceId,
    sectionID,
    unitID,
    accuracy: clampAccuracy(args.accuracy),
    overrideAmount: args.overrideAmount,
  });
  await afterXP(client, studentId, sectionID, xpResult);
  return xpResult;
}

export async function flowRecordGradeCompletion(
  client: any,
  _caller: FlowCaller,
  args: {
    studentId: string;
    unitID: string;
    accuracy?: number;
    referenceId: string;
    submissionText?: string;
    sectionID?: string;
    xpOverrideAmount?: number;
  },
) {
  const { studentId, submissionText } = args;
  const grade = await requireStudentGrade(client, args.referenceId, studentId);
  // Only the backend marks a grade complete (gradeAction), so completion
  // rewards wait for that and use its accuracy and late policy.
  if (grade.complete !== true) {
    throw new Error("The grade is not complete");
  }
  const referenceId = grade.id as string;
  const unitID: string = grade.unitID || args.unitID;
  const sectionID: string | undefined = grade.sectionID || args.sectionID || undefined;
  const accuracy = clampAccuracy(grade.accuracy) ?? 0;
  const lateXP = latePolicyXP(grade.latePolicy);
  const xpOverrideAmount =
    lateXP === undefined
      ? args.xpOverrideAmount
      : Math.min(lateXP, args.xpOverrideAmount ?? lateXP);

  // 1. Award XP (blocking: the core operation)
  let xpResult: any = null;
  try {
    xpResult = await engineAwardXP(client, {
      studentId,
      reason: "HOMEWORK_SUBMITTED",
      referenceId,
      sectionID,
      unitID,
      accuracy,
      overrideAmount: xpOverrideAmount,
    });
  } catch (err) {
    console.error("[gamification flow] awardXP error:", err);
  }

  // 1b. On-time bonus: submitted before Assignment.dueDate
  if (sectionID && unitID) {
    try {
      const { data: assignmentData } = await client.models.Assignment.list({
        filter: { sectionID: { eq: sectionID }, unitID: { eq: unitID } },
        limit: 1,
      });
      const assignment = (assignmentData || [])[0];
      if (assignment?.dueDate && new Date() <= new Date(assignment.dueDate)) {
        await engineAwardXP(client, {
          studentId,
          reason: "ON_TIME_SUBMISSION",
          referenceId: `${referenceId}-ontime`,
          sectionID,
          unitID,
          accuracy,
        });
      }
    } catch (err) {
      console.warn("[gamification flow] on-time check error:", err);
    }
  }

  // 2. Badges, streak and squad XP
  await afterXP(client, studentId, sectionID, xpResult);

  // 3. Personal best (needed for the UI)
  let personalBest: any = null;
  try {
    personalBest = await engineCheckPersonalBest(client, {
      studentId,
      unitID,
      score: accuracy,
    });
  } catch (err) {
    console.error("[gamification flow] checkPersonalBest error:", err);
  }

  // 4. Easter egg scan
  let easterEggs: any = null;
  if (submissionText) {
    try {
      easterEggs = await engineCheckEasterEggs(client, {
        studentId,
        submissionText,
        triggerType: undefined,
      });
    } catch (err) {
      console.error("[gamification flow] checkEasterEggs error:", err);
    }
  }

  return { xp: xpResult, personalBest, easterEggs };
}

export async function flowUpdateLearningMemory(
  client: any,
  _caller: FlowCaller,
  args: {
    studentId: string;
    unitID: string;
    accuracy: number;
    weakAreas?: string[];
    strongAreas?: string[];
    confusionPairs?: Array<{ conceptA: string; conceptB: string; frequency: number }>;
    accuracyBySource?: Record<string, number>;
    sourceType?: string;
    sectionID?: string;
  },
) {
  const { studentId, unitID, sectionID } = args;
  await engineUpdateStudentUnitMemory(client, {
    studentId,
    unitID,
    accuracy: clampAccuracy(args.accuracy) ?? 0,
    weakAreas: args.weakAreas ?? [],
    strongAreas: args.strongAreas ?? [],
    confusionPairs: args.confusionPairs ?? [],
    accuracyBySource: args.accuracyBySource ?? {},
    sourceType: args.sourceType ?? "practice",
  });
  await Promise.all([
    engineRebuildStudentMemoryProfile(client, { studentId }).catch((err: any) =>
      console.error("[gamification flow] rebuildProfile error:", err),
    ),
    sectionID
      ? engineRebuildSectionMemory(client, { studentId, sectionID, unitID }).catch(
          (err: any) => console.error("[gamification flow] sectionMemory error:", err),
        )
      : null,
  ]);
  return { success: true };
}

export async function flowAdvanceSkill(
  client: any,
  _caller: FlowCaller,
  args: { studentId: string; skillId: string; newStatus: string },
) {
  return engineAdvanceSkillProgress(client, args);
}

export async function flowGenerateSkillTree(
  client: any,
  _caller: FlowCaller,
  args: { unitID: string; sectionID?: string },
) {
  return engineGenerateSkillTree(client, {
    unitID: args.unitID,
    sectionID: args.sectionID || undefined,
  });
}

export async function flowDiscoverEasterEgg(
  client: any,
  _caller: FlowCaller,
  args: { studentId: string; eggId: string },
) {
  const result = await engineDiscoverEasterEgg(client, args);
  if (!result || "error" in result) return null;
  return result;
}

export async function flowRebuildLeaderboard(
  client: any,
  _caller: FlowCaller,
  args: { sectionID: string },
) {
  await engineRebuildLeaderboard(client, { sectionID: args.sectionID });
  return { rebuilt: true };
}

/**
 * Copies the student's chosen avatar onto their profile and section progress
 * rows (shown next to their name). Cosmetic only.
 */
export async function flowSyncAvatar(
  client: any,
  _caller: FlowCaller,
  args: {
    studentId: string;
    avatarStyle?: string;
    avatarOverrides?: string;
    avatarSeed?: string;
  },
) {
  const { studentId } = args;
  const avatar: Record<string, string> = {};
  if (typeof args.avatarStyle === "string") avatar.avatarStyle = args.avatarStyle.slice(0, 100);
  if (typeof args.avatarSeed === "string") avatar.avatarSeed = args.avatarSeed.slice(0, 200);
  if (typeof args.avatarOverrides === "string") {
    if (args.avatarOverrides.length > 5000) throw new Error("avatarOverrides is too long");
    JSON.parse(args.avatarOverrides);
    avatar.avatarOverrides = args.avatarOverrides;
  }
  if (Object.keys(avatar).length === 0) return { updated: 0 };

  let updated = 0;
  const { data: profiles } =
    await client.models.StudentProfile.listStudentProfileByStudentId({ studentId });
  for (const profile of (profiles || []).filter(Boolean)) {
    await client.models.StudentProfile.update({ id: profile.id, ...avatar });
    updated++;
  }
  const { data: rows } =
    await client.models.SectionProgress.listSectionProgressByStudentId({ studentId });
  for (const row of (rows || []).filter(Boolean)) {
    await client.models.SectionProgress.update({ id: row.id, ...avatar });
    updated++;
  }
  return { updated };
}

/** Every flow the gamificationAction mutation can run. */
export const GAMIFICATION_FLOWS = {
  awardXP: flowAwardXP,
  recordGradeCompletion: flowRecordGradeCompletion,
  updateLearningMemory: flowUpdateLearningMemory,
  advanceSkill: flowAdvanceSkill,
  generateSkillTree: flowGenerateSkillTree,
  discoverEasterEgg: flowDiscoverEasterEgg,
  rebuildLeaderboard: flowRebuildLeaderboard,
  syncAvatar: flowSyncAvatar,
} as const;

export type GamificationFlowName = keyof typeof GAMIFICATION_FLOWS;
