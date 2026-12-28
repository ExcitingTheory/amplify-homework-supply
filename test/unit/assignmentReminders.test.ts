// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  formatDueDate,
  reminderFor,
  sendAssignmentReminders,
} from "../../amplify/functions/notificationCron/assignmentReminders";

const NOW = new Date("2026-12-22T20:00:00Z");
const inHours = (hours: number) =>
  new Date(NOW.getTime() + hours * 3600000).toISOString();

const homework = (fields: Record<string, unknown> = {}) => ({
  id: "a1",
  unitID: "u1",
  sectionID: "s1",
  dueDate: inHours(12),
  ...fields,
});

function run({
  assignments = [homework()] as any[],
  grades = [] as any[],
  inbox = {} as Record<string, any[]>,
  section = { id: "s1", learner: "section-s1-learners", timezone: "America/Los_Angeles" } as any,
  unit = { id: "u1", name: "Japanese Greetings" } as any,
  listStudents = async (_id: string) => [
    { sub: "emma", username: "emma-name" },
    { sub: "liam", username: "liam-name" },
  ],
}) {
  const created: any[] = [];
  const client = {
    graphql: vi.fn(async ({ query, variables }: any) => {
      if (query.includes("getSection(")) return { data: { getSection: section } };
      if (query.includes("getUnit(")) return { data: { getUnit: unit } };
      if (query.includes("listNotificationByRecipientId")) {
        const pages = inbox[variables.recipientId] ?? [[]];
        const page = Number(variables.nextToken ?? 0);
        return {
          data: {
            listNotificationByRecipientId: {
              items: pages[page],
              nextToken: page + 1 < pages.length ? String(page + 1) : null,
            },
          },
        };
      }
      created.push(variables.input);
      return { data: {} };
    }),
  };
  const paginate = async (_client: any, query: string) =>
    (query.includes("listAssignments") ? assignments : grades) as any[];
  return sendAssignmentReminders({
    client,
    now: NOW,
    paginate,
    listStudents,
  }).then((stats) => ({ created, stats }));
}

const recipients = (created: any[]) => created.map((n) => n.recipientId).sort();

describe("due date reminders", () => {
  it("reminds every student in the class, not the class group", async () => {
    const { created, stats } = await run({});
    expect(recipients(created)).toEqual(["emma", "liam"]);
    expect(created[0]).toMatchObject({
      type: "ASSIGNMENT_DUE_SOON",
      title: "Assignment Due Soon: Japanese Greetings",
      linkPath: "/workbook/u1?sectionId=s1",
    });
    expect(stats).toEqual({ assignmentDueSoon: 2, assignmentDueNow: 0 });
  });

  it("skips students who finished, but not for a drill or unfinished work", async () => {
    const { created } = await run({
      grades: [
        { owner: "emma::emma", unitID: "u1", complete: true },
        { owner: "liam", unitID: "u1", complete: true, practiceSessionID: "p" },
        { owner: "liam", unitID: "u1", complete: false },
      ],
    });
    expect(recipients(created)).toEqual(["liam"]);
  });

  it("reminds only the student an assignment was made for", async () => {
    const { created } = await run({
      assignments: [homework({ studentID: "liam" })],
    });
    expect(recipients(created)).toEqual(["liam"]);
  });

  it("recognizes section groups and legacy individual learner identifiers", async () => {
    expect(recipients((await run({
      assignments: [homework({ learner: "section-s1-learners" })],
    })).created)).toEqual(["emma", "liam"]);
    for (const learner of ["liam", "liam-name", "liam::liam-name"]) {
      expect(recipients((await run({
        assignments: [homework({ learner })],
      })).created)).toEqual(["liam"]);
    }
    expect((await run({
      assignments: [homework({ learner: "unknown" })],
    })).created).toEqual([]);
  });

  it("does not repeat a reminder, even in a long inbox", async () => {
    const sent = {
      type: "ASSIGNMENT_DUE_SOON",
      referenceId: "a1",
      createdAt: inHours(-1),
    };
    const { created } = await run({ inbox: { emma: [[], [sent]] } });
    expect(recipients(created)).toEqual(["liam"]);
  });

  it("reminds again when the due date was moved", async () => {
    const sent = {
      type: "ASSIGNMENT_DUE_SOON",
      referenceId: "a1",
      createdAt: inHours(-72),
    };
    const { created } = await run({ inbox: { emma: [[sent]] } });
    expect(recipients(created)).toEqual(["emma", "liam"]);
  });

  it("sends nothing for an archived or deleted class or lesson", async () => {
    for (const gone of [
      { section: { id: "s1", status: "ARCHIVED" } },
      { section: { id: "s1", deletedAt: inHours(-1) } },
      { section: null },
      { unit: { id: "u1", name: "x", deletedAt: inHours(-1) } },
    ]) {
      expect((await run(gone)).created).toEqual([]);
    }
  });

  it("still reminds other classes when one fails to load", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { created } = await run({
      assignments: [homework({ id: "bad", sectionID: "s0" }), homework()],
      listStudents: async (id) => {
        if (id === "s0") throw new Error("Cognito is down");
        return [{ sub: "emma", username: "emma-name" }];
      },
    });
    expect(recipients(created)).toEqual(["emma"]);
    log.mockRestore();
  });
});

describe("reminderFor", () => {
  it.each([
    [0.5, "ASSIGNMENT_DUE_NOW"],
    [1, "ASSIGNMENT_DUE_NOW"],
    [24, "ASSIGNMENT_DUE_SOON"],
    [25, null],
    [-1, null],
  ])("due in %s hours", (hours, expected) => {
    expect(reminderFor(homework({ dueDate: inHours(hours) }), NOW)).toBe(expected);
  });

  it("leaves out drafts, work that is not open yet and undated work", () => {
    expect(reminderFor(homework({ status: "DRAFT" }), NOW)).toBeNull();
    expect(reminderFor(homework({ availableFrom: inHours(2) }), NOW)).toBeNull();
    expect(reminderFor(homework({ dueDate: null }), NOW)).toBeNull();
    expect(reminderFor(homework({ status: "PUBLISHED" }), NOW)).not.toBeNull();
  });
});

it("gives the due time on the class's clock", () => {
  const due = "2026-12-30T07:59:00Z";
  expect(formatDueDate(due, "America/Los_Angeles")).toMatch(
    /^Tuesday, Dec 29.*11:59\sPM PST$/,
  );
  expect(formatDueDate(due, "Nowhere/Land")).toContain("UTC");
});
