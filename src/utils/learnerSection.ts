/**
 * Which of a learner's sections a unit belongs to.
 *
 * Assignments are per section (created by the instructor), not per student:
 * each one links a unit to a section and names the section's learner group
 * (`learner`, section-{sectionID}-learners). Learners can read every
 * Assignment, so "the first assignment for this unit" can be another
 * section's. The learner's own section is the one whose learner group is in
 * their Cognito groups.
 */

import { fetchAuthSession } from "aws-amplify/auth";

export interface AssignmentSectionFields {
  sectionID?: string | null;
  learner?: string | null;
}

export function sectionLearnerGroup(sectionID: string): string {
  return `section-${sectionID}-learners`;
}

/** The assignment for one of the learner's sections, if any. */
export function pickLearnerAssignment<T extends AssignmentSectionFields>(
  assignments: ReadonlyArray<T | null | undefined> | null | undefined,
  groups: ReadonlyArray<string> | null | undefined,
): T | undefined {
  const mine = new Set(groups ?? []);
  return (assignments ?? []).find(
    (a): a is T =>
      !!a?.sectionID &&
      ((!!a.learner && mine.has(a.learner)) ||
        mine.has(sectionLearnerGroup(a.sectionID))),
  );
}

/** Cognito groups of the signed-in user (empty when signed out). */
export async function getSignedInGroups(): Promise<string[]> {
  try {
    const session = await fetchAuthSession();
    const groups = session.tokens?.idToken?.payload?.["cognito:groups"];
    return Array.isArray(groups) ? groups.map(String) : [];
  } catch {
    return [];
  }
}

const MAX_PAGES = 5;

/**
 * The section the signed-in learner takes this unit in, from the unit's
 * assignments. Undefined when the unit isn't assigned to any of their
 * sections (an instructor previewing, or self-study).
 */
export async function findLearnerSectionForUnit(
  client: any,
  unitId: string,
  groups?: ReadonlyArray<string>,
): Promise<string | undefined> {
  if (!unitId) return undefined;
  const myGroups = groups ?? (await getSignedInGroups());
  if (myGroups.length === 0) return undefined;

  // A filtered list scans `limit` items per page, so follow nextToken.
  let nextToken: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, nextToken: next } = await client.models.Assignment.list({
      filter: { unitID: { eq: unitId } },
      selectionSet: ["id", "sectionID", "learner"],
      limit: 1000,
      ...(nextToken ? { nextToken } : {}),
    });
    const match = pickLearnerAssignment(data, myGroups);
    if (match?.sectionID) return match.sectionID;
    if (!next) break;
    nextToken = next;
  }
  return undefined;
}
