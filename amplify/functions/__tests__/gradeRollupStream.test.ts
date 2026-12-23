import { beforeEach, describe, expect, it, vi } from "vitest";

const { graphql } = vi.hoisted(() => ({ graphql: vi.fn() }));
vi.mock("aws-amplify", () => ({ Amplify: { configure: vi.fn() } }));
vi.mock("aws-amplify/data", () => ({ generateClient: () => ({ graphql }) }));
vi.mock("@aws-sdk/credential-providers", () => ({
  fromNodeProviderChain: () => async () => ({}),
}));

import { handler } from "../gradeRollupStream/handler";
import {
  gradeRecordsFromRows,
  groupByStudent,
  mergeActivityFeed,
  mergeStudentBests,
  mergeStudentProgress,
  newlyCompletedGrade,
  pickRollupAssignment,
} from "../shared/gradeRollup";

/** A Grade row as the stream delivers it: owner stored as "sub::username". */
const image = (over: Record<string, any> = {}): any => ({
  id: { S: "g1" },
  owner: { S: "emma::emma" },
  unitID: { S: "u1" },
  sectionID: { S: "s1" },
  complete: { BOOL: true },
  accuracy: { N: "80" },
  engagedTimeMs: { N: "1000" },
  ...over,
});
const started = image({ complete: { BOOL: false }, accuracy: { NULL: true } });
const change = (eventName: string, NewImage: any, OldImage?: any): any => ({
  eventName,
  dynamodb: { NewImage, OldImage },
});

describe("newlyCompletedGrade", () => {
  it("counts a grade when an update completes it", () => {
    expect(newlyCompletedGrade(change("MODIFY", image(), started))).toEqual({
      id: "g1",
      owner: "emma",
      unitID: "u1",
      sectionID: "s1",
      accuracy: 80,
      engagedTimeMs: 1000,
    });
  });

  it("counts a grade created complete", () => {
    expect(newlyCompletedGrade(change("INSERT", image()))?.id).toBe("g1");
  });

  it("counts a grade scored after it was completed", () => {
    const unscored = image({ accuracy: { NULL: true } });
    expect(newlyCompletedGrade(change("MODIFY", image(), unscored))?.id).toBe("g1");
  });

  it("ignores started, removed and later-edited grades", () => {
    expect(newlyCompletedGrade(change("INSERT", started))).toBeNull();
    expect(newlyCompletedGrade(change("REMOVE", undefined, image()))).toBeNull();
    expect(newlyCompletedGrade(change("MODIFY", image(), image()))).toBeNull();
  });

  it("ignores practice grades, which have no section", () => {
    expect(
      newlyCompletedGrade(change("INSERT", image({ sectionID: undefined }))),
    ).toBeNull();
  });
});

describe("rollup merging", () => {
  const now = "2026-12-22T12:00:00.000Z";
  const record = (over: any = {}) => ({
    id: "g1",
    owner: "emma",
    unitID: "u1",
    sectionID: "s1",
    accuracy: 80,
    engagedTimeMs: 1000,
    ...over,
  });

  it("does not count the same grade twice", () => {
    const once = mergeStudentProgress({}, [record()], {}, now);
    const twice = mergeStudentProgress(once, [record()], {}, now);
    expect(twice.emma.perUnitStats.u1.attempts).toBe(1);
    const best = mergeStudentBests({}, groupByStudent([record()]), now, "MAX");
    expect(
      mergeStudentBests(best, groupByStudent([record()]), now, "MAX").emma.attempts,
    ).toBe(1);
  });

  it("moves entries stored under the full owner to the student's sub", () => {
    const before = mergeStudentProgress({}, [record()], {}, now);
    const merged = mergeStudentProgress(
      { "emma::emma": before.emma },
      [record({ id: "g2", accuracy: 100 })],
      {},
      now,
    );
    expect(Object.keys(merged)).toEqual(["emma"]);
    expect(merged.emma.perUnitStats.u1.attempts).toBe(2);
  });

  it("rebuilds from stored rows with their own dates", () => {
    const rows = [
      { id: "b", owner: "emma::emma", unitID: "u1", complete: true, accuracy: 100, updatedAt: "2026-12-20T10:00:00Z" },
      { id: "a", owner: "emma::emma", unitID: "u1", complete: true, accuracy: 60, updatedAt: "2026-11-01T10:00:00Z" },
      { id: "c", owner: "liam::liam", unitID: "u1", complete: false, accuracy: null, updatedAt: "2026-12-20T10:00:00Z" },
    ];
    const records = gradeRecordsFromRows(rows, "s1");
    expect(records.map((r) => r.id)).toEqual(["a", "b"]);
    const progress = mergeStudentProgress({}, records, {}, now);
    expect(progress.emma).toMatchObject({
      averageGrade: 100,
      unitsCompleted: 1,
      lastActive: "2026-12-20T10:00:00Z",
    });
    // November is outside the two-week window
    expect(mergeActivityFeed({}, records, now).activityByDay).toEqual({
      "2026-12-20": 1,
    });
  });

  it("keeps a unit's summary on one of its assignment rows", () => {
    expect(pickRollupAssignment([{ id: "b" }, { id: "a" }])?.id).toBe("a");
    expect(
      pickRollupAssignment([{ id: "a" }, { id: "b", gradeSummary: "{}" }])?.id,
    ).toBe("b");
    expect(pickRollupAssignment([null])).toBeNull();
  });
});

describe("gradeRollupStream handler", () => {
  let updates: Record<string, any>;
  let assignmentPages: any[];
  let section: any;

  beforeEach(() => {
    updates = {};
    assignmentPages = [
      { items: [], nextToken: "more" },
      { items: [{ id: "a1", gradeSummary: null, _version: 3 }], nextToken: null },
    ];
    section = { id: "s1", studentProgress: null, activityFeed: null, _version: null };
    graphql.mockReset();
    graphql.mockImplementation(async ({ query, variables }: any) => {
      if (query.includes("listAssignments"))
        return { data: { listAssignments: assignmentPages[variables.nextToken ? 1 : 0] } };
      if (query.includes("updateAssignment")) updates.assignment = variables;
      else if (query.includes("updateSection")) updates.section = variables;
      return { data: { getSection: section } };
    });
  });

  it("updates the assignment and section when a student finishes", async () => {
    await handler({ Records: [change("MODIFY", image(), started)] } as any, {} as any, () => {});

    const summary = JSON.parse(updates.assignment.input.gradeSummary);
    expect(updates.assignment.input.id).toBe("a1");
    expect(summary.submittedCount).toBe(1);
    expect(summary.perStudentBest.emma.best).toBe(80);
    expect(updates.assignment.condition).toEqual({ _version: { eq: 3 } });

    const progress = JSON.parse(updates.section.input.studentProgress);
    expect(progress.emma).toMatchObject({ averageGrade: 80, unitsCompleted: 1 });
  });

  it("can write a section that has no _version yet", async () => {
    await handler({ Records: [change("MODIFY", image(), started)] } as any, {} as any, () => {});
    expect(updates.section.condition).toEqual({ _version: { attributeExists: false } });
    expect(updates.section.input._version).toBe(1);
  });

  it("does nothing for edits to a finished grade", async () => {
    await handler({ Records: [change("MODIFY", image(), image())] } as any, {} as any, () => {});
    expect(graphql).not.toHaveBeenCalled();
  });
});
