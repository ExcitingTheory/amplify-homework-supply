/**
 * Due date reminders: one notification per student, 24 hours and 1 hour before
 * an assignment's due date.
 */
import { createNotificationIfNotExists } from "../shared/notificationUtils";
import { isNotOpenYet } from "../../../src/utils/assignmentTiming";

const HOUR_MS = 60 * 60 * 1000;
const STUDENTS_AT_ONCE = 10;

export const LIST_ASSIGNMENTS = `query ListAssignments($limit: Int, $nextToken: String) {
  listAssignments(limit: $limit, nextToken: $nextToken) {
    items {
      id unitID sectionID studentID learner dueDate availableFrom unlockDate status _deleted
    }
    nextToken
  }
}`;

export const GET_SECTION = `query GetSection($id: ID!) {
  getSection(id: $id) { id learner timezone status deletedAt _deleted }
}`;

export const GET_UNIT = `query GetUnit($id: ID!) {
  getUnit(id: $id) { id name deletedAt _deleted }
}`;

export const LIST_SECTION_GRADES = `query ListGradesBySection($sectionID: ID!, $limit: Int, $nextToken: String) {
  listGradeBySectionID(sectionID: $sectionID, limit: $limit, nextToken: $nextToken) {
    items { id owner unitID complete practiceSessionID _deleted }
    nextToken
  }
}`;

interface Assignment {
  id: string;
  unitID: string;
  sectionID?: string | null;
  studentID?: string | null;
  learner?: string | null;
  dueDate?: string | null;
  availableFrom?: string | null;
  unlockDate?: string | null;
  status?: string | null;
  _deleted?: boolean | null;
}

interface SectionInfo {
  timezone?: string | null;
  learnerGroup: string;
  students: { sub: string; username?: string }[];
  /** "studentSub:unitID" for homework already finished. */
  finished: Set<string>;
}

export interface ReminderDeps {
  client: any;
  now: Date;
  paginate: <T>(client: any, query: string, vars?: object) => Promise<T[]>;
  listStudents: (sectionId: string) => Promise<{ sub: string; username?: string }[]>;
}

/** Grade owners are stored as "sub::username"; older ones are the bare sub. */
const subOf = (owner: string) => owner.split("::")[0];

/** The reminder an assignment is due for now, or null. */
export function reminderFor(
  assignment: Assignment,
  now: Date,
): "ASSIGNMENT_DUE_NOW" | "ASSIGNMENT_DUE_SOON" | null {
  if (!assignment.dueDate || assignment._deleted) return null;
  // The assign screens save no status, so only an explicit one rules it out.
  if (assignment.status === "DRAFT" || assignment.status === "ARCHIVED") {
    return null;
  }
  if (isNotOpenYet(assignment, now)) return null;
  const msLeft = new Date(assignment.dueDate).getTime() - now.getTime();
  if (!(msLeft > 0 && msLeft <= 24 * HOUR_MS)) return null;
  return msLeft <= HOUR_MS ? "ASSIGNMENT_DUE_NOW" : "ASSIGNMENT_DUE_SOON";
}

