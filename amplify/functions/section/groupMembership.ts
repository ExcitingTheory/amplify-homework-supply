import type {
  QueryCommandInput,
  QueryCommandOutput,
  TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";

export interface MembershipDynamoClient {
  query(input: QueryCommandInput): Promise<QueryCommandOutput>;
  transactWrite(input: TransactWriteCommandInput): Promise<void>;
}

interface MembershipRecord {
  pk: string;
  sk: string;
  sub: string;
  group: string;
}

function getMembershipRecords(sub: string, group: string): MembershipRecord[] {
  if (!sub || !group) {
    throw new Error(
      "Cognito sub and group are required for collaboration membership",
    );
  }

  return [
    { pk: `SUB#${sub}`, sk: `GROUP#${group}`, sub, group },
    { pk: `GROUP#${group}`, sk: `SUB#${sub}`, sub, group },
  ];
}

export class CollabGroupMembershipStore {
  constructor(
    private readonly tableName: string,
    private readonly client: MembershipDynamoClient,
  ) {
    if (!tableName) {
      throw new Error("CollabGroupMembershipStore requires a table name");
    }
  }

  async add(sub: string, group: string): Promise<void> {
    const records = getMembershipRecords(sub, group);
    await this.client.transactWrite({
      TransactItems: records.map((item) => ({
        Put: { TableName: this.tableName, Item: item },
      })),
    });
  }

  async remove(sub: string, group: string): Promise<void> {
    const records = getMembershipRecords(sub, group);
    await this.client.transactWrite({
      TransactItems: records.map(({ pk, sk }) => ({
        Delete: { TableName: this.tableName, Key: { pk, sk } },
      })),
    });
  }

  async reconcileGroup(
    group: string,
    subs: string[],
  ): Promise<{ added: string[]; removed: string[] }> {
    if (!group) {
      throw new Error("Group is required for collaboration membership reconciliation");
    }

    const current = new Set(
      (await this.queryPartition(`GROUP#${group}`)).map(({ sub }) => sub),
    );
    const desired = new Set(subs.filter(Boolean));
    const added = [...desired].filter((sub) => !current.has(sub));
    const removed = [...current].filter((sub) => !desired.has(sub));

    for (let index = 0; index < added.length; index += 50) {
      const batch = added.slice(index, index + 50);
      await this.client.transactWrite({
        TransactItems: batch.flatMap((sub) =>
          getMembershipRecords(sub, group).map((item) => ({
            Put: { TableName: this.tableName, Item: item },
          })),
        ),
      });
    }

    for (let index = 0; index < removed.length; index += 50) {
      const batch = removed.slice(index, index + 50);
      await this.client.transactWrite({
        TransactItems: batch.flatMap((sub) =>
          getMembershipRecords(sub, group).map(({ pk, sk }) => ({
            Delete: { TableName: this.tableName, Key: { pk, sk } },
          })),
        ),
      });
    }

    return { added, removed };
  }

  async groupsForSub(sub: string): Promise<string[]> {
    if (!sub) {
      throw new Error(
        "Cognito sub is required for collaboration membership lookup",
      );
    }
    const records = await this.queryPartition(`SUB#${sub}`);
    return records.map((record) => record.group);
  }

  async removeGroup(
    group: string,
    onBatchRemoved?: (subs: string[]) => void,
  ): Promise<string[]> {
    if (!group) {
      throw new Error("Group is required for collaboration membership removal");
    }
    const records = await this.queryPartition(`GROUP#${group}`);
    const removed: string[] = [];

    for (let index = 0; index < records.length; index += 25) {
      const batch = records.slice(index, index + 25);
      await this.client.transactWrite({
        TransactItems: batch.flatMap(({ sub }) =>
          getMembershipRecords(sub, group).map(({ pk, sk }) => ({
            Delete: { TableName: this.tableName, Key: { pk, sk } },
          })),
        ),
      });
      const batchSubs = batch.map((record) => record.sub);
      removed.push(...batchSubs);
      onBatchRemoved?.(batchSubs);
    }

    return removed;
  }

  private async queryPartition(
    partitionKey: string,
  ): Promise<MembershipRecord[]> {
    const records: MembershipRecord[] = [];
    let exclusiveStartKey: QueryCommandInput["ExclusiveStartKey"];

    do {
      const page = await this.client.query({
        TableName: this.tableName,
        KeyConditionExpression: "#pk = :pk",
        ExpressionAttributeNames: { "#pk": "pk" },
        ExpressionAttributeValues: { ":pk": partitionKey },
        ConsistentRead: true,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      });

      for (const item of page.Items ?? []) {
        if (
          typeof item.pk !== "string" ||
          typeof item.sk !== "string" ||
          typeof item.sub !== "string" ||
          typeof item.group !== "string"
        ) {
          throw new Error("Invalid record in CollabGroupMembership table");
        }
        records.push({
          pk: item.pk,
          sk: item.sk,
          sub: item.sub,
          group: item.group,
        });
      }

      exclusiveStartKey = page.LastEvaluatedKey;
    } while (exclusiveStartKey);

    return records;
  }
}
