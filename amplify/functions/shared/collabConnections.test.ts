import { describe, expect, it } from "vitest";
import type {
  QueryCommandInput,
  QueryCommandOutput,
  TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import {
  CollabConnectionsStore,
  type CollabConnectionsDynamoClient,
} from "./collabConnections";

class InMemoryConnectionsClient implements CollabConnectionsDynamoClient {
  records = new Map<string, Record<string, string | number>>();
  lookupRecords = new Map<string, Record<string, string | number>>();
  transactions: TransactWriteCommandInput[] = [];
  queries: QueryCommandInput[] = [];

  async *queryPages(
    input: QueryCommandInput,
  ): AsyncGenerator<QueryCommandOutput> {
    this.queries.push(input);
    const clientId = input.ExpressionAttributeValues?.[":clientId"];
    const lookupKey = input.ExpressionAttributeValues?.[":lookupKey"];
    yield {
      $metadata: {},
      Items:
        input.TableName === "connections"
          ? [...this.records.values()].filter(
              (record) => record.clientId === clientId,
            )
          : [...this.lookupRecords.values()].filter(
              (record) => record.lookupKey === lookupKey,
            ),
    };
  }

  async transactWrite(input: TransactWriteCommandInput): Promise<void> {
    this.transactions.push(input);
    const items = input.TransactItems ?? [];
    for (const item of items) {
      if (!item.Delete || item.Delete.TableName !== "connections") continue;
      const { clientId, docKey } = item.Delete.Key as {
        clientId: string;
        docKey: string;
      };
      const record = this.records.get(`${clientId}/${docKey}`);
      const limit = item.Delete.ExpressionAttributeValues?.[
        ":disconnectedAt"
      ] as number | undefined;
      if (
        limit !== undefined &&
        record &&
        typeof record.authorizedAt === "number" &&
        record.authorizedAt > limit
      ) {
        throw Object.assign(new Error("transaction cancelled"), {
          name: "TransactionCanceledException",
        });
      }
    }

    for (const item of items) {
      if (item.Put) {
        const record = item.Put.Item as Record<string, string | number>;
        if (item.Put.TableName === "connections") {
          this.records.set(`${record.clientId}/${record.docKey}`, record);
        } else {
          this.lookupRecords.set(
            `${record.lookupKey}/${record.connectionKey}`,
            record,
          );
        }
      } else if (item.Delete) {
        const key = item.Delete.Key as Record<string, string>;
        if (item.Delete.TableName === "connections") {
          this.records.delete(`${key.clientId}/${key.docKey}`);
        } else {
          this.lookupRecords.delete(`${key.lookupKey}/${key.connectionKey}`);
        }
      }
    }
  }
}

describe("CollabConnectionsStore", () => {
  it("reconciles persisted rooms to the currently authorized set", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);

    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: [
        { docKey: "unit:one", mode: "rw" },
        { docKey: "unit:two", mode: "r" },
      ],
    });
    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-2",
      expiresAt: 1_800_001_000,
      authorizedAt: 1_800_000_100_000,
      rooms: [{ docKey: "unit:two", mode: "rw" }],
    });

    expect([...client.records.values()]).toEqual([
      {
        clientId: "tab-1",
        docKey: "unit:two",
        sub: "user-1",
        mode: "rw",
        jti: "ticket-2",
        ttl: 1_800_001_000,
        authorizedAt: 1_800_000_100_000,
      },
    ]);
  });

  it("preserves same-ticket rooms until a replacement ticket connects", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);

    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: [
        { docKey: "unit:one", mode: "rw" },
        { docKey: "unit:two", mode: "r" },
      ],
    });
    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: [{ docKey: "unit:one", mode: "r" }],
    });

    expect(
      [...client.records.values()].map(({ docKey, mode }) => ({
        docKey,
        mode,
      })),
    ).toEqual([
      { docKey: "unit:one", mode: "rw" },
      { docKey: "unit:two", mode: "r" },
    ]);
  });

  it("chunks transactions within DynamoDB's 100-item limit", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);

    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: Array.from({ length: 60 }, (_, index) => ({
        docKey: `unit:${index}`,
        mode: "rw" as const,
      })),
    });

    expect(
      client.transactions.map((transaction) => transaction.TransactItems?.length),
    ).toEqual([99, 81]);
  });

  it("writes canonical and lookup records in the same transaction", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);

    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: [{ docKey: "unit:one", mode: "rw" }],
    });

    expect(client.transactions).toHaveLength(1);
    expect(client.transactions[0].TransactItems).toHaveLength(3);
    expect(client.records.has("tab-1/unit:one")).toBe(true);
    expect(client.lookupRecords.size).toBe(2);
  });

  it("uses strongly consistent lookup reads for subject and document revocation", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);
    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: [{ docKey: "unit:one", mode: "rw" }],
    });

    await expect(store.listBySub("user-1")).resolves.toMatchObject([
      { clientId: "tab-1", docKey: "unit:one", sub: "user-1" },
    ]);
    await expect(store.listByDocKey("unit:one")).resolves.toMatchObject([
      { clientId: "tab-1", docKey: "unit:one", sub: "user-1" },
    ]);

    const lookupQueries = client.queries.filter(
      (query) => query.TableName === "lookups",
    );
    expect(lookupQueries).toHaveLength(2);
    expect(lookupQueries.every((query) => query.ConsistentRead === true)).toBe(
      true,
    );
  });

  it("rejects duplicate room keys before writing", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);

    await expect(
      store.syncClient({
        clientId: "tab-1",
        sub: "user-1",
        jti: "ticket-1",
        expiresAt: 1_800_000_900,
        authorizedAt: 1_800_000_000_000,
        rooms: [
          { docKey: "unit:one", mode: "r" },
          { docKey: "unit:one", mode: "rw" },
        ],
      }),
    ).rejects.toThrow("Duplicate room");
    expect(client.transactions).toHaveLength(0);
  });

  it("refreshes authorizedAt when the same ticket reconnects", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);
    const input = {
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      rooms: [{ docKey: "unit:one", mode: "rw" as const }],
    };

    await store.syncClient({ ...input, authorizedAt: 1_000 });
    await store.syncClient({ ...input, authorizedAt: 2_000 });

    expect(client.records.get("tab-1/unit:one")?.authorizedAt).toBe(2_000);
  });

  it("removes rows for a disconnect but keeps rows from a newer session", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", "lookups", client);
    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 5_000,
      rooms: [{ docKey: "unit:one", mode: "rw" }],
    });

    await expect(store.removeDisconnectedClient("tab-1", 4_999)).resolves.toBe(0);
    expect(client.records.has("tab-1/unit:one")).toBe(true);

    await expect(store.removeDisconnectedClient("tab-1", 5_000)).resolves.toBe(1);
    expect(client.records.size).toBe(0);
    expect(client.lookupRecords.size).toBe(0);
  });
});
