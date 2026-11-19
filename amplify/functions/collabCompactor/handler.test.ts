import type { Context, SQSRecord } from "aws-lambda";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handler } from "./handler";

function sqsRecord(messageId: string, body: string): SQSRecord {
  return {
    messageId,
    receiptHandle: "receipt",
    body,
    attributes: {
      ApproximateReceiveCount: "1",
      SentTimestamp: "1",
      SenderId: "sender",
      ApproximateFirstReceiveTimestamp: "1",
    },
    messageAttributes: {},
    md5OfBody: "md5",
    eventSource: "aws:sqs",
    eventSourceARN: "arn:aws:sqs:us-east-1:123456789012:queue",
    awsRegion: "us-east-1",
  };
}

describe("collabCompactor handler", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["invalid JSON", "{"],
    ["missing object key", JSON.stringify({ detail: { object: {} } })],
    [
      "invalid collaboration log key",
      JSON.stringify({
        detail: { object: { key: "collab/sandbox-1/unit/u1/manifest.ybin" } },
      }),
    ],
  ])("returns %s events for retry", async (_description, body) => {
    vi.stubEnv("COLLAB_ENV", "sandbox-1");

    await expect(
      handler(
        { Records: [sqsRecord("message-1", body)] },
        {} as Context,
        () => {},
      ),
    ).resolves.toEqual({
      batchItemFailures: [{ itemIdentifier: "message-1" }],
    });
  });
});
