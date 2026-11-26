/** Assignment records for the admin assignments page. */

export const ASSIGNMENT_SELECTION_SET = [
  "id",
  "unitID",
  "sectionID",
  "studentID",
  "dueDate",
  "unlockDate",
  "availableFrom",
  "availableUntil",
  "allowLateCompletion",
  "status",
  "owner",
  "createdAt",
  "updatedAt",
] as const;

export interface AssignmentRecord {
  id: string;
  unitID: string;
  sectionID: string;
  studentID?: string | null;
  dueDate?: string | null;
  unlockDate?: string | null;
  availableFrom?: string | null;
  availableUntil?: string | null;
  allowLateCompletion?: boolean | null;
  status?: "DRAFT" | "PUBLISHED" | "ARCHIVED" | null;
  owner?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type AssignmentState =
  | "draft"
  | "archived"
  | "scheduled"
  | "open"
  | "pastDue"
  | "noDueDate";

export const ASSIGNMENT_STATE_LABELS: Record<AssignmentState, string> = {
  draft: "Draft",
  archived: "Archived",
  scheduled: "Scheduled",
  open: "Open",
  pastDue: "Past due",
  noDueDate: "No due date",
};

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Where an assignment stands at `now` (ms since epoch). */
export function assignmentState(a: AssignmentRecord, now: number): AssignmentState {
  if (a.status === "DRAFT") return "draft";
  if (a.status === "ARCHIVED") return "archived";
  const opens = time(a.availableFrom) ?? time(a.unlockDate);
  if (opens != null && opens > now) return "scheduled";
  const due = time(a.dueDate);
  if (due == null) return "noDueDate";
  return due < now ? "pastDue" : "open";
}
