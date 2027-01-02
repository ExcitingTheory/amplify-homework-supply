import { describe, expect, it, vi } from "vitest";
import { createPeerReviewReadStore } from "./peerReviewStore";

describe("peer review response loading", () => {
  it("uses the supplied point reader and limits fields exposed from raw records", async () => {
    const get = vi.fn()
      .mockResolvedValueOnce({ id: "room-1", gradeId: "grade-1", messages: "private" })
      .mockResolvedValueOnce({ id: "grade-1", unitID: "unit-1", files: ["private"] });
    const store = createPeerReviewReadStore(vi.fn(), get);
    await expect(store.getRoom("room-1")).resolves.toEqual({ id: "room-1", gradeId: "grade-1" });
    await expect(store.getGrade("grade-1")).resolves.toEqual({ id: "grade-1", unitID: "unit-1" });
    expect(get).toHaveBeenNthCalledWith(1, "room", "room-1");
    expect(get).toHaveBeenNthCalledWith(2, "grade", "grade-1");
  });

  it("loads every response page", async () => {
    const graphql = vi.fn()
      .mockResolvedValueOnce({
        data: { listGradeResponseByGradeIDAndBlockKey: { items: [{ id: "one" }], nextToken: "next" } },
      })
      .mockResolvedValueOnce({
        data: { listGradeResponseByGradeIDAndBlockKey: { items: [{ id: "two" }], nextToken: null } },
      });
    const store = createPeerReviewReadStore(graphql, vi.fn());
    await expect(store.listResponses("grade-1")).resolves.toEqual([{ id: "one" }, { id: "two" }]);
    expect(graphql.mock.calls[1][0].variables).toEqual({ gradeID: "grade-1", nextToken: "next" });
  });

  it("does not return partial responses after a GraphQL error", async () => {
    const graphql = vi.fn()
      .mockResolvedValueOnce({
        data: { listGradeResponseByGradeIDAndBlockKey: { items: [{ id: "one" }], nextToken: "next" } },
      })
      .mockResolvedValueOnce({ errors: [{ message: "Failed to read responses" }] });
    await expect(createPeerReviewReadStore(graphql, vi.fn()).listResponses("grade-1"))
      .rejects.toThrow("Failed to read responses");
  });
});
