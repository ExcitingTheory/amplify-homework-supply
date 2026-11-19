import { describe, expect, it } from "vitest";
import type {
  BatchWriteCommandInput,
  BatchWriteCommandOutput,
  DeleteCommandInput,
  QueryCommandInput,
  QueryCommandOutput,
} from "@aws-sdk/lib-dynamodb";
import {
  CollabConnectionsStore,
  type CollabConnectionsDynamoClient,
} from "./collabConnections";

class InMemoryConnectionsClient implements CollabConnectionsDynamoClient {
  records = new Map<string, Record<string, string | number>>();
  batches: BatchWriteCommandInput[] = [];
  returnUnprocessedOnce = false;

  async *queryPages(
    input: QueryCommandInput,
  ): AsyncGenerator<QueryCommandOutput> {
    const clientId = input.ExpressionAttributeValues?.[":clientId"];
    yield {
      $metadata: {},
      Items: [...this.records.values()].filter(
        (record) => record.clientId === clientId,
      ),
    };
  }

  batchWrite(
    input: BatchWriteCommandInput,
  ): Promise<BatchWriteCommandOutput> {
    this.batches.push(input);
    if (this.returnUnprocessedOnce) {
      this.returnUnprocessedOnce = false;
      return Promise.resolve({
        $metadata: {},
        UnprocessedItems: input.RequestItems,
      });
    }

    const writtenKeys = new Set<string>();
    for (const request of input.RequestItems?.connections ?? []) {
      const keyRecord = request.PutRequest
        ? request.PutRequest.Item
        : request.DeleteRequest?.Key;
      if (!keyRecord) {
        throw new Error("Expected a put or delete request");
      }
      const key = `${keyRecord.clientId}/${keyRecord.docKey}`;
      if (writtenKeys.has(key)) {
        throw new Error("Duplicate item key in batch write");
      }
      writtenKeys.add(key);

      if (request.PutRequest) {
        const record = request.PutRequest.Item as Record<
          string,
          string | number
        >;
        this.records.set(`${record.clientId}/${record.docKey}`, record);
      } else if (request.DeleteRequest) {
        const key = request.DeleteRequest.Key as {
          clientId: string;
          docKey: string;
        };
        this.records.delete(`${key.clientId}/${key.docKey}`);
      }
    }
    return Promise.resolve({ $metadata: {} });
  }

  async delete(input: DeleteCommandInput): Promise<void> {
    const { clientId, docKey } = input.Key as { clientId: string; docKey: string };
    const key = `${clientId}/${docKey}`;
    const record = this.records.get(key);
    const limit = input.ExpressionAttributeValues?.[":disconnectedAt"] as number;
    if (record && typeof record.authorizedAt === "number" && record.authorizedAt > limit) {
      throw Object.assign(new Error("condition"), {
        name: "ConditionalCheckFailedException",
      });
    }
    this.records.delete(key);
  }
}

describe("CollabConnectionsStore", () => {
  it("reconciles persisted rooms to the currently authorized set", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", client);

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
    const store = new CollabConnectionsStore("connections", client);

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

  it("chunks writes at DynamoDB's 25-item batch limit", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", client);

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
      client.batches.map((batch) => batch.RequestItems?.connections?.length),
    ).toEqual([25, 25, 10]);
  });

  it("retries unprocessed items before reporting success", async () => {
    const client = new InMemoryConnectionsClient();
    client.returnUnprocessedOnce = true;
    const store = new CollabConnectionsStore(
      "connections",
      client,
      async () => {},
    );

    await store.syncClient({
      clientId: "tab-1",
      sub: "user-1",
      jti: "ticket-1",
      expiresAt: 1_800_000_900,
      authorizedAt: 1_800_000_000_000,
      rooms: [{ docKey: "unit:one", mode: "rw" }],
    });

    expect(client.batches).toHaveLength(2);
    expect(client.records.has("tab-1/unit:one")).toBe(true);
  });

  it("rejects duplicate room keys before writing", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", client);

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
    expect(client.batches).toHaveLength(0);
  });

  it("refreshes authorizedAt when the same ticket reconnects", async () => {
    const client = new InMemoryConnectionsClient();
    const store = new CollabConnectionsStore("connections", client);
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
    const store = new CollabConnectionsStore("connections", client);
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
  });
});
