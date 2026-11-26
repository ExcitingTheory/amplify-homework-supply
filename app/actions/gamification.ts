"use server";

/**
 * Gamification Server Actions
 *
 * Students can only read their XP logs, profiles, section progress and AI
 * memory, so these actions no longer run the engine with the student's
 * credentials. Each one forwards to the gamificationAction mutation, where
 * the gamification Lambda checks the caller (the student, an Admin or
 * Moderator, or an instructor of the student's section) and runs the same
 * flow with backend credentials (app/actions/gamification-flows.ts).
 */

import { getServerClient } from "@/utils/amplifyServerClient";
import { chatCompletion } from "./chat";

/** Runs a gamification flow in the Lambda and returns its result. */
async function runGamificationAction<T>(
  action: string,
  args: Record<string, unknown>,
): Promise<T> {
  const client = getServerClient() as any;
  const { data, errors } = await client.mutations.gamificationAction({
    action,
    args: JSON.stringify(args),
  });
  if (errors?.length) {
    throw new Error(errors[0]?.message || `${action} failed`);
  }
  return (typeof data === "string" ? JSON.parse(data) : data) as T;
}

// ============================================================================
// Types
// ============================================================================

export interface AwardXPResult {
  alreadyAwarded: boolean;
  xpAmount: number;
  totalXP: number;
}

export interface PersonalBestResult {
  isNewBest: boolean;
  firstAttempt: boolean;
  bestScore: number;
  previousBest: number | null;
}

export interface EasterEggResult {
  discovered: Array<{ eggId: string; message: string; xpReward: number }>;
}

export interface GenerateSkillTreeResult {
  generated: boolean;
  reason?: string;
  unitID?: string;
  sectionID?: string;
  skillCount?: number;
  skills?: Array<{
    id: string;
    title: string;
    description: string;
    xpReward: number;
    prerequisites: string[];
  }>;
}

export interface GradeCompletionResult {
  xp: AwardXPResult | null;
  personalBest: PersonalBestResult | null;
  easterEggs: EasterEggResult | null;
}

// ============================================================================
// Core Actions
// ============================================================================

/**
 * Award XP for a single reason (e.g. NAILED_IT, PEER_REVIEW_HOSTED).
 * Batches the XP award + badge check + streak update into one server call.
 *
 * Replaces the client-side `awardXPAndCheck` utility from gamificationActions.ts.
 */
export async function awardXP(
  studentId: string,
  reason: string,
  referenceId?: string,
  sectionID?: string,
  unitID?: string,
  accuracy?: number,
  overrideAmount?: number,
): Promise<AwardXPResult | null> {
  try {
    return await runGamificationAction<AwardXPResult | null>("awardXP", {
      studentId,
      reason,
      referenceId: referenceId ?? undefined,
      sectionID: sectionID ?? undefined,
      unitID: unitID ?? undefined,
      accuracy: accuracy ?? undefined,
      overrideAmount: overrideAmount ?? undefined,
    });
  } catch (err) {
    console.error("[gamification action] awardXP error:", err);
    return null;
  }
}

/**
 * Record a grade completion — batches XP award, badge check, streak update,
 * squad XP update, personal best check, and easter egg scan into a single
 * server round-trip.
 *
 * Replaces 4-5 sequential client-side calls.
 */
export async function recordGradeCompletion(
  studentId: string,
  unitID: string,
  accuracy: number,
  referenceId: string,
  submissionText?: string,
  sectionID?: string,
  xpOverrideAmount?: number,
): Promise<GradeCompletionResult> {
  try {
    return await runGamificationAction<GradeCompletionResult>(
      "recordGradeCompletion",
      {
        studentId,
        unitID,
        accuracy,
        referenceId,
        submissionText: submissionText ?? undefined,
        sectionID: sectionID ?? undefined,
        xpOverrideAmount: xpOverrideAmount ?? undefined,
      },
    );
  } catch (err) {
    console.error("[gamification action] recordGradeCompletion error:", err);
    return { xp: null, personalBest: null, easterEggs: null };
  }
}

/**
 * Update learning memory after completion — merges weak/strong areas,
 * rebuilds the global profile and, when the work was done in a section, the
 * student's section memory (readable by that section's instructors).
 */
