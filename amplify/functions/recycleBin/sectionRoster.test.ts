import { describe, expect, it, vi } from "vitest";

vi.mock("../section/groupManager", () => ({ GroupManager: class {} }));
vi.mock("../section/collabRevoke", () => ({ revokeCollabAccessForSubs: vi.fn() }));

const { sectionGroups } = await import("./sectionRoster");

function fakeGroups() {
  return {
    listInstructorsInSection: vi.fn(async () => [{ Username: "teacher-1" }]),
    listLearnersInSection: vi.fn(async () => [{ Username: "learner-1" }, { Username: "learner-2" }]),
    deleteGroups: vi.fn(async () => {}),
    createInstructorGroup: vi.fn(async () => {}),
    createLearnerGroup: vi.fn(async () => {}),
    addInstructor: vi.fn(async () => {}),
    addLearner: vi.fn(async (name: string) => {
      if (name === "gone") throw Object.assign(new Error("no user"), { name: "UserNotFoundException" });
    }),
  };
}

describe("section roster", () => {
  it("lists the usernames in both of a section's groups", async () => {
    const groups = fakeGroups();
    await expect(sectionGroups(groups as any).roster("s1")).resolves.toEqual({
      instructors: ["teacher-1"],
      learners: ["learner-1", "learner-2"],
    });
    expect(groups.listLearnersInSection).toHaveBeenCalledWith("s1");
  });

  it("recreates the groups and re-adds each member, reporting any it could not", async () => {
    const groups = fakeGroups();
    const result = await sectionGroups(groups as any).restore("s1", "Biology", {
      instructors: ["teacher-1"],
      learners: ["learner-1", "gone"],
    });

    expect(groups.createInstructorGroup).toHaveBeenCalledWith("s1", "Biology");
    expect(groups.createLearnerGroup).toHaveBeenCalledWith("s1", "Biology");
    expect(groups.addInstructor).toHaveBeenCalledWith("teacher-1", "s1");
    expect(groups.addLearner).toHaveBeenCalledWith("learner-1", "s1");
    expect(result).toEqual({ restored: 2, notRestored: ["gone"] });
  });
});
