import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  join: vi.fn(),
  gradeAction: vi.fn(),
  gradeList: vi.fn(),
  roomList: vi.fn(),
  loadContent: vi.fn(),
}));

vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: () => ({
    mutations: { createPeerReviewRoom: mocks.create, joinPeerReview: mocks.join, gradeAction: mocks.gradeAction },
    models: { Grade: { list: mocks.gradeList }, HomeworkRoom: { list: mocks.roomList } },
  }),
}));
vi.mock("@/utils/publishedUnitContent", () => ({ loadPublishedUnitContent: mocks.loadContent }));
vi.mock("../../app/actions/moderate", () => ({ moderateContent: vi.fn() }));
vi.mock("../../app/actions/moderation-notify", () => ({ notifyModerationFlagged: vi.fn() }));

import { createPeerReviewRoom, getPeerReviewSubmissionUrls, loadPeerReview, randomAssignPeerReview } from "../../app/actions/peerReview";
import { joinPeerReview } from "../../app/actions/section";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("peer review actions", () => {
  it("uses the authorized backend mutation to create rooms", async () => {
    mocks.create.mockResolvedValue({ data: JSON.stringify({ success: true, roomId: "room-1" }) });
    await expect(createPeerReviewRoom("grade-1", ["peer"], "section-1", "owner"))
      .resolves.toEqual({ success: true, roomId: "room-1" });
    expect(mocks.create).toHaveBeenCalledWith({ gradeId: "grade-1", invitedUserIds: ["peer"] });
  });

  it("creates random assignments through the same backend mutation", async () => {
    mocks.gradeList.mockResolvedValue({ data: [
      { id: "grade-1", owner: "owner-1" },
      { id: "grade-2", owner: "owner-2" },
    ] });
    mocks.roomList.mockResolvedValue({ data: [] });
    mocks.create.mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-1" }) })
      .mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-2" }) });
    const result = await randomAssignPeerReview("section-1", "unit-1");
    expect(result).toMatchObject({ success: true, created: 2 });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(result.pairs.map((pair) => pair.gradeOwner).sort()).toEqual(["owner-1", "owner-2"]);
  });

  it("uses at most one attempt from each learner for random assignments", async () => {
    mocks.gradeList.mockResolvedValue({ data: [
      { id: "grade-1", owner: "owner-1" },
      { id: "grade-2", owner: "owner-1" },
      { id: "grade-3", owner: "owner-2" },
    ] });
    mocks.roomList.mockResolvedValue({ data: [] });
    mocks.create
      .mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-1" }) })
      .mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-2" }) });

    const result = await randomAssignPeerReview("section-1", "unit-1");

    expect(result).toMatchObject({ success: true, created: 2 });
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it("checks every page of grades and existing rooms before assigning", async () => {
    mocks.gradeList.mockResolvedValueOnce({
      data: [{ id: "grade-1", owner: "owner-1" }], nextToken: "grades-2",
    }).mockResolvedValueOnce({
      data: [{ id: "grade-2", owner: "owner-2" }, { id: "grade-3", owner: "owner-3" }],
    });
    mocks.roomList.mockResolvedValueOnce({ data: [], nextToken: "rooms-2" })
      .mockResolvedValueOnce({ data: [{ gradeId: "grade-3" }] });
    mocks.create.mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-1" }) })
      .mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-2" }) });
    const result = await randomAssignPeerReview("section-1", "unit-1");
    expect(result).toMatchObject({ success: true, created: 2 });
    expect(result.pairs.map((pair) => pair.gradeOwner).sort()).toEqual(["owner-1", "owner-2"]);
    expect(mocks.gradeList).toHaveBeenLastCalledWith(expect.objectContaining({ nextToken: "grades-2" }));
    expect(mocks.roomList).toHaveBeenLastCalledWith(expect.objectContaining({ nextToken: "rooms-2" }));
  });

  it("does not create rooms when an existing-room page fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.gradeList.mockResolvedValue({ data: [
        { id: "grade-1", owner: "owner-1" }, { id: "grade-2", owner: "owner-2" },
      ] });
      mocks.roomList.mockResolvedValue({ data: null, errors: [{ message: "Unauthorized" }] });
      await expect(randomAssignPeerReview("section-1", "unit-1")).resolves.toMatchObject({
        success: false, created: 0, error: "Unauthorized",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("only reports a successful join when the backend returns a room", async () => {
    mocks.join.mockResolvedValueOnce({ data: JSON.stringify({ success: true, roomId: "room-1" }) });
    await expect(joinPeerReview(" ABCDEF12 ")).resolves.toEqual({ success: true, roomId: "room-1" });
    expect(mocks.join).toHaveBeenCalledWith({ code: "ABCDEF12" });
    mocks.join.mockResolvedValueOnce({ data: null });
    await expect(joinPeerReview("ABCDEF12")).resolves.toMatchObject({ success: false });
  });

  it("loads published content only for the grade authorized by the backend", async () => {
    const grade = { id: "grade-1", unitID: "unit-1" };
    const room = { id: "room-1", gradeId: "grade-1" };
    const responses = [{ blockKey: "block-1", questionKey: "question-1" }];
    mocks.gradeAction.mockResolvedValue({ data: { grade, room, responses } });
    mocks.loadContent.mockResolvedValue("published");
    await expect(loadPeerReview("room-1")).resolves.toEqual({
      success: true, grade, room, responses, content: "published",
    });

    expect(mocks.gradeAction).toHaveBeenCalledWith({
      action: "readPeerReview", args: JSON.stringify({ roomId: "room-1" }),
    });
    expect(mocks.loadContent).toHaveBeenCalledWith("unit-1");
  });

  it("requests only room-scoped peer attachment URLs", async () => {
    mocks.gradeAction.mockResolvedValue({ data: [{ key: "key", url: "https://cdn.example/key" }] });
    await expect(getPeerReviewSubmissionUrls("room-1", ["key"])).resolves.toEqual({
      key: "https://cdn.example/key",
    });
    expect(mocks.gradeAction).toHaveBeenCalledWith({
      action: "peerReviewSubmissionUrls",
      args: JSON.stringify({ roomId: "room-1", submissionKeys: ["key"] }),
    });
  });

  it("rejects incomplete or unexpected peer attachment results", async () => {
    mocks.gradeAction.mockResolvedValue({ data: [{ key: "other", url: "https://cdn.example/key" }] });
    await expect(getPeerReviewSubmissionUrls("room-1", ["key"])).rejects.toThrow(
      "Peer review attachment response is incomplete",
    );
  });

  it("rejects mismatched room and grade results before loading content", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.gradeAction.mockResolvedValue({ data: {
        room: { id: "room-1", gradeId: "other-grade" },
        grade: { id: "grade-1", unitID: "unit-1" },
        responses: [],
      } });
      await expect(loadPeerReview("room-1")).resolves.toMatchObject({ success: false });
      expect(mocks.loadContent).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
