/**
 * Practice drill (PracticeSession) records for list views: the section's
 * Practice drills tab and the admin drills page.
 */

export const DRILL_SELECTION_SET = [
  "id",
  "owner",
  "unitID",
  "sectionID",
  "drillType",
  "accuracy",
  "blockCount",
  "blocksCompleted",
  "complete",
  "collaborative",
  "roomCode",
  "weakAreas",
  "createdAt",
  "updatedAt",
] as const;

export interface DrillRecord {
  id: string;
  owner?: string | null;
  unitID: string;
  sectionID?: string | null;
  drillType?: string | null;
  /** Overall accuracy, 0-100. */
  accuracy?: number | null;
  blockCount?: number | null;
  blocksCompleted?: number | null;
  complete?: boolean | null;
  collaborative?: boolean | null;
  roomCode?: string | null;
  weakAreas?: (string | null)[] | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

/**
 * Whether a record's owner is this user. Amplify stores owners as
 * `sub::username`; some records hold just the sub or the username.
 */
export function ownerMatches(
  owner: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  if (!owner || !userId) return false;
  return owner === userId || owner.split("::").includes(userId);
}

/** The student part of an owner value (the username, else the sub). */
export function ownerUserId(owner: string | null | undefined): string {
  if (!owner) return "";
  const parts = owner.split("::");
  return parts[parts.length - 1] || parts[0] || "";
}

export function formatAccuracy(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "–";
  return `${Math.round(value)}%`;
}

export interface DrillSummary {
  total: number;
  completed: number;
  inProgress: number;
  /** Mean accuracy of completed drills, or null when none are complete. */
  averageAccuracy: number | null;
  /** Distinct students. */
  students: number;
}

export function summarizeDrills(drills: ReadonlyArray<DrillRecord>): DrillSummary {
  const completed = drills.filter((d) => d.complete);
  const scored = completed
    .map((d) => d.accuracy)
    .filter((a): a is number => typeof a === "number" && !Number.isNaN(a));
  return {
    total: drills.length,
    completed: completed.length,
    inProgress: drills.length - completed.length,
    averageAccuracy:
      scored.length > 0 ? scored.reduce((sum, a) => sum + a, 0) / scored.length : null,
    students: new Set(drills.map((d) => ownerUserId(d.owner)).filter(Boolean)).size,
  };
}

/** Newest activity first. */
export function sortByRecentActivity<T extends { updatedAt?: string | null; createdAt?: string | null }>(
  items: ReadonlyArray<T>,
): T[] {
  const when = (i: T) => i.updatedAt || i.createdAt || "";
  return [...items].sort((a, b) => when(b).localeCompare(when(a)));
}
