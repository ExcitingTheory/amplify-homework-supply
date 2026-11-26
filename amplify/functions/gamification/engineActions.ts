/**
 * gamificationAction: runs the app's gamification flows (award XP, record a
 * completed grade, learning memory, skills, easter eggs, leaderboard rebuild,
 * avatar sync) with backend credentials.
 *
 * Students can only read their XP logs, profiles, section progress and AI
 * memory, so these flows can't run with the student's own credentials the way
 * the server actions used to. The server actions now forward here; this file
 * checks the caller, then runs the same engine code (app/actions/
 * gamification-engine.ts) with an IAM Amplify Data client.
 *
 * Who may run what:
 * - Student flows act on args.studentId: the student themselves, Admins and
 *   Moderators, or an instructor of a section the student is in. Avatar sync
 *   is the caller's own only.
 * - generateSkillTree: Admins, Moderators, an instructor of args.sectionID, or
 *   the unit's owner.
 * - rebuildLeaderboard: Admins, Moderators, or a member of that section.
 */

import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { getAmplifyDataClientConfig } from "@aws-amplify/backend/function/runtime";
import type { Schema } from "../../data/resource";
import {
  GAMIFICATION_FLOWS,
  type FlowCaller,
  type GamificationFlowName,
} from "../../../app/actions/gamification-flows";
import { gamificationCaller } from "./callerAccess";
import { studentOwner } from "../../../src/utils/studentOwner";

const STUDENT_FLOWS = new Set<GamificationFlowName>([
  "awardXP",
  "recordGradeCompletion",
  "updateLearningMemory",
  "advanceSkill",
  "discoverEasterEgg",
  "syncAvatar",
]);

/** Flows that act on the caller only, whatever studentId says. */
const OWN_ONLY_FLOWS = new Set<GamificationFlowName>(["syncAvatar"]);

let engineClient: Promise<any> | null = null;

/** Amplify Data client with IAM credentials and the model schema. */
export function getEngineClient(): Promise<any> {
  if (!engineClient) {
    engineClient = (async () => {
      const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(
        process.env as any,
      );
      Amplify.configure(resourceConfig, libraryOptions);
      return generateClient<Schema>({ authMode: "iam" });
    })().catch((err) => {
      engineClient = null;
      throw err;
    });
  }
  return engineClient;
}

export function parseActionArgs(raw: unknown): Record<string, any> {
  if (raw === undefined || raw === null || raw === "") return {};
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error("args must be JSON");
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("args must be a JSON object");
  }
  return value as Record<string, any>;
}

function ownerIncludes(owner: unknown, ids: string[]): boolean {
  if (typeof owner !== "string" || !owner) return false;
  return ids.includes(owner) || owner.split("::").some((part) => ids.includes(part));
}

function instructorSections(groups: string[]): string[] {
  return groups
    .map((g) => /^section-(.+)-instructors$/.exec(g)?.[1])
    .filter((id): id is string => !!id);
}

/**
 * Whether the student is in one of the instructor's sections: a section
 * progress row, or failing that a grade, in a section the caller instructs.
 */
export async function isStudentInInstructorSections(
  client: any,
  groups: string[],
  studentId: string,
): Promise<boolean> {
  const sections = instructorSections(groups);
  if (sections.length === 0) return false;
  try {
    const { data: rows } = await client.models.SectionProgress.listSectionProgressByStudentId(
      { studentId },
      { limit: 200 },
    );
    if ((rows || []).some((r: any) => r && sections.includes(r.sectionId))) return true;
    // Grade owners are stored as "sub::username"; older rows may hold the
    // bare id.
    for (const sectionID of sections) {
      for (const owner of [studentOwner(studentId), studentId]) {
        const { data: grades } = await client.models.Grade.listGradeByOwnerAndSectionID(
          { owner, sectionID: { eq: sectionID } },
          { limit: 1 },
        );
        if ((grades || []).some(Boolean)) return true;
      }
    }
  } catch (err) {
    console.error("[gamificationAction] section membership check failed:", err);
  }
  return false;
}

/**
 * Checks the caller and returns the arguments the flow should run with
 * (studentId filled in for the caller's own flows).
 */
export async function authorizeFlow(
  client: any,
  identity: any,
  action: GamificationFlowName,
  args: Record<string, any>,
): Promise<{ caller: FlowCaller; args: Record<string, any> }> {
  const who = gamificationCaller(identity);
  if (!who) throw new Error("Unauthorized: gamificationAction needs a signed-in user");
  if (who.kind === "backend") return { caller: { privileged: true }, args };

  const isGlobal = who.groups.includes("Admins") || who.groups.includes("Moderators");
  const ownId = who.ids[0];

  if (STUDENT_FLOWS.has(action)) {
    if (OWN_ONLY_FLOWS.has(action)) {
      return { caller: { privileged: false }, args: { ...args, studentId: ownId } };
    }
    const studentId =
      typeof args.studentId === "string" && args.studentId ? args.studentId : ownId;
    if (who.ids.includes(studentId)) {
      return { caller: { privileged: false }, args: { ...args, studentId } };
    }
    if (isGlobal) return { caller: { privileged: true }, args: { ...args, studentId } };
    if (
      who.groups.includes("Instructors") &&
      (await isStudentInInstructorSections(client, who.groups, studentId))
    ) {
      return { caller: { privileged: true }, args: { ...args, studentId } };
    }
    throw new Error(`Unauthorized: ${action} can only be run for yourself or your students`);
  }

  if (action === "generateSkillTree") {
    if (isGlobal) return { caller: { privileged: true }, args };
    if (typeof args.sectionID === "string" && who.groups.includes(`section-${args.sectionID}-instructors`)) {
      return { caller: { privileged: true }, args };
    }
    if (typeof args.unitID === "string" && args.unitID) {
      const { data: unit } = await client.models.Unit.get({ id: args.unitID });
      if (unit && ownerIncludes(unit.owner, who.ids)) return { caller: { privileged: true }, args };
    }
    throw new Error("Unauthorized: only the unit's owner or the section's instructors can generate its skill tree");
  }

  if (action === "rebuildLeaderboard") {
    const sectionID = args.sectionID;
    if (typeof sectionID !== "string" || !sectionID) throw new Error("sectionID is required");
    if (
      isGlobal ||
      who.groups.includes(`section-${sectionID}-learners`) ||
      who.groups.includes(`section-${sectionID}-instructors`)
    ) {
      return { caller: { privileged: isGlobal }, args };
    }
    throw new Error("Unauthorized: not a member of this section");
  }

  throw new Error(`Unauthorized: ${action} is not available`);
}

export async function runGamificationAction(identity: any, input: { action?: unknown; args?: unknown }) {
  const action = input.action;
  if (typeof action !== "string" || !Object.prototype.hasOwnProperty.call(GAMIFICATION_FLOWS, action)) {
    throw new Error(`Unknown gamification action: ${String(action)}`);
  }
  const name = action as GamificationFlowName;
  const client = await getEngineClient();
  const { caller, args } = await authorizeFlow(client, identity, name, parseActionArgs(input.args));
  const flow = GAMIFICATION_FLOWS[name] as (client: any, caller: FlowCaller, args: any) => Promise<unknown>;
  return flow(client, caller, args);
}
