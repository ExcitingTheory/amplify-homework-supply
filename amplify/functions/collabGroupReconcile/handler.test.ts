import { describe, expect, it } from "vitest";
import { isCollabGroup } from "./handler";

describe("isCollabGroup", () => {
  it("synchronizes Admins and section collaboration groups only", () => {
    expect(isCollabGroup("Admins")).toBe(true);
    expect(isCollabGroup("section-42-learners")).toBe(true);
    expect(isCollabGroup("section-42-instructors")).toBe(true);
    expect(isCollabGroup("Moderators")).toBe(false);
  });
});
