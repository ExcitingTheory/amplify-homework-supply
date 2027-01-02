import { describe, expect, it, vi } from "vitest";
import { readPeerReview, type PeerReviewGrade, type PeerReviewRoom } from "./peerReviewAccess";

const grade: PeerReviewGrade = {
  id: "grade-1",
  unitID: "unit-1",
  owner: "owner-sub::owner",
  verifiedStorageIdentity: "owner-sub|private-identity",
  reviewRoomId: "room-1",
  reviewerIds: ["reviewer-1"],
};
const room: PeerReviewRoom = {
  id: "room-1",
  gradeId: "grade-1",
  invitedUserIds: ["reviewer-1"],
  status: "OPEN",
};

function storeFor(
  selectedRoom: PeerReviewRoom | null = room,
  selectedGrade: PeerReviewGrade | null = grade,
) {
  return {
    getRoom: vi.fn().mockResolvedValue(selectedRoom),
    getGrade: vi.fn().mockResolvedValue(selectedGrade),
    listResponses: vi.fn().mockResolvedValue([{ id: "response-1" }]),
  };
}

describe("peer review access", () => {
  it("reads only the linked grade and its responses for an invited reviewer", async () => {
    const store = storeFor();
    await expect(readPeerReview(store, "room-1", "reviewer-1")).resolves.toEqual({
      room: { id: "room-1", gradeId: "grade-1", status: "OPEN" },
      grade: { id: "grade-1", unitID: "unit-1" },
      responses: [{ id: "response-1" }],
    });
    expect(store.listResponses).toHaveBeenCalledWith("grade-1");
  });

  it("omits call-response scoring prompts, including pending recordings", async () => {
    const store = storeFor();
    store.listResponses.mockResolvedValue([
      { id: "graded", blockType: "call-response", prompt: "Expected answer", transcript: "Learner answer" },
      { id: "pending", audioPath: "private/owner/call-response/unit/block/cue.webm", prompt: "Another expected answer" },
      { id: "other", blockType: "custom-answer", prompt: "Visible question" },
    ]);

    const payload = await readPeerReview(store, "room-1", "reviewer-1");
    expect(payload.responses).toEqual([
      { id: "graded", blockType: "call-response", transcript: "Learner answer" },
      { id: "pending", audioPath: "private/owner/call-response/unit/block/cue.webm" },
      { id: "other", blockType: "custom-answer", prompt: "Visible question" },
    ]);
  });

  it.each([
    ["object", (data: object) => data],
    ["JSON string", (data: object) => JSON.stringify(data)],
  ])("omits scoring prompts from legacy grade data stored as a %s", async (_, encode) => {
    const audioPath = "private/owner/call-response/unit/block/cue.webm";
    const slide = { blocks: { q: { responses: { a: { prompt: "Slide question" } } } } };
    const other = { responses: { q: { prompt: "Visible question" } } };
    const data = {
      legacyhash: {
        cues: { cue: { audioPath, slide } },
        responses: {
          cue: { prompt: "Expected", audioPath, history: [{ prompt: "Expected", text: "try" }] },
        },
      },
      withoutCues: { responses: { cue: { prompt: "Expected", audioPath } } },
      other,
    };
    const store = storeFor(room, { ...grade, data: encode(data) });

    const payload = await readPeerReview(store, "room-1", "reviewer-1");
    expect((payload.grade as PeerReviewGrade).data).toEqual(
      encode({
        legacyhash: {
          cues: { cue: { audioPath, slide } },
          responses: { cue: { audioPath, history: [{ text: "try" }] } },
        },
        withoutCues: { responses: { cue: { audioPath } } },
        other,
      }),
    );
  });

  it.each([
    ["uninvited user", room, grade, "other"],
    ["missing room", null, grade, "reviewer-1"],
    ["deleted room", { ...room, _deleted: true }, grade, "reviewer-1"],
    ["malformed invitations", { ...room, invitedUserIds: "reviewer-1" }, grade, "reviewer-1"],
    ["invalid room status", { ...room, status: "CANCELLED" }, grade, "reviewer-1"],
    ["wrong room", { ...room, id: "other-room" }, grade, "reviewer-1"],
    ["missing grade", room, null, "reviewer-1"],
    ["deleted grade", room, { ...grade, _deleted: true }, "reviewer-1"],
    ["wrong grade", room, { ...grade, id: "other-grade" }, "reviewer-1"],
    ["reassigned grade", room, { ...grade, reviewRoomId: "other-room" }, "reviewer-1"],
    ["revoked reviewer", room, { ...grade, reviewerIds: [] }, "reviewer-1"],
    ["malformed reviewers", room, { ...grade, reviewerIds: "reviewer-1" }, "reviewer-1"],
  ])("rejects %s before reading responses", async (_, selectedRoom, selectedGrade, userId) => {
    const store = storeFor(selectedRoom, selectedGrade);
    await expect(readPeerReview(store, "room-1", userId)).rejects.toThrow("Unauthorized peer review");
    expect(store.listResponses).not.toHaveBeenCalled();
  });
});
