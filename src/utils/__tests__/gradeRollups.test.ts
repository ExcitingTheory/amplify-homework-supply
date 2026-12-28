import { describe, expect, it } from "vitest";
import { mergeSectionAssignmentRollups, rollupMissesGrades } from "../gradeRollups";

describe("rollupMissesGrades", () => {
  const progress = { emma: { perUnitStats: { u1: { best: 90 } } } };

  it("is false when every finished grade is in the rollup", () => {
    expect(rollupMissesGrades(progress, [{ owner: "emma::emma", unitID: "u1" }])).toBe(false);
    expect(rollupMissesGrades(null, [])).toBe(false);
    expect(rollupMissesGrades(null, undefined)).toBe(false);
  });

  describe("mergeSectionAssignmentRollups", () => {
    it("keeps the canonical deadline and combines a learner copy's rollup regardless of order", () => {
      const section = { id: "s1", learner: "section-s1-learners" };
      const canonical = { id: "a", sectionID: "s1", unitID: "u1", learner: section.learner, dueDate: "2026-12-30" };
      const copy = { id: "b", sectionID: "s1", unitID: "u1", learner: "emma", gradeSummary: '{"submittedCount":1}' };
      const expected = [{ ...canonical, gradeSummary: copy.gradeSummary }];
      expect(mergeSectionAssignmentRollups([canonical, copy], section)).toEqual(expected);
      expect(mergeSectionAssignmentRollups([copy, canonical], section)).toEqual(expected);
    });

    it("does not mistake an individually assigned dated row for the class assignment", () => {
      const rows = [
        { id: "a", sectionID: "s1", unitID: "u1", studentID: "emma", dueDate: "2026-12-30", gradeSummary: "{}" },
        { id: "b", sectionID: "s1", unitID: "u1", dueDate: "2027-01-01" },
        { id: "c", sectionID: "s2", unitID: "u1", dueDate: "2026-01-01" },
      ];
      expect(mergeSectionAssignmentRollups(rows, { id: "s1" })).toEqual([
        { ...rows[1], gradeSummary: "{}" },
      ]);
    });
  });

  it("is true for a missing student, a missing unit or no rollup at all", () => {
    expect(rollupMissesGrades(progress, [{ owner: "liam", unitID: "u1" }])).toBe(true);
    expect(rollupMissesGrades(progress, [{ owner: "emma", unitID: "u2" }])).toBe(true);
    expect(rollupMissesGrades(null, [{ owner: "emma", unitID: "u1" }])).toBe(true);
  });
});
