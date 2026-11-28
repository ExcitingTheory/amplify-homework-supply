import { describe, expect, it } from "vitest";
import { sectionOwnerSub, teachesSection } from "../sectionAccess";

describe("teachesSection", () => {
  const sub = "44381428-c071";
  it.each([
    ["owner", { id: "s1", owner: `${sub}::${sub}` }, { sub }, true],
    ["named instructor", { id: "s1", owner: "other::other", instructor: sub }, { sub }, true],
    ["co-instructor group", { id: "s1", owner: "other::other" }, { sub, groups: ["section-s1-instructors"] }, true],
    ["learner group only", { id: "s1", owner: "other::other" }, { sub, groups: ["section-s1-learners"] }, false],
    ["another instructor's section", { id: "s1", owner: "other::other" }, { sub, groups: ["Instructors"] }, false],
    ["no id", { owner: `${sub}::${sub}` }, { sub }, false],
    ["signed out", { id: "s1", owner: `${sub}::${sub}` }, {}, false],
  ])("%s", (_case, section, viewer, expected) => {
    expect(teachesSection(section, viewer)).toBe(expected);
  });

  it("reads the sub from an owner field", () => {
    expect(sectionOwnerSub("abc::user")).toBe("abc");
    expect(sectionOwnerSub("abc")).toBe("abc");
    expect(sectionOwnerSub(null)).toBe("");
  });
});
