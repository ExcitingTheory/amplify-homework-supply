/**
 * Checks on the class rollups the backend keeps on each Section
 * (Section.studentProgress; see amplify/functions/gradeRollupStream).
 */

interface FinishedGrade {
  owner?: string | null;
  unitID?: string | null;
}

type StudentProgress = Record<
  string,
  { perUnitStats?: Record<string, unknown> | null } | null | undefined
>;

/** Whether a finished grade's student and unit are missing from the rollup. */
export function rollupMissesGrades(
  studentProgress: StudentProgress | null | undefined,
  finishedGrades: readonly FinishedGrade[] | null | undefined,
): boolean {
  return (finishedGrades ?? []).some((grade) => {
    if (!grade?.owner || !grade.unitID) return false;
    const student = studentProgress?.[grade.owner.split("::")[0]];
    return !student?.perUnitStats?.[grade.unitID];
  });
}

interface AssignmentRollup {
  id: string;
  unitID: string;
  sectionID?: string | null;
  studentID?: string | null;
  learner?: string | null;
  dueDate?: string | null;
  gradeSummary?: unknown;
}

/** Keep the section assignment's metadata and the independently maintained rollup. */
export function mergeSectionAssignmentRollups<T extends AssignmentRollup>(
  assignments: readonly T[],
  section: { id: string; learner?: string | null },
): T[] {
  const grouped = new Map<string, T[]>();
  for (const assignment of assignments) {
    if (assignment.sectionID !== section.id || !assignment.unitID) continue;
    const rows = grouped.get(assignment.unitID) ?? [];
    rows.push(assignment);
    grouped.set(assignment.unitID, rows);
  }
  const groupName = section.learner || `section-${section.id}-learners`;
  const isSectionAssignment = (a: T) =>
    !a.studentID && (!a.learner || a.learner === groupName);
  return [...grouped.values()].map((rows) => {
    const sorted = [...rows].sort(
      (a, b) =>
        Number(isSectionAssignment(b)) - Number(isSectionAssignment(a)) ||
        Number(!!b.dueDate) - Number(!!a.dueDate) ||
        a.id.localeCompare(b.id),
    );
    const rollup = [...rows]
      .sort((a, b) => a.id.localeCompare(b.id))
      .find((a) => a.gradeSummary != null);
    return rollup ? { ...sorted[0], gradeSummary: rollup.gradeSummary } : sorted[0];
  });
}
