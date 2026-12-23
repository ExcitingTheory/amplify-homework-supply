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
