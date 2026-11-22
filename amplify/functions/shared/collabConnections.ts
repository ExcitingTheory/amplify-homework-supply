import type {
  QueryCommandInput,
  QueryCommandOutput,
  TransactWriteCommandInput,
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
  transactWrite(input: TransactWriteCommandInput): Promise<unknown>;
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

type TransactionItem = NonNullable<
  TransactWriteCommandInput["TransactItems"]
>[number];

const TRANSACTION_CONNECTION_LIMIT = 33;

function lookupKeyForSub(sub: string): string {
  return JSON.stringify(["sub", sub]);
}

function lookupKeyForDocKey(docKey: string): string {
  return JSON.stringify(["docKey", docKey]);
}

function connectionKey(clientId: string, docKey: string): string {
  return JSON.stringify([clientId, docKey]);
}

export class CollabConnectionsStore {
  constructor(
    private readonly tableName: string,
    private readonly lookupTableName: string,
    private readonly client: CollabConnectionsDynamoClient,
  ) {
    if (!tableName) {
      throw new Error("CollabConnectionsStore requires a table name");
    }
    if (!lookupTableName) {
      throw new Error("CollabConnectionsStore requires a lookup table name");
    }
  }

  async syncClient(input: CollabConnectionSyncInput): Promise<void> {
    this.validateInput(input);
    const existing = await this.getClientRecords(input.clientId);
    const roomsByDocKey = new Map(
      input.rooms.map((room) => [room.docKey, room]),
    );
    const mutations: TransactionItem[][] = [];
    const sameTicket = existing.some((record) => record.jti === input.jti);

    for (const record of existing) {
      if (!sameTicket || record.jti !== input.jti) {
        const room = roomsByDocKey.get(record.docKey);
        if (room) {
          mutations.push(this.putRecord(this.toRecord(input, room)));
          roomsByDocKey.delete(room.docKey);
        } else {
          mutations.push(this.deleteRecord(record));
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
      mutations.push(this.putRecord(updatedRecord));
      roomsByDocKey.delete(record.docKey);
    }

    for (const room of roomsByDocKey.values()) {
      mutations.push(this.putRecord(this.toRecord(input, room)));
    }

    for (
      let index = 0;
      index < mutations.length;
      index += TRANSACTION_CONNECTION_LIMIT
    ) {
      await this.client.transactWrite({
        TransactItems: mutations
          .slice(index, index + TRANSACTION_CONNECTION_LIMIT)
          .flat(),
      });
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

  private putRecord(record: CollabConnectionRecord): TransactionItem[] {
    const key = connectionKey(record.clientId, record.docKey);
    return [
      {
        Put: {
          TableName: this.tableName,
          Item: record,
        },
      },
      {
        Put: {
          TableName: this.lookupTableName,
          Item: {
            ...record,
            lookupKey: lookupKeyForSub(record.sub),
            connectionKey: key,
          },
        },
      },
      {
        Put: {
          TableName: this.lookupTableName,
          Item: {
            ...record,
            lookupKey: lookupKeyForDocKey(record.docKey),
            connectionKey: key,
          },
        },
      },
    ];
  }

  private deleteRecord(record: CollabConnectionRecord): TransactionItem[] {
    const key = connectionKey(record.clientId, record.docKey);
    return [
      {
        Delete: {
          TableName: this.tableName,
          Key: { clientId: record.clientId, docKey: record.docKey },
        },
      },
      {
        Delete: {
          TableName: this.lookupTableName,
          Key: {
            lookupKey: lookupKeyForSub(record.sub),
            connectionKey: key,
          },
        },
      },
      {
        Delete: {
          TableName: this.lookupTableName,
          Key: {
            lookupKey: lookupKeyForDocKey(record.docKey),
            connectionKey: key,
          },
        },
      },
    ];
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
    let removed = 0;
    for (const record of await this.getClientRecords(clientId)) {
      if (record.authorizedAt > disconnectedAt) {
        continue;
      }
      try {
        const [canonicalDelete, ...lookupDeletes] = this.deleteRecord(record);
        if (!canonicalDelete?.Delete) {
          throw new Error("Missing canonical collaboration connection deletion");
        }
        await this.client.transactWrite({
          TransactItems: [
            {
              Delete: {
                ...canonicalDelete.Delete,
                ConditionExpression:
                  "attribute_not_exists(#authorizedAt) OR #authorizedAt <= :disconnectedAt",
                ExpressionAttributeNames: { "#authorizedAt": "authorizedAt" },
                ExpressionAttributeValues: { ":disconnectedAt": disconnectedAt },
              },
            },
            ...lookupDeletes,
          ],
        });
        removed += 1;
      } catch (error) {
        if ((error as { name?: string }).name !== "TransactionCanceledException") {
          throw error;
        }
        const latest = (await this.getClientRecords(clientId)).find(
          (current) => current.docKey === record.docKey,
        );
        if (!latest || latest.authorizedAt > disconnectedAt) continue;
        throw error;
      }
    }
    return removed;
  }

  listBySub(sub: string): Promise<CollabConnectionRecord[]> {
    return this.queryLookup(lookupKeyForSub(sub), "sub", sub);
  }

  listByDocKey(docKey: string): Promise<CollabConnectionRecord[]> {
    return this.queryLookup(lookupKeyForDocKey(docKey), "docKey", docKey);
  }

  private async queryLookup(
    lookupKey: string,
    attribute: "sub" | "docKey",
    value: string,
  ): Promise<CollabConnectionRecord[]> {
    if (!value) {
      throw new Error(`A ${attribute} is required to look up connections`);
    }
    const records: CollabConnectionRecord[] = [];
    for await (const page of this.client.queryPages({
      TableName: this.lookupTableName,
      KeyConditionExpression: "#lookupKey = :lookupKey",
      ExpressionAttributeNames: { "#lookupKey": "lookupKey" },
      ExpressionAttributeValues: { ":lookupKey": lookupKey },
      ConsistentRead: true,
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
}