export async function updateLearningMemory(
  studentId: string,
  unitID: string,
  accuracy: number,
  weakAreas: string[],
  strongAreas: string[],
  options?: {
    confusionPairs?: Array<{
      conceptA: string;
      conceptB: string;
      frequency: number;
    }>;
    accuracyBySource?: Record<string, number>;
    sourceType?: string;
    /** Section the work was done in; updates the section memory too. */
    sectionID?: string;
  },
): Promise<{ success: boolean }> {
  // Callers that don't know the student ID (practice drills) pass "": the
  // Lambda uses the signed-in caller.
  try {
    return await runGamificationAction<{ success: boolean }>(
      "updateLearningMemory",
      {
        studentId: studentId || undefined,
        unitID,
        accuracy,
        weakAreas: weakAreas ?? [],
        strongAreas: strongAreas ?? [],
        confusionPairs: options?.confusionPairs ?? [],
        accuracyBySource: options?.accuracyBySource ?? {},
        sourceType: options?.sourceType ?? "practice",
        sectionID: options?.sectionID,
      },
    );
  } catch (err) {
    console.error("[gamification action] updateLearningMemory error:", err);
    return { success: false };
  }
}

/**
 * Advance a skill's progress status.
 */
export async function advanceSkill(
  studentId: string,
  skillId: string,
  newStatus: string,
): Promise<{ success?: boolean; error?: string; unlocked?: string[] } | null> {
  try {
    return await runGamificationAction("advanceSkill", {
      studentId,
      skillId,
      newStatus,
    });
  } catch (err) {
    console.error("[gamification action] advanceSkill error:", err);
    return null;
  }
}

/**
 * Generate a skill tree from unit content using AI.
 * Optionally accepts sectionID to provide course progression context.
 */
export async function generateSkillTreeFromUnit(
  unitID: string,
  sectionID?: string,
): Promise<GenerateSkillTreeResult | null> {
  try {
    return await runGamificationAction<GenerateSkillTreeResult | null>(
      "generateSkillTree",
      { unitID, sectionID: sectionID ?? undefined },
    );
  } catch (err) {
    console.error("[gamification action] generateSkillTree error:", err);
    return null;
  }
}

/**
 * Discover a specific easter egg (for UI interaction triggers).
 */
export async function discoverEasterEgg(
  studentId: string,
  eggId: string,
): Promise<{
  alreadyDiscovered: boolean;
  message?: string;
  xpReward?: number;
} | null> {
  try {
    return await runGamificationAction("discoverEasterEgg", { studentId, eggId });
  } catch (err) {
    console.error("[gamification action] discoverEasterEgg error:", err);
    return null;
  }
}

// ============================================================================
// Campaign Narrative Generation
// ============================================================================

export interface GenerateCampaignResult {
  setting: string;
}

/**
 * Generate a campaign narrative (setting + rhetorical stakes) using AI.
 * Replaces the client-side `generateCampaignNarrative` from gamificationActions.ts.
 *
 * When sectionId is provided, fetches the course outline to create
 * thematically relevant narratives grounded in actual course content.
 */
export async function generateCampaignNarrative(
  title: string,
  sectionId?: string,
): Promise<GenerateCampaignResult | null> {
  try {
    // Fetch section course outline for contextual narrative generation
    let courseContext = "";
    if (sectionId) {
      try {
        const client = getServerClient() as any;
        const { data: section } = await client.models.Section.get(
          { id: sectionId },
          { selectionSet: ["id", "name", "courseOutline"] },
        );
        if (section?.courseOutline) {
          const outline = Array.isArray(section.courseOutline)
            ? section.courseOutline
            : typeof section.courseOutline === "string"
              ? JSON.parse(section.courseOutline)
              : [];
          if (outline.length > 0) {
            const chapters = outline
              .map(
                (e: any) =>
                  `${e.number != null ? `${e.number}. ` : ""}${e.name}`,
              )
              .join(", ");
            courseContext = `\n\nThe course covers these topics: ${chapters}. Use these as thematic inspiration for the narrative world.`;
          }
        }
      } catch {
        // Non-fatal — generate without context
      }
    }

    const systemPrompt = `Create vivid campaign narratives as a creative writing assistant for an educational gamification platform.
Given a campaign title, generate a vivid description of the fictional world or scenario (2-3 sentences). This frames the learning journey as an adventure.
${courseContext}
Respond ONLY with valid JSON: {"setting": "..."}
Do not include any other text or markdown formatting.`;

    const text = await chatCompletion({
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `Generate a campaign narrative for: "${title}"`,
        },
      ],
      model: "gpt-4o-mini",
    });

    if (!text) return null;
    const parsed = JSON.parse(text);
    if (parsed?.setting) {
      return { setting: parsed.setting };
    }
    return null;
  } catch (err) {
    console.error(
      "[gamification action] generateCampaignNarrative error:",
      err,
    );
    return null;
  }
}

