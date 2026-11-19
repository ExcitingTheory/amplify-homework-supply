import { describe, expect, it, vi } from "vitest";
import {
  CollabGroupMembershipStore,
  type MembershipDynamoClient,
} from "./groupMembership";

describe("CollabGroupMembershipStore", () => {
  it("writes user and group lookup rows atomically", async () => {
    const transactWrite = vi.fn<MembershipDynamoClient["transactWrite"]>();
    const query = vi.fn<MembershipDynamoClient["query"]>();
    const store = new CollabGroupMembershipStore("membership-table", {
      query,
      transactWrite,
    });

    await store.add("user-sub", "section-class-learners");

    expect(transactWrite).toHaveBeenCalledWith({
      TransactItems: [
        {
          Put: {
            TableName: "membership-table",
            Item: {
              pk: "SUB#user-sub",
              sk: "GROUP#section-class-learners",
              sub: "user-sub",
              group: "section-class-learners",
            },
          },
        },
        {
          Put: {
            TableName: "membership-table",
            Item: {
              pk: "GROUP#section-class-learners",
              sk: "SUB#user-sub",
              sub: "user-sub",
              group: "section-class-learners",
            },
          },
        },
      ],
    });
  });

  it("uses strongly consistent paginated queries for live membership reads", async () => {
    const query = vi
      .fn<MembershipDynamoClient["query"]>()
      .mockResolvedValueOnce({
        Items: [
          {
            pk: "SUB#user-sub",
            sk: "GROUP#section-a-learners",
            sub: "user-sub",
            group: "section-a-learners",
          },
        ],
        LastEvaluatedKey: { pk: "SUB#user-sub", sk: "GROUP#section-a-learners" },
        $metadata: {},
      })
      .mockResolvedValueOnce({
        Items: [
          {
            pk: "SUB#user-sub",
            sk: "GROUP#section-b-instructors",
            sub: "user-sub",
            group: "section-b-instructors",
          },
        ],
        $metadata: {},
      });
    const transactWrite = vi.fn<MembershipDynamoClient["transactWrite"]>();
    const store = new CollabGroupMembershipStore("membership-table", {
      query,
      transactWrite,
    });

    await expect(store.groupsForSub("user-sub")).resolves.toEqual([
      "section-a-learners",
      "section-b-instructors",
    ]);

    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        ConsistentRead: true,
        ExpressionAttributeValues: { ":pk": "SUB#user-sub" },
      }),
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        ConsistentRead: true,
        ExclusiveStartKey: {
          pk: "SUB#user-sub",
          sk: "GROUP#section-a-learners",
        },
      }),
    );
  });

  it("removes both directions when deleting a group", async () => {
    const query = vi.fn<MembershipDynamoClient["query"]>().mockResolvedValue({
      Items: [
        {
          pk: "GROUP#section-class-learners",
          sk: "SUB#user-sub",
          sub: "user-sub",
          group: "section-class-learners",
        },
      ],
      $metadata: {},
    });
    const transactWrite = vi.fn<MembershipDynamoClient["transactWrite"]>();
    const store = new CollabGroupMembershipStore("membership-table", {
      query,
      transactWrite,
    });

    await expect(store.removeGroup("section-class-learners")).resolves.toEqual([
      "user-sub",
    ]);

    expect(transactWrite).toHaveBeenCalledWith({
      TransactItems: [
        {
          Delete: {
            TableName: "membership-table",
            Key: { pk: "SUB#user-sub", sk: "GROUP#section-class-learners" },
          },
        },
        {
          Delete: {
            TableName: "membership-table",
            Key: { pk: "GROUP#section-class-learners", sk: "SUB#user-sub" },
          },
        },
      ],
    });
  });

  it("reconciles membership rows to the authoritative group members", async () => {
    const query = vi.fn<MembershipDynamoClient["query"]>().mockResolvedValue({
      Items: [
        {
          pk: "GROUP#section-class-learners",
          sk: "SUB#user-keep",
          sub: "user-keep",
          group: "section-class-learners",
        },
        {
          pk: "GROUP#section-class-learners",
          sk: "SUB#user-stale",
          sub: "user-stale",
          group: "section-class-learners",
        },
      ],
      $metadata: {},
    });
    const transactWrite = vi.fn<MembershipDynamoClient["transactWrite"]>();
    const store = new CollabGroupMembershipStore("membership-table", {
      query,
      transactWrite,
    });

    await expect(
      store.reconcileGroup("section-class-learners", ["user-keep", "user-new"]),
    ).resolves.toEqual({ added: ["user-new"], removed: ["user-stale"] });

    expect(transactWrite).toHaveBeenNthCalledWith(1, {
      TransactItems: [
        {
          Put: {
            TableName: "membership-table",
            Item: {
              pk: "SUB#user-new",
              sk: "GROUP#section-class-learners",
              sub: "user-new",
              group: "section-class-learners",
            },
          },
        },
        {
          Put: {
            TableName: "membership-table",
            Item: {
              pk: "GROUP#section-class-learners",
              sk: "SUB#user-new",
              sub: "user-new",
              group: "section-class-learners",
            },
          },
        },
      ],
    });
    expect(transactWrite).toHaveBeenNthCalledWith(2, {
      TransactItems: [
        {
          Delete: {
            TableName: "membership-table",
            Key: {
              pk: "SUB#user-stale",
              sk: "GROUP#section-class-learners",
            },
          },
        },
        {
          Delete: {
            TableName: "membership-table",
            Key: {
              pk: "GROUP#section-class-learners",
              sk: "SUB#user-stale",
            },
          },
        },
      ],
    });
  });

  it("keeps reconciliation transactions within DynamoDB's 100-item limit", async () => {
    const query = vi.fn<MembershipDynamoClient["query"]>().mockResolvedValue({
      Items: [],
      $metadata: {},
    });
    const transactWrite = vi.fn<MembershipDynamoClient["transactWrite"]>();
    const store = new CollabGroupMembershipStore("membership-table", {
      query,
      transactWrite,
    });
    const subs = Array.from({ length: 51 }, (_, index) => `user-${index}`);

    await expect(
      store.reconcileGroup("section-class-learners", subs),
    ).resolves.toEqual({ added: subs, removed: [] });

    expect(transactWrite).toHaveBeenCalledTimes(2);
    expect(transactWrite.mock.calls[0][0].TransactItems).toHaveLength(100);
    expect(transactWrite.mock.calls[1][0].TransactItems).toHaveLength(2);
  });

  it("reports successfully removed group members before a later batch fails", async () => {
    const group = "section-class-learners";
    const query = vi.fn<MembershipDynamoClient["query"]>().mockResolvedValue({
      Items: Array.from({ length: 26 }, (_, index) => {
        const sub = `user-${index}`;
        return {
          pk: `GROUP#${group}`,
          sk: `SUB#${sub}`,
          sub,
          group,
        };
      }),
      $metadata: {},
    });
    const failure = new Error("transaction failed");
    const transactWrite = vi
      .fn<MembershipDynamoClient["transactWrite"]>()
      .mockImplementationOnce(async () => {})
      .mockRejectedValueOnce(failure);
    const onBatchRemoved = vi.fn();
    const store = new CollabGroupMembershipStore("membership-table", {
      query,
      transactWrite,
    });

    await expect(
      store.removeGroup(group, onBatchRemoved),
    ).rejects.toBe(failure);
    expect(onBatchRemoved).toHaveBeenCalledTimes(1);
    expect(onBatchRemoved).toHaveBeenCalledWith(
      Array.from({ length: 25 }, (_, index) => `user-${index}`),
    );
  });
});
