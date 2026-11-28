import { describe, expect, it } from "vitest";
import { assignmentsForUser } from "../dashboardAssignments";

describe("assignmentsForUser", () => {
  const assignments = [
    { id: "japanese", sectionID: "jpn" },
    { id: "biology", sectionID: "bio" },
    { id: "for-liam", sectionID: "jpn", studentID: "liam" },
    { id: "for-aiko", sectionID: "jpn", studentID: "aiko" },
  ];

  it("keeps only the user's sections and their own student assignments", () => {
    expect(assignmentsForUser(assignments, "liam", ["jpn"]).map((a) => a.id)).toEqual([
      "japanese",
      "for-liam",
    ]);
  });

  it("lists nothing before the user's sections are known", () => {
    expect(assignmentsForUser(assignments, "liam", [])).toEqual([]);
  });
});
