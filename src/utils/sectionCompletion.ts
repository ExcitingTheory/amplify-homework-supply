interface SectionAssignment {
  unitID?: string | null;
  sectionID?: string | null;
  studentID?: string | null;
  learner?: string | null;
  status?: string | null;
  lateStatus?: string | null;
  _deleted?: boolean | null;
}

interface SectionGrade {
  unitID?: string | null;
  sectionID?: string | null;
  owner?: string | null;
  complete?: boolean | null;
  practiceSessionID?: string | null;
  _deleted?: boolean | null;
}

export interface SectionCompletionData {
  sectionID: string;
  learnerGroup?: string | null;
  studentIds: readonly string[];
  assignments: readonly SectionAssignment[];
  grades: readonly SectionGrade[];
  ready: boolean;
}

export function sectionCompletionForUnit(
  unitID: string,
  data: SectionCompletionData,
): number | undefined {
  if (!data.ready || !data.sectionID || data.studentIds.length === 0) return undefined;
  const isStudent = (value: string) =>
    value.split("::").some((part) => data.studentIds.includes(part));
  const groups = new Set([data.learnerGroup, `section-${data.sectionID}-learners`]);
  const units = new Set(
    data.assignments
      .filter((a) =>
        a.sectionID === data.sectionID &&
        a.unitID &&
        !a._deleted &&
        a.status !== "DRAFT" &&
        a.status !== "ARCHIVED" &&
        a.lateStatus !== "DROPPED" &&
        (!a.studentID || isStudent(a.studentID)) &&
        (!a.learner || groups.has(a.learner) || isStudent(a.learner)),
      )
      .map((a) => a.unitID),
  );
  if (!units.has(unitID)) return undefined;
  units.delete(unitID);
  if (units.size === 0) return 100;
  const completed = new Set(
    data.grades
      .filter((g) =>
        g.sectionID === data.sectionID &&
        g.unitID &&
        g.complete === true &&
        !g.practiceSessionID &&
        !g._deleted &&
        g.owner &&
        isStudent(g.owner) &&
        units.has(g.unitID),
      )
      .map((g) => g.unitID),
  );
  return completed.size / units.size * 100;
}
