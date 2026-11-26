import { getServerClient } from "@/utils/amplifyServerClient";
import {
  EMPTY_LOOKUPS,
  listAllRecords,
  loadAdminLookups,
  toPlain,
} from "../_components/adminData";
import { requireAdmin } from "../_components/requireAdmin";
import AssignmentListClient from "./AssignmentListClient";
import { ASSIGNMENT_SELECTION_SET, type AssignmentRecord } from "./assignmentRecords";

/**
 * Admin: every assignment (unit assigned to a section, or to one student).
 * Pre-fetched server-side; the client filters, searches and refreshes.
 */
export default async function AdminAssignmentsPage() {
  await requireAdmin("/admin/assignments");

  let assignments: AssignmentRecord[] = [];
  let lookups = EMPTY_LOOKUPS;
  try {
    const client = getServerClient() as any;
    [assignments, lookups] = await Promise.all([
      listAllRecords<AssignmentRecord>(client, "Assignment", ASSIGNMENT_SELECTION_SET),
      loadAdminLookups(client),
    ]);
  } catch (err) {
    console.error("[AdminAssignments RSC] Pre-fetch error:", err);
  }

  return (
    <AssignmentListClient
      initialAssignments={toPlain(assignments)}
      initialLookups={toPlain(lookups)}
      initialAsOf={Date.now()}
    />
  );
}
