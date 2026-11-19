import type {
  BatchWriteCommandInput,
  BatchWriteCommandOutput,
  DeleteCommandInput,
  QueryCommandInput,
  QueryCommandOutput,
} from "@aws-sdk/lib-dynamodb";

export interface CollabConnectionRoom {
  docKey: string;
  mode: "r" | "rw";
}

export interface CollabConnectionSyncInput {
  clientId: string;
  sub: string;
  jti: string;
  expiresAt: number;
  /** Epoch milliseconds of this authorizer invocation. */
  authorizedAt: number;
  rooms: CollabConnectionRoom[];
}

export interface CollabConnectionsDynamoClient {
  queryPages(input: QueryCommandInput): AsyncIterable<QueryCommandOutput>;
  batchWrite(input: BatchWriteCommandInput): Promise<BatchWriteCommandOutput>;
  delete?(input: DeleteCommandInput): Promise<unknown>;
}

export interface CollabConnectionRecord {
  clientId: string;
  docKey: string;
  sub: string;
  mode: "r" | "rw";
  jti: string;
  ttl: number;
  authorizedAt: number;
}

export const COLLAB_CONNECTIONS_BY_SUB_INDEX = "bySub";
export const COLLAB_CONNECTIONS_BY_DOC_KEY_INDEX = "byDocKey";

type WriteRequest = NonNullable<
  BatchWriteCommandInput["RequestItems"]
>[string][number];

const BATCH_WRITE_SIZE = 25;
const MAX_UNPROCESSED_RETRIES = 5;

export class CollabConnectionsStore {
  constructor(
    private readonly tableName: string,
    private readonly client: CollabConnectionsDynamoClient,
    private readonly wait: (milliseconds: number) => Promise<void> = (
      milliseconds,
    ) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  ) {
    if (!tableName) {
      throw new Error("CollabConnectionsStore requires a table name");
    }
  }

  async syncClient(input: CollabConnectionSyncInput): Promise<void> {
    this.validateInput(input);
    const existing = await this.getClientRecords(input.clientId);
    const roomsByDocKey = new Map(
      input.rooms.map((room) => [room.docKey, room]),
    );
    const writes: WriteRequest[] = [];
    const sameTicket = existing.some((record) => record.jti === input.jti);

    for (const record of existing) {
      if (!sameTicket || record.jti !== input.jti) {
        const room = roomsByDocKey.get(record.docKey);
        if (room) {
          writes.push({
            PutRequest: {
              Item: this.toRecord(input, room),
            },
          });
          roomsByDocKey.delete(room.docKey);
        } else {
          writes.push({
            DeleteRequest: {
              Key: { clientId: input.clientId, docKey: record.docKey },
            },
          });
        }
        continue;
      }

      const room = roomsByDocKey.get(record.docKey);
      const mode =
        room?.mode === "rw" || record.mode === "rw" ? "rw" : "r";
      const updatedRecord = this.toRecord(input, {
        docKey: record.docKey,
        mode,
      });

      // Always rewrite so authorizedAt identifies the newest session for this
      // client ID; stale presence events compare against it.
      writes.push({
        PutRequest: {
          Item: updatedRecord,
        },
      });
      roomsByDocKey.delete(record.docKey);
    }

    for (const room of roomsByDocKey.values()) {
      writes.push({
        PutRequest: {
          Item: this.toRecord(input, room),
        },
      });
    }

    for (let index = 0; index < writes.length; index += BATCH_WRITE_SIZE) {
      await this.writeBatch(writes.slice(index, index + BATCH_WRITE_SIZE));
    }
  }

  private validateInput(input: CollabConnectionSyncInput): void {
    if (
      !input.clientId ||
      !input.sub ||
      !input.jti ||
      !Number.isSafeInteger(input.expiresAt) ||
      input.expiresAt <= 0 ||
      !Number.isSafeInteger(input.authorizedAt) ||
      input.authorizedAt <= 0
    ) {
      throw new Error("Invalid collaboration connection registry input");
    }

    const docKeys = new Set<string>();
    for (const room of input.rooms) {
      if (!room.docKey || (room.mode !== "r" && room.mode !== "rw")) {
        throw new Error("Invalid room in collaboration connection registry");
      }
      if (docKeys.has(room.docKey)) {
        throw new Error("Duplicate room in collaboration connection registry");
      }
      docKeys.add(room.docKey);
    }
  }

  private toRecord(
    input: CollabConnectionSyncInput,
    room: CollabConnectionRoom,
  ): CollabConnectionRecord {
    return {
      clientId: input.clientId,
      docKey: room.docKey,
      sub: input.sub,
      mode: room.mode,
      jti: input.jti,
      ttl: input.expiresAt,
      authorizedAt: input.authorizedAt,
    };
  }

