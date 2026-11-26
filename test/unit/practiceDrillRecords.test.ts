import { describe, expect, it } from "vitest";
import {
  formatAccuracy,
  ownerMatches,
  ownerUserId,
  sortByRecentActivity,
  summarizeDrills,
} from "../../src/utils/practiceDrillRecords";
import { assignmentState } from "../../app/[locale]/admin/assignments/assignmentRecords";
import { sectionLabel, studentLabel } from "../../app/[locale]/admin/_components/adminData";

describe("practice drill records", () => {
  it("matches owners stored as sub::username, sub or username", () => {
    expect(ownerMatches("sub-1::user-1", "user-1")).toBe(true);
    expect(ownerMatches("sub-1::user-1", "sub-1")).toBe(true);
    expect(ownerMatches("user-1", "user-1")).toBe(true);
    expect(ownerMatches("sub-1::user-1", "user-2")).toBe(false);
    expect(ownerMatches(null, "user-1")).toBe(false);
    expect(ownerUserId("sub-1::user-1")).toBe("user-1");
  });

  it("summarizes completion, accuracy and students", () => {
    const summary = summarizeDrills([
      { id: "a", unitID: "u", owner: "s1::u1", complete: true, accuracy: 80 },
      { id: "b", unitID: "u", owner: "s1::u1", complete: true, accuracy: 60 },
      { id: "c", unitID: "u", owner: "s2::u2", complete: false, accuracy: 0 },
    ]);
    expect(summary).toEqual({
      total: 3,
      completed: 2,
      inProgress: 1,
      averageAccuracy: 70,
      students: 2,
    });
    expect(summarizeDrills([]).averageAccuracy).toBeNull();
    expect(formatAccuracy(69.6)).toBe("70%");
    expect(formatAccuracy(null)).toBe("–");
  });

  it("sorts newest activity first", () => {
    const sorted = sortByRecentActivity([
      { id: "old", createdAt: "2026-11-01T00:00:00Z" },
      { id: "new", updatedAt: "2026-11-20T00:00:00Z", createdAt: "2026-11-02T00:00:00Z" },
      { id: "mid", createdAt: "2026-11-10T00:00:00Z" },
    ]);
    expect(sorted.map((d) => d.id)).toEqual(["new", "mid", "old"]);
  });
});

describe("assignmentState", () => {
  const now = Date.parse("2026-11-25T12:00:00Z");
  const base = { id: "a", unitID: "u", sectionID: "s" };

  it("reads draft, archived, scheduled, open, past due and no due date", () => {
    expect(assignmentState({ ...base, status: "DRAFT" }, now)).toBe("draft");
    expect(assignmentState({ ...base, status: "ARCHIVED" }, now)).toBe("archived");
    expect(
      assignmentState({ ...base, availableFrom: "2026-12-01T00:00:00Z", dueDate: "2026-12-05T00:00:00Z" }, now),
    ).toBe("scheduled");
    expect(assignmentState({ ...base, unlockDate: "2026-12-01T00:00:00Z" }, now)).toBe("scheduled");
    expect(assignmentState({ ...base, dueDate: "2026-11-30T00:00:00Z" }, now)).toBe("open");
    expect(assignmentState({ ...base, dueDate: "2026-11-20T00:00:00Z" }, now)).toBe("pastDue");
    expect(assignmentState({ ...base }, now)).toBe("noDueDate");
  });
});

describe("admin labels", () => {
  const lookups = {
    units: {},
    sections: { s1: { name: "Japanese 101", code: "JPN101-P1" } },
    students: { "user-1": "Johnson, Emma" },
  };

  it("names people and sections, falling back to IDs", () => {
    expect(studentLabel(lookups, "sub-1::user-1")).toBe("Johnson, Emma");
    expect(studentLabel(lookups, "sub-9::user-9")).toBe("user-9");
    expect(sectionLabel(lookups, "s1")).toBe("Japanese 101 (JPN101-P1)");
    expect(sectionLabel(lookups, "missing")).toBe("missing");
  });
});
