import { describe, expect, it, vi } from "vitest";
import {
  recordCollabTicketUsage,
  type CollabTicketUsageClient,
} from "./collabTicketUsage";

const usage = {
  jti: "ticket-1",
  expiresAt: 1_800_000_900,
};

describe("recordCollabTicketUsage", () => {
  it("conditionally records a ticket identifier until its expiry", async () => {
    const put = vi.fn<CollabTicketUsageClient["put"]>();

    await expect(
      recordCollabTicketUsage("ticket-usage", usage, { put }, 1_800_000_000),
    ).resolves.toBe(true);

    expect(put).toHaveBeenCalledWith({
      TableName: "ticket-usage",
      Item: usage,
      ConditionExpression:
        "attribute_not_exists(#jti) OR #expiresAt < :now",
      ExpressionAttributeNames: {
        "#jti": "jti",
        "#expiresAt": "expiresAt",
      },
      ExpressionAttributeValues: { ":now": 1_800_000_000 },
    });
  });

  it("reports an unexpired duplicate without hiding other storage failures", async () => {
    const duplicateError = Object.assign(new Error("Duplicate"), {
      name: "ConditionalCheckFailedException",
    });
    const duplicateClient = {
      put: vi.fn().mockRejectedValue(duplicateError),
    };
    const unavailableError = new Error("DynamoDB unavailable");
    const unavailableClient = {
      put: vi.fn().mockRejectedValue(unavailableError),
    };

    await expect(
      recordCollabTicketUsage(
        "ticket-usage",
        usage,
        duplicateClient,
        1_800_000_000,
      ),
    ).resolves.toBe(false);
    await expect(
      recordCollabTicketUsage(
        "ticket-usage",
        usage,
        unavailableClient,
        1_800_000_000,
      ),
    ).rejects.toBe(unavailableError);
  });

  it("rejects malformed ticket usage before writing", async () => {
    const client: CollabTicketUsageClient = {
      put: vi.fn(),
    };

    await expect(
      recordCollabTicketUsage(
        "ticket-usage",
        { ...usage, jti: "" },
        client,
        1_800_000_000,
      ),
    ).rejects.toThrow("Invalid collaboration ticket usage");
    expect(client.put).not.toHaveBeenCalled();
  });
});
