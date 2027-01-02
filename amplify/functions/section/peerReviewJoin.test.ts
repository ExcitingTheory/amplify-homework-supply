import { describe, expect, it, vi } from "vitest";
import { joinPeerReview, type PeerReviewJoinStore } from "./peerReviewJoin";
import type { GradeCaller } from "./gradeWrites";

const caller: GradeCaller = {
  userId: "peer-sub",
  username: "peer",
  ownerIds: ["peer-sub", "peer", "peer-sub::peer"],
  groups: ["section-section-1-learners"],
};
const room = {
  id: "room-1",
  gradeId: "grade-1",
  ownerId: "owner-sub",
  sectionID: "section-1",
  status: "OPEN",
  invitedUserIds: [],
  _version: 2,
};
const grade = {
  id: "grade-1",
  owner: "owner-sub::owner",
  unitID: "unit-1",
  sectionID: "section-1",
  reviewRoomId: "room-1",
  reviewerIds: [],
  _version: 3,
};

function memoryStore(overrides: Partial<PeerReviewJoinStore> = {}) {
  return {
    findRooms: vi.fn().mockResolvedValue([room]),
    getGrade: vi.fn().mockResolvedValue(grade),
    listMembers: vi.fn().mockResolvedValue([{ sub: "peer-sub" }]),
    updateGrade: vi.fn().mockResolvedValue({ ...grade, _version: 4 }),
    updateRoom: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("joining peer review", () => {
  it("adds the verified subject ID to both grade and room", async () => {
    const store = memoryStore();
    await expect(joinPeerReview(store, caller, "ABCDEF12")).resolves.toMatchObject({ success: true });
    expect(store.updateGrade).toHaveBeenCalledWith({ id: "grade-1", reviewerIds: ["peer-sub"] }, 3);
    expect(store.updateRoom).toHaveBeenCalledWith({ id: "room-1", invitedUserIds: ["peer-sub"] }, 2);
  });

  it("rejects outsiders and rooms not linked to the grade", async () => {
    const outsider = memoryStore({ listMembers: vi.fn().mockResolvedValue([]) });
    await expect(joinPeerReview(outsider, caller, "ABCDEF12")).rejects.toThrow("same class");
    const stale = memoryStore({ getGrade: vi.fn().mockResolvedValue({ ...grade, reviewRoomId: "other-room" }) });
    await expect(joinPeerReview(stale, caller, "ABCDEF12")).rejects.toThrow("unavailable");
    expect(outsider.updateGrade).not.toHaveBeenCalled();
    expect(stale.updateRoom).not.toHaveBeenCalled();
  });

  it("does not write when the reviewer has already joined", async () => {
    const store = memoryStore({
      findRooms: vi.fn().mockResolvedValue([{ ...room, invitedUserIds: ["peer-sub"] }]),
      getGrade: vi.fn().mockResolvedValue({ ...grade, reviewerIds: ["peer-sub"] }),
    });
    await expect(joinPeerReview(store, caller, "ABCDEF12")).resolves.toMatchObject({ alreadyJoined: true });
    expect(store.updateGrade).not.toHaveBeenCalled();
    expect(store.updateRoom).not.toHaveBeenCalled();
  });

  it("rolls back grade access if updating the room fails", async () => {
    const store = memoryStore({ updateRoom: vi.fn().mockRejectedValue(new Error("Room write failed")) });
    await expect(joinPeerReview(store, caller, "ABCDEF12")).rejects.toThrow("Room write failed");
    expect(store.updateGrade).toHaveBeenLastCalledWith({ id: "grade-1", reviewerIds: [] }, 4);
  });
});
