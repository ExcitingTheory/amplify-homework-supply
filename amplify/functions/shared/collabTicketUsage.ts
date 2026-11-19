import type { PutCommandInput } from "@aws-sdk/lib-dynamodb";

export interface CollabTicketUsage {
  jti: string;
  expiresAt: number;
}

export interface CollabTicketUsageClient {
  put(input: PutCommandInput): Promise<unknown>;
}

export async function recordCollabTicketUsage(
  tableName: string,
  usage: CollabTicketUsage,
  client: CollabTicketUsageClient,
  now: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (
    !tableName ||
    !usage.jti ||
    !Number.isSafeInteger(usage.expiresAt) ||
    usage.expiresAt <= 0 ||
    !Number.isSafeInteger(now) ||
    now < 0
  ) {
    throw new Error("Invalid collaboration ticket usage");
  }

  try {
    await client.put({
      TableName: tableName,
      Item: usage,
      ConditionExpression:
        "attribute_not_exists(#jti) OR #expiresAt < :now",
      ExpressionAttributeNames: {
        "#jti": "jti",
        "#expiresAt": "expiresAt",
      },
      ExpressionAttributeValues: { ":now": now },
    });
    return true;
  } catch (error) {
    if (
      (error as { name?: string }).name === "ConditionalCheckFailedException"
    ) {
      return false;
    }
    throw error;
  }
}