// ============================================================================
// Rebuild Leaderboard
// ============================================================================

/**
 * Triggers a leaderboard rebuild for a cohort (section).
 * Fire-and-forget — rebuilds StudentProfile leaderboard fields.
 */
export async function rebuildLeaderboard(sectionID: string): Promise<void> {
  if (!sectionID) return;
  try {
    await runGamificationAction("rebuildLeaderboard", { sectionID });
  } catch (err) {
    console.warn("[gamification action] rebuildLeaderboard error:", err);
  }
}

// ============================================================================
// Challenge Recap Generation
// ============================================================================

export interface SquadPerformance {
  squadId: string;
  squadName: string;
  xpContributed: number;
  memberCount: number;
}

export interface ChallengeRecapResult {
  squadId: string;
  squadName: string;
  recap: string;
  rivalSquadId: string;
  rivalSquadName: string;
  performance: string;
}

/**
 * Generate per-squad recaps for a completed challenge.
 *
 * Each recap is an amusing AI-generated narrative summary that pits squads
 * against each other (never individuals). The "rival" for each squad is the
 * closest-XP squad at challenge end.
 *
 * Returns an array of recap objects ready to be stored on Squad.recaps.
 */
export async function generateChallengeRecaps(params: {
  challengeId: string;
  challengeTitle: string;
  setting?: string;
  outcome?: string;
  squads: SquadPerformance[];
  sectionId?: string;
}): Promise<ChallengeRecapResult[]> {
  const { challengeId, challengeTitle, setting, outcome, squads, sectionId } =
    params;

  if (squads.length === 0) return [];

  // Fetch course context for richer narratives
  let courseThemes = "";
  if (sectionId) {
    try {
      const client = getServerClient() as any;
      const { data: section } = await client.models.Section.get(
        { id: sectionId },
        { selectionSet: ["id", "name", "courseOutline"] },
      );
      if (section?.courseOutline) {
        const outline = Array.isArray(section.courseOutline)
          ? section.courseOutline
          : typeof section.courseOutline === "string"
            ? JSON.parse(section.courseOutline)
            : [];
        if (outline.length > 0) {
          const topics = outline.map((e: any) => e.name).join(", ");
          courseThemes = `\nThe class is studying: ${topics}. Weave subtle references to these topics into the recaps when natural.`;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Sort squads by XP for ranking
  const sorted = [...squads].sort((a, b) => b.xpContributed - a.xpContributed);

  const systemPrompt = `Write as a witty narrator for an educational gamification platform.
You write short, entertaining recap summaries after group challenges (boss battles).

RULES:
- Write from a third-person narrator perspective
- Pit SQUADS against each other, never name individual students
- Keep each recap to 2-3 sentences
- Be playful and dramatic — like a sports commentator
- Reference the setting/world if provided
- The "rival" squad should be called out by name
- Winners get triumphant recaps; losers get comedic consolation
- Never be mean-spirited — always encouraging underneath the banter
${courseThemes}
Respond ONLY with valid JSON array: [{"squadId": "...", "recap": "...", "performance": "top|middle|bottom"}]`;

  const squadSummary = sorted
    .map(
      (s, i) =>
        `#${i + 1} ${s.squadName} (${s.xpContributed} XP, ${s.memberCount} members)`,
    )
    .join("\n");

  const userPrompt = `Challenge: "${challengeTitle}"
${setting ? `Setting: ${setting}` : ""}
${outcome ? `Outcome: ${outcome}` : ""}

Final standings:
${squadSummary}

Generate a personalized recap for EACH squad. Each squad's "rival" is the squad closest to them in XP (above or below).`;

  try {
    const text = await chatCompletion({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      model: "gpt-4o-mini",
    });

    if (!text) return [];
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];

    // Enrich with rival info
    return parsed.map((item: any) => {
      const squad = sorted.find((s) => s.squadId === item.squadId);
      const idx = sorted.findIndex((s) => s.squadId === item.squadId);
      // Rival = closest squad (prefer above, then below)
      const rival = idx > 0 ? sorted[idx - 1] : sorted[idx + 1];
      return {
        squadId: item.squadId,
        squadName: squad?.squadName || item.squadId,
        recap: item.recap || "",
        rivalSquadId: rival?.squadId || "",
        rivalSquadName: rival?.squadName || "",
        performance: item.performance || "middle",
      };
    });
  } catch (err) {
    console.error("[gamification action] generateChallengeRecaps error:", err);
    return [];
  }
}
