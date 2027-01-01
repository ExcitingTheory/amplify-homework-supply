import { describe, expect, it, vi } from "vitest";
import { getPeerReviewRecord } from "./peerReviewPointReads";

describe("peer review access point reads", () => {
  it("uses a strongly consistent read for the requested record", async () => {
    const send = vi.fn().mockResolvedValue({ Item: { id: "room" } });
    await expect(getPeerReviewRecord(send, "room-table", "room"))
      .resolves.toEqual({ id: "room" });
    expect(send.mock.calls[0][0].input).toEqual({
      TableName: "room-table", Key: { id: "room" }, ConsistentRead: true,
    });
  });

  it("fails closed when the table is not configured", async () => {
    const send = vi.fn();
    await expect(getPeerReviewRecord(send, undefined, "room")).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
