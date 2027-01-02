import { describe, expect, it, vi } from "vitest";
import { authorizePeerReviewSubmissionKeys, peerReviewSubmissionKeys } from "./peerReviewFiles";

describe("peer review submission keys", () => {
  it("only includes paths attached to saved responses", () => {
    const keys = peerReviewSubmissionKeys(
      { block: { responses: { q1: { v: 1, inputMethod: "audio", audioPath: "legacy" } } } },
      [{ audioPath: "audio", imagePath: "image" }, { text: "not-a-path" }],
    );
    expect([...keys].sort()).toEqual(["audio", "image", "legacy"]);
  });

  describe("peer review attachment authorization", () => {
    const identity = "us-east-1:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const key = `private/${identity}/user-submissions/grade/block/audio.mp3`;
    const room = {
      id: "room",
      gradeId: "grade",
      ownerId: "owner",
      status: "OPEN",
      invitedUserIds: ["peer"],
    };
    const grade = {
      id: "grade",
      unitID: "unit",
      owner: "owner::name",
      reviewRoomId: "room",
      reviewerIds: ["peer"],
      verifiedStorageIdentity: `owner|${identity}`,
    };
    function store(overrides: { room?: unknown; grade?: unknown; responses?: unknown[] } = {}) {
      return {
        getRoom: vi.fn().mockResolvedValue(overrides.room === undefined ? room : overrides.room),
        getGrade: vi.fn().mockResolvedValue(overrides.grade === undefined ? grade : overrides.grade),
        listResponses: vi.fn().mockResolvedValue(overrides.responses ?? [{ id: "response", audioPath: key }]),
      };
    }
    const currentResponse = vi.fn(async () => ({ gradeID: "grade", audioPath: key }));

    it("allows only saved response keys under the verified owner's prefix", async () => {
      await expect(authorizePeerReviewSubmissionKeys(store(), "room", "peer", [key, key], currentResponse))
        .resolves.toEqual([key]);
    });

    it("rejects a stale index entry after a response is changed or deleted", async () => {
      await expect(authorizePeerReviewSubmissionKeys(store(), "room", "peer", [key], async () => null))
        .rejects.toThrow("Unauthorized peer review attachment");
      await expect(authorizePeerReviewSubmissionKeys(store(), "room", "peer", [key], async () => ({
        gradeID: "grade", audioPath: "other",
      }))).rejects.toThrow("Unauthorized peer review attachment");
    });

    it("rechecks reviewer access after loading responses", async () => {
      const data = store();
      data.getGrade.mockResolvedValueOnce(grade).mockResolvedValueOnce({ ...grade, reviewerIds: [] });
      await expect(authorizePeerReviewSubmissionKeys(data, "room", "peer", [key], currentResponse))
        .rejects.toThrow("Unauthorized peer review");
    });

    it("rejects a grade relinked after authorization", async () => {
      const data = store();
      data.getRoom
        .mockResolvedValueOnce(room)
        .mockResolvedValueOnce({ ...room, gradeId: "other-grade" });
      data.getGrade
        .mockResolvedValueOnce(grade)
        .mockResolvedValueOnce({ ...grade, id: "other-grade" });
      await expect(authorizePeerReviewSubmissionKeys(data, "room", "peer", [key], currentResponse))
        .rejects.toThrow("Peer review changed while verifying attachments");
    });

    it.each(["../file.mp3", "%2e%2e/file.mp3", "audio.mp3?other=1"])(
      "rejects a referenced unsafe path %s",
      async (suffix) => {
        const unsafe = `private/${identity}/${suffix}`;
        const data = {
          block: { responses: { q: { v: 1, inputMethod: "audio", audioPath: unsafe } } },
        };
        await expect(authorizePeerReviewSubmissionKeys(
          store({ grade: { ...grade, data } }), "room", "peer", [unsafe], currentResponse,
        )).rejects.toThrow("Unauthorized peer review attachment");
      },
    );

    it.each([
      ["uninvited user", {}, "other", [key]],
      ["revoked reviewer", { grade: { ...grade, reviewerIds: [] } }, "peer", [key]],
      ["reassigned grade", { grade: { ...grade, reviewRoomId: "other" } }, "peer", [key]],
      ["missing binding", { grade: { ...grade, verifiedStorageIdentity: null } }, "peer", [key]],
      ["changed grade owner", { grade: { ...grade, owner: "other" } }, "peer", [key]],
      ["changed room owner", { room: { ...room, ownerId: "other" } }, "peer", [key]],
      ["unreferenced key", {}, "peer", [`private/${identity}/other.mp3`]],
      ["another identity", { responses: [{ audioPath: "private/other/file.mp3" }] }, "peer", ["private/other/file.mp3"]],
      ["traversal", { responses: [{ audioPath: `private/${identity}/../file.mp3` }] }, "peer", [`private/${identity}/../file.mp3`]],
      ["encoded traversal", { responses: [{ audioPath: `private/${identity}/%2e%2e/file.mp3` }] }, "peer", [`private/${identity}/%2e%2e/file.mp3`]],
      ["query injection", { responses: [{ audioPath: `${key}?other=1` }] }, "peer", [`${key}?other=1`]],
      ["oversized batch", {}, "peer", Array(101).fill(key)],
    ])("rejects %s", async (_, overrides, userId, keys) => {
      await expect(authorizePeerReviewSubmissionKeys(store(overrides), "room", userId, keys, currentResponse))
        .rejects.toThrow();
    });
  });

  it("rejects malformed grade data", () => {
    expect(() => peerReviewSubmissionKeys("not json", [])).toThrow();
    expect(() => peerReviewSubmissionKeys([], [])).toThrow("Invalid peer review grade data");
  });
});
