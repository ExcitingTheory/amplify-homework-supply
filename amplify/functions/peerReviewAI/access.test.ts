import { describe, expect, it } from "vitest";
import { authorizeReviewAI } from "./access";

const room = {
  id: "room-1", gradeId: "grade-1", ownerId: "owner-sub",
  status: "OPEN", invitedUserIds: ["peer-sub"],
};
const grade = {
  id: "grade-1", owner: "owner-sub::owner", reviewRoomId: "room-1",
  reviewerIds: ["peer-sub"],
};
const peer = { sub: "peer-sub", username: "peer" };
const owner = { sub: "owner-sub", username: "owner" };

describe("peer review AI authorization", () => {
  it("allows linked reviewers to mention AI and only the owner to close", () => {
    expect(() => authorizeReviewAI("room-1", room, grade, peer, false)).not.toThrow();
    expect(() => authorizeReviewAI("room-1", room, grade, owner, true)).not.toThrow();
    expect(() => authorizeReviewAI("room-1", room, grade, peer, true)).toThrow("Unauthorized");
  });

  it.each([
    [{ ...room, invitedUserIds: [] }, grade, peer],
    [room, { ...grade, reviewerIds: [] }, peer],
    [room, { ...grade, reviewRoomId: "other-room" }, peer],
    [{ ...room, status: "REVIEW_COMPLETE" }, grade, peer],
    [{ ...room, _deleted: true }, grade, peer],
    [room, { ...grade, _deleted: true }, peer],
    [room, { ...grade, owner: "another-user" }, owner],
    [room, grade, { sub: "outsider" }],
  ])("rejects unlinked, stale, and unauthorized requests", (selectedRoom, selectedGrade, identity) => {
    expect(() => authorizeReviewAI("room-1", selectedRoom, selectedGrade, identity, false))
      .toThrow("Unauthorized");
  });
});
