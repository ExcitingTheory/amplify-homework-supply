import { describe, expect, it } from "vitest";
import {
  findLearnerSectionForUnit,
  pickLearnerAssignment,
  sectionLearnerGroup,
} from "../../src/utils/learnerSection";

const assignment = (sectionID: string | null, learner?: string) => ({
  id: `a-${sectionID}`,
  sectionID,
  learner: learner ?? (sectionID ? sectionLearnerGroup(sectionID) : null),
});

describe("pickLearnerAssignment", () => {
  it("picks the assignment for the learner's own section, not the first one", () => {
    const list = [assignment("sec-other"), assignment("sec-mine"), assignment(null)];
    expect(pickLearnerAssignment(list, ["Learners", "section-sec-mine-learners"])?.sectionID).toBe(
      "sec-mine",
    );
  });

  it("matches on the assignment's learner group too", () => {
    const list = [assignment("sec-1", "custom-learner-group")];
    expect(pickLearnerAssignment(list, ["custom-learner-group"])?.sectionID).toBe("sec-1");
  });

  it("returns nothing for someone in none of the sections", () => {
    const list = [assignment("sec-1"), assignment("sec-2")];
    expect(pickLearnerAssignment(list, ["Instructors", "section-sec-1-instructors"])).toBeUndefined();
    expect(pickLearnerAssignment(null, ["section-sec-1-learners"])).toBeUndefined();
  });
});

describe("findLearnerSectionForUnit", () => {
  it("follows pages until it finds the learner's section", async () => {
    const pages = [
      { data: [assignment("sec-other")], nextToken: "p2" },
      { data: [assignment("sec-mine")], nextToken: null },
    ];
    const calls: any[] = [];
    const client = {
      models: {
        Assignment: {
          list: async (args: any) => {
            calls.push(args);
            return pages[calls.length - 1];
          },
        },
      },
    };
    await expect(
      findLearnerSectionForUnit(client, "unit-1", ["section-sec-mine-learners"]),
    ).resolves.toBe("sec-mine");
    expect(calls).toHaveLength(2);
    expect(calls[0].filter).toEqual({ unitID: { eq: "unit-1" } });
    expect(calls[1].nextToken).toBe("p2");
  });

  it("is undefined without groups or a unit", async () => {
    const client = { models: { Assignment: { list: async () => ({ data: [] }) } } };
    await expect(findLearnerSectionForUnit(client, "unit-1", [])).resolves.toBeUndefined();
    await expect(findLearnerSectionForUnit(client, "", ["x"])).resolves.toBeUndefined();
  });
});
