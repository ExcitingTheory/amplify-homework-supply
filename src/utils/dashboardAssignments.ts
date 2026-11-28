interface DashboardAssignment {
  sectionID?: string | null;
  studentID?: string | null;
}

/**
 * The assignments a dashboard lists for a user: those of sections they are
 * enrolled in or own, minus ones made for a different student. Learners can
 * read every assignment, so the dashboard has to narrow them itself.
 */
export function assignmentsForUser<T extends DashboardAssignment>(
  assignments: T[],
  userId: string | undefined,
  sectionIds: Iterable<string>,
): T[] {
  const sections = new Set(sectionIds);
  return assignments.filter(
    (assignment) =>
      (!assignment.studentID || assignment.studentID === userId) &&
      (!assignment.sectionID || sections.has(assignment.sectionID)),
  );
}
