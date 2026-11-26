/**
 * Who may call each gamification operation.
 *
 * These mutations used to be open to every signed-in user and took any
 * studentId, so anyone could award XP or badges to anyone or rewrite another
 * student's AI memory. Now, for a signed-in (Cognito user pool) caller:
 *
 * - Admins may call anything.
 * - gamificationAction, which the app uses for everything, checks the caller
 *   itself (engineActions.ts).
 * - Section operations need an instructor of that section.
 * - The single-step operations (awardXP, checkBadges, memory writers and so
 *   on) are backend-only: the app no longer calls them, and some take amounts
 *   or text a student could otherwise make up.
 * - Anything not listed here is refused.
 *
 * Backend callers (Lambdas using IAM, or invoking this function directly)
 * have no user identity and are trusted.
 */

/** Check the caller themselves. */
const SELF_AUTHORIZING_OPERATIONS = new Set(["gamificationAction"]);

/** Act on args.sectionID; the caller must instruct that section. */
const SECTION_INSTRUCTOR_OPERATIONS = new Set(["generateSkillTree", "rebuildLeaderboard"]);

/** Use the caller's own identity, not an argument. */
const CALLER_OPERATIONS = new Set(["claimStorybookBadges"]);

/** No user but an Admin. */
const ADMIN_OPERATIONS = new Set([
  "awardXP",
  "checkBadges",
  "updateStreak",
  "upsertStudentMemory",
  "bootstrapStudentMemory",
  "updateStudentUnitMemoryFromGrade",
  "rebuildStudentMemoryProfile",
  "checkPersonalBest",
  "recomputeProgress",
  "checkEasterEggs",
  "discoverEasterEgg",
  "advanceSkillProgress",
  "evaluateSkillsForUnit",
  "checkBadgesBatch",
  "updateSquadXP",
  "contributeToChallenge",
  "applyBattleStakes",
]);

export type GamificationCaller =
  | { kind: "backend" }
  | { kind: "user"; ids: string[]; groups: string[] };

function parseGroups(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((g): g is string => typeof g === "string");
  if (typeof raw === "string" && raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((g): g is string => typeof g === "string");
    } catch {
      // a single group name
    }
    return [raw];
  }
  return [];
}

/**
 * A user pool identity always carries `claims`. An IAM identity from a
 * Cognito identity pool (a browser) is not a backend caller.
 */
export function gamificationCaller(identity: any): GamificationCaller | null {
  if (!identity) return { kind: "backend" };
  const claims = identity.claims;
  if (claims && typeof claims === "object") {
    const ids = [
      identity.username,
      claims["cognito:username"],
      claims.username,
      identity.sub,
      claims.sub,
    ].filter((v): v is string => typeof v === "string" && v.length > 0);
    const groups = parseGroups(identity.groups ?? claims["cognito:groups"]);
    return { kind: "user", ids: [...new Set(ids)], groups };
  }
  if (identity.cognitoIdentityPoolId || identity.cognitoIdentityId) return null;
  return { kind: "backend" };
}

export function authorizeGamificationCall(
  fieldName: string,
  args: Record<string, unknown> | null | undefined,
  identity: any,
): void {
  const caller = gamificationCaller(identity);
  if (!caller) throw new Error(`Unauthorized: ${fieldName} is not available to this caller`);
  if (caller.kind === "backend") return;
  if (caller.groups.includes("Admins")) return;

  if (SELF_AUTHORIZING_OPERATIONS.has(fieldName)) return;
  if (SECTION_INSTRUCTOR_OPERATIONS.has(fieldName)) {
    const sectionID = args?.sectionID;
    if (
      typeof sectionID === "string" &&
      sectionID &&
      caller.groups.includes(`section-${sectionID}-instructors`)
    ) {
      return;
    }
    throw new Error(`Unauthorized: ${fieldName} needs an instructor of that section`);
  }
  if (CALLER_OPERATIONS.has(fieldName)) return;
  if (ADMIN_OPERATIONS.has(fieldName)) {
    throw new Error(`Unauthorized: ${fieldName} is for admins only`);
  }
  throw new Error(`Unauthorized: ${fieldName} is not available to signed-in users`);
}

/** For the schema consistency test: every operation this file decides on. */
export const AUTHORIZED_OPERATIONS = [
  ...SELF_AUTHORIZING_OPERATIONS,
  ...SECTION_INSTRUCTOR_OPERATIONS,
  ...CALLER_OPERATIONS,
  ...ADMIN_OPERATIONS,
];
