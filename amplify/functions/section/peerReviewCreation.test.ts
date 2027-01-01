import { describe, expect, it, vi } from "vitest";
import { createPeerReview, type PeerReviewCreationStore } from "./peerReviewCreation";
import type { GradeCaller, StoredGrade } from "./gradeWrites";

const grade: StoredGrade = {
  id: "grade-1",
  owner: "owner-sub::owner",
  unitID: "unit-1",
  sectionID: "section-1",
  _version: 3,
};
const owner: GradeCaller = {
  userId: "owner-sub",
  username: "owner",
  ownerIds: ["owner-sub", "owner", "owner-sub::owner"],
  groups: ["section-section-1-learners"],
};
const members = [
  { sub: "owner-sub", username: "owner" },
  { sub: "reviewer-sub", username: "reviewer", email: "reviewer@example.test" },
];

function memoryStore(overrides: Partial<PeerReviewCreationStore> = {}) {
  return {
    getGrade: vi.fn().mockResolvedValue(grade),
    getRoom: vi.fn().mockResolvedValue(null),
    listMembers: vi.fn().mockResolvedValue(members),
    updateGrade: vi.fn().mockResolvedValue({ ...grade, _version: 4 }),
    createRoom: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("peer review creation", () => {
  it("uses verified subject IDs and links the room to the exact grade", async () => {
    const store = memoryStore();
    const result = await createPeerReview(store, owner, "grade-1", ["reviewer@example.test", "reviewer"]);
    expect(store.updateGrade).toHaveBeenCalledWith(
      { id: "grade-1", reviewRoomId: result.roomId, reviewerIds: ["reviewer-sub"], peerReviewGroup: null },
      3,
    );
    expect(store.createRoom).toHaveBeenCalledWith(expect.objectContaining({
      id: result.roomId,
      gradeId: "grade-1",
      owner: grade.owner,
      ownerId: "owner-sub",
      invitedUserIds: ["reviewer-sub"],
    }));
  });

  it("permits the section instructor but rejects unrelated callers and reviewers", async () => {
    const instructor = {
      ...owner,
      userId: "teacher",
      ownerIds: ["teacher"],
      groups: ["section-section-1-instructors"],
    };
    await expect(createPeerReview(memoryStore(), instructor, "grade-1", ["reviewer"])).resolves.toMatchObject({ success: true });
    const outsider = { ...instructor, groups: ["Instructors"] };
    const store = memoryStore();
    await expect(createPeerReview(store, outsider, "grade-1", ["reviewer"])).rejects.toThrow("Unauthorized");
    await expect(createPeerReview(store, owner, "grade-1", ["outside"])).rejects.toThrow("same section");
    await expect(createPeerReview(store, owner, "grade-1", ["owner"])).rejects.toThrow("same section");
    expect(store.updateGrade).not.toHaveBeenCalled();
  });

  it("rejects an active or missing linked room", async () => {
    const linkedGrade = { ...grade, reviewRoomId: "old-room" };
    const store = memoryStore({ getGrade: vi.fn().mockResolvedValue(linkedGrade) });
    await expect(createPeerReview(store, owner, "grade-1", [])).rejects.toThrow("active or unavailable");
    expect(store.updateGrade).not.toHaveBeenCalled();
  });

  it("restores the prior grade authorization when room creation fails", async () => {
    const store = memoryStore({ createRoom: vi.fn().mockRejectedValue(new Error("Room write failed")) });
    await expect(createPeerReview(store, owner, "grade-1", ["reviewer"])).rejects.toThrow("Room write failed");
    expect(store.updateGrade).toHaveBeenLastCalledWith({
      id: "grade-1",
      reviewRoomId: null,
      reviewerIds: null,
      peerReviewGroup: null,
    }, 4);
  });
});
