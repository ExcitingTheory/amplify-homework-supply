import { describe, expect, it } from "vitest";
import { sectionCompletionForUnit, type SectionCompletionData } from "../sectionCompletion";

const data: SectionCompletionData = {
  sectionID: "s1",
  studentIds: ["sub", "username"],
  learnerGroup: "section-s1-learners",
  ready: true,
  assignments: [
    { sectionID: "s1", unitID: "locked" },
    { sectionID: "s1", unitID: "u1", learner: "section-s1-learners" },
    { sectionID: "s1", unitID: "u1", learner: "sub" },
    { sectionID: "s1", unitID: "u2" },
    { sectionID: "s1", unitID: "other", learner: "someone-else" },
    { sectionID: "s2", unitID: "elsewhere" },
  ],
  grades: [
    { sectionID: "s1", unitID: "u1", owner: "sub::username", complete: true },
    { sectionID: "s1", unitID: "u2", owner: "sub", complete: true, practiceSessionID: "practice" },
    { sectionID: "s2", unitID: "u2", owner: "sub", complete: true },
    { sectionID: "s1", unitID: "u2", owner: "another", complete: true },
  ],
};

describe("sectionCompletionForUnit", () => {
  it("counts distinct assigned units and the learner's completed homework in this section only", () => {
    expect(sectionCompletionForUnit("locked", data)).toBe(50);
    expect(sectionCompletionForUnit("locked", {
      ...data,
      grades: [...data.grades, { sectionID: "s1", unitID: "u2", owner: "username", complete: true }],
    })).toBe(100);
  });

  it("unlocks a sole assignment, but does not infer progress before data is ready", () => {
    expect(sectionCompletionForUnit("locked", { ...data, assignments: [data.assignments[0]] })).toBe(100);
    expect(sectionCompletionForUnit("locked", { ...data, ready: false })).toBeUndefined();
    expect(sectionCompletionForUnit("missing", data)).toBeUndefined();
  });

  it("does not apply completion from one section to another", () => {
    const shared = {
      ...data,
      sectionID: "s2",
      assignments: [
        ...data.assignments,
        { sectionID: "s2", unitID: "locked" },
      ],
    };
    expect(sectionCompletionForUnit("locked", shared)).toBe(0);
    expect(sectionCompletionForUnit("locked", data)).toBe(50);
  });
});