  /**
   * Deletes a client's rows after an IoT disconnect, keeping any row that a
   * newer session (authorized after the disconnect) has already rewritten.
   */
  async removeDisconnectedClient(
    clientId: string,
    disconnectedAt: number,
  ): Promise<number> {
    if (!clientId || !Number.isSafeInteger(disconnectedAt)) {
      throw new Error("Invalid collaboration disconnect input");
    }
    const deleteItem = this.client.delete;
    if (!deleteItem) {
      throw new Error("CollabConnectionsStore client does not support deletes");
    }

    let removed = 0;
    for (const record of await this.getClientRecords(clientId)) {
      if (record.authorizedAt > disconnectedAt) {
        continue;
      }
      try {
        await deleteItem.call(this.client, {
          TableName: this.tableName,
          Key: { clientId, docKey: record.docKey },
          ConditionExpression:
            "attribute_not_exists(#authorizedAt) OR #authorizedAt <= :disconnectedAt",
          ExpressionAttributeNames: { "#authorizedAt": "authorizedAt" },
          ExpressionAttributeValues: { ":disconnectedAt": disconnectedAt },
        });
        removed += 1;
      } catch (error) {
        if ((error as { name?: string }).name !== "ConditionalCheckFailedException") {
          throw error;
        }
      }
    }
    return removed;
  }

  listBySub(sub: string): Promise<CollabConnectionRecord[]> {
    return this.queryIndex(COLLAB_CONNECTIONS_BY_SUB_INDEX, "sub", sub);
  }

  listByDocKey(docKey: string): Promise<CollabConnectionRecord[]> {
    return this.queryIndex(COLLAB_CONNECTIONS_BY_DOC_KEY_INDEX, "docKey", docKey);
  }

  private async queryIndex(
    indexName: string,
    attribute: "sub" | "docKey",
    value: string,
  ): Promise<CollabConnectionRecord[]> {
    if (!value) {
      throw new Error(`A ${attribute} is required to look up connections`);
    }
    const records: CollabConnectionRecord[] = [];
    for await (const page of this.client.queryPages({
      TableName: this.tableName,
      IndexName: indexName,
      KeyConditionExpression: "#key = :value",
      ExpressionAttributeNames: { "#key": attribute },
      ExpressionAttributeValues: { ":value": value },
    })) {
      for (const item of page.Items ?? []) {
        records.push(this.parseRecord(item));
      }
    }
    return records;
  }

  private parseRecord(item: Record<string, unknown>): CollabConnectionRecord {
    if (
      typeof item.clientId !== "string" ||
      typeof item.docKey !== "string" ||
      typeof item.sub !== "string" ||
      (item.mode !== "r" && item.mode !== "rw") ||
      typeof item.jti !== "string" ||
      typeof item.ttl !== "number" ||
      !Number.isSafeInteger(item.ttl) ||
      (item.authorizedAt !== undefined &&
        (typeof item.authorizedAt !== "number" ||
          !Number.isSafeInteger(item.authorizedAt)))
    ) {
      throw new Error("Invalid record in CollabConnections table");
    }
    return {
      clientId: item.clientId,
      docKey: item.docKey,
      sub: item.sub,
      mode: item.mode,
      jti: item.jti,
      ttl: item.ttl,
      authorizedAt: (item.authorizedAt as number | undefined) ?? 0,
    };
  }

  private async getClientRecords(
    clientId: string,
  ): Promise<CollabConnectionRecord[]> {
    const records: CollabConnectionRecord[] = [];

    for await (const page of this.client.queryPages({
      TableName: this.tableName,
      KeyConditionExpression: "#clientId = :clientId",
      ExpressionAttributeNames: { "#clientId": "clientId" },
      ExpressionAttributeValues: { ":clientId": clientId },
      ConsistentRead: true,
    })) {
      for (const item of page.Items ?? []) {
        const record = this.parseRecord(item);
        if (record.clientId !== clientId) {
          throw new Error("Invalid record in CollabConnections table");
        }
        records.push(record);
      }
    }

    return records;
  }

  private async writeBatch(writes: WriteRequest[]): Promise<void> {
    let pending = writes;

    for (let retry = 0; pending.length > 0; retry += 1) {
      const result = await this.client.batchWrite({
        RequestItems: { [this.tableName]: pending },
      });
      pending = result.UnprocessedItems?.[this.tableName] ?? [];
      if (pending.length === 0) {
        return;
      }
      if (retry >= MAX_UNPROCESSED_RETRIES) {
        throw new Error(
          `CollabConnections batch write left ${pending.length} unprocessed items`,
        );
      }
      await this.wait(25 * 2 ** retry);
    }
  }
}