/** The due date on the class's clock. The Lambda's own clock is UTC. */
export function formatDueDate(dueDate: string, timezone?: string | null) {
  const format = (timeZone: string) =>
    new Date(dueDate).toLocaleString("en-US", {
      timeZone,
      weekday: "long",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  try {
    return format(timezone || "UTC");
  } catch {
    return format("UTC"); // not a time zone we know
  }
}

async function loadSection(
  deps: ReminderDeps,
  sectionID: string,
): Promise<SectionInfo | null> {
  const { data } = await deps.client.graphql({
    query: GET_SECTION,
    variables: { id: sectionID },
  });
  const section = data?.getSection;
  if (
    !section ||
    section._deleted ||
    section.deletedAt ||
    section.status === "ARCHIVED"
  ) {
    return null;
  }
  const [students, grades] = await Promise.all([
    deps.listStudents(sectionID),
    deps.paginate<any>(deps.client, LIST_SECTION_GRADES, { sectionID }),
  ]);
  return {
    timezone: section.timezone,
    learnerGroup: section.learner || `section-${sectionID}-learners`,
    students,
    finished: new Set(
      grades
        // A practice drill on the same unit is not the homework.
        .filter(
          (g) => g.complete && g.owner && !g.practiceSessionID && !g._deleted,
        )
        .map((g) => `${subOf(g.owner)}:${g.unitID}`),
    ),
  };
}

/** Keeps each lookup's result, so a class with several assignments is read once. */
function once<T>(load: (id: string) => Promise<T>) {
  const results = new Map<string, Promise<T>>();
  return (id: string) => {
    if (!results.has(id)) results.set(id, load(id));
    return results.get(id)!;
  };
}

export async function sendAssignmentReminders(deps: ReminderDeps) {
  const { client, now } = deps;
  const stats = { assignmentDueSoon: 0, assignmentDueNow: 0 };
  const getSection = once((id) => loadSection(deps, id));
  const getUnit = once(async (id) => {
    const { data } = await client.graphql({
      query: GET_UNIT,
      variables: { id },
    });
    const unit = data?.getUnit;
    return unit && !unit._deleted && !unit.deletedAt ? unit : null;
  });

  const assignments = await deps.paginate<Assignment>(client, LIST_ASSIGNMENTS);
  for (const assignment of assignments) {
    const type = reminderFor(assignment, now);
    if (!type || !assignment.sectionID) continue;
    const { sectionID, unitID } = assignment;

    // One class failing to load must not cost the others their reminders.
    try {
      const [section, unit] = await Promise.all([
        getSection(sectionID),
        getUnit(unitID),
      ]);
      if (!section || !unit) continue;

      const individualLearner =
        assignment.learner && assignment.learner !== section.learnerGroup
          ? assignment.learner
          : null;
      const matches = (identifier: string, student: { sub: string; username?: string }) =>
        identifier.split("::").some((part) => part === student.sub || part === student.username);
      const recipients = section.students
        .filter(
          (student) =>
            (!assignment.studentID || matches(assignment.studentID, student)) &&
            (!individualLearner || matches(individualLearner, student)) &&
            !section.finished.has(`${student.sub}:${unitID}`),
        )
        .map((student) => student.sub);
      const dueNow = type === "ASSIGNMENT_DUE_NOW";
      const due = formatDueDate(assignment.dueDate!, section.timezone);
      const input = {
        type,
        title: `${dueNow ? "Assignment Due Now" : "Assignment Due Soon"}: ${unit.name}`,
        body: dueNow
          ? `Due within the hour: ${due}.`
          : `Due ${due}. Don't forget to submit!`,
        linkPath: `/workbook/${unitID}?sectionId=${sectionID}`,
        linkLabel: "Open Assignment",
        referenceId: assignment.id,
        referenceType: "Assignment",
        senderName: "System",
      };
      // A reminder sent before this window was for an earlier due date that
      // has since been moved, so it does not count as already sent.
      const since = new Date(
        new Date(assignment.dueDate!).getTime() - (dueNow ? 1 : 24) * HOUR_MS,
      );

      for (let i = 0; i < recipients.length; i += STUDENTS_AT_ONCE) {
        const created = await Promise.all(
          recipients
            .slice(i, i + STUDENTS_AT_ONCE)
            .map((recipientId) =>
              createNotificationIfNotExists(
                client,
                { ...input, recipientId },
                { since },
              ),
            ),
        );
        stats[dueNow ? "assignmentDueNow" : "assignmentDueSoon"] +=
          created.filter(Boolean).length;
      }
    } catch (err) {
      console.error(
        `[notificationCron] Reminders failed for assignment ${assignment.id}:`,
        err,
      );
    }
  }
  return stats;
}
