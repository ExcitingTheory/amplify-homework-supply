import { GetCommand } from "@aws-sdk/lib-dynamodb";

type PointReader = (command: GetCommand) => Promise<{ Item?: Record<string, unknown> }>;

export async function getPeerReviewRecord(
  send: PointReader,
  tableName: string | undefined,
  id: string,
): Promise<Record<string, unknown> | null> {
  if (!tableName) throw new Error("Peer review storage is not configured");
  const result = await send(new GetCommand({
    TableName: tableName,
    Key: { id },
    ConsistentRead: true,
  }));
  return result.Item ?? null;
}
