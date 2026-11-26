import { describe, it, expect } from "vitest";
import { squadAccessGroups } from "../squadGroups";

describe("squadAccessGroups", () => {
  it("names the section's learner and instructor groups", () => {
    expect(squadAccessGroups("s1")).toEqual({
      learnerGroup: "section-s1-learners",
      instructorGroup: "section-s1-instructors",
    });
  });
});
