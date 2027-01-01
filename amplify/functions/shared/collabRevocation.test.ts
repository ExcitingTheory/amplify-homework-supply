import { describe, expect, it } from "vitest";
import { decodeCollabFrame } from "../../../src/yjs/mqttCodec";
import type { CollabAccessRepository } from "./collabAccess";
import type { CollabConnectionRecord } from "./collabConnections";
import {
  docKeysForCollabStreamChange,
  revokeCollabAccess,
  type CollabRevocationDependencies,
} from "./collabRevocation";

function connection(
  clientId: string,
  docKey: string,
  mode: "r" | "rw",
  sub = "learner",
): CollabConnectionRecord {
  return { clientId, docKey, sub, mode, jti: "j", ttl: 1, authorizedAt: 1 };
}

function setup(options: {
  records: CollabConnectionRecord[];
  readableGroups?: string[];
  writableGroups?: string[];
  groups: string[];
  publishError?: Error;
  deleteError?: Error;
}) {
  const calls: string[] = [];
  const repository = {
    getUnit: async () => ({
      owner: "teacher",
      readableGroups: options.readableGroups ?? [],
      writableGroups: options.writableGroups ?? [],
    }),
    listCollaboratorsForUnit: async () => [],
  } as unknown as CollabAccessRepository;
  const dependencies: CollabRevocationDependencies = {
    connections: {
      listBySub: async (sub) => options.records.filter((record) => record.sub === sub),
      listByDocKey: async (docKey) =>
        options.records.filter((record) => record.docKey === docKey),
    },
    repository,
    groupsForSub: async () => options.groups,
    publish: async (topic, payload) => {
      const frame = decodeCollabFrame(payload);
      calls.push(
        `publish ${topic} ${frame.type === "control" && frame.message.kind === "revoked" ? frame.message.docKey : "?"}`,
      );
      if (options.publishError) throw options.publishError;
    },
    deleteConnection: async (clientId) => {
      calls.push(`delete ${clientId}`);
      if (options.deleteError) throw options.deleteError;
    },
    environment: "env",
  };
  return { calls, dependencies };
}

describe("revokeCollabAccess", () => {
  it("publishes revoked before force-disconnecting a removed group member", async () => {
    const { calls, dependencies } = setup({
      records: [connection("learner.tab", "unit:u1", "rw")],
      writableGroups: ["section-1-learners"],
      groups: [],
    });

    const result = await revokeCollabAccess({ subs: ["learner"] }, dependencies);

    expect(result.revoked).toEqual([{ clientId: "learner.tab", docKeys: ["unit:u1"] }]);
    expect(calls).toEqual(["publish hs/env/c/learner.tab/i unit:u1", "delete learner.tab"]);
  });

  it("attempts disconnection when publishing the revocation notification fails", async () => {
    const { calls, dependencies } = setup({
      records: [connection("learner.tab", "unit:u1", "rw")],
      writableGroups: ["section-1-learners"],
      groups: [],
      publishError: new Error("publish failed"),
    });

    await expect(
      revokeCollabAccess({ subs: ["learner"] }, dependencies),
    ).rejects.toMatchObject({
      message: "Collaboration access revocation failed",
      errors: [
        {
          message: "Failed to publish revocation for learner.tab/unit:u1",
        },
      ],
    });
    expect(calls).toEqual([
      "publish hs/env/c/learner.tab/i unit:u1",
      "delete learner.tab",
    ]);
  });

  it("treats a read-write to read-only downgrade as a revocation", async () => {
    const { calls, dependencies } = setup({
      records: [connection("assistant.tab", "unit:u1", "rw", "assistant")],
      readableGroups: ["section-1-instructors"],
      groups: ["section-1-instructors"],
    });

    await revokeCollabAccess({ docKeys: ["unit:u1"] }, dependencies);

    expect(calls).toEqual([
      "publish hs/env/c/assistant.tab/i unit:u1",
      "delete assistant.tab",
    ]);
  });

  it("leaves connections that are still authorized untouched", async () => {
    const { calls, dependencies } = setup({
      records: [connection("assistant.tab", "unit:u1", "r", "assistant")],
      readableGroups: ["section-1-instructors"],
      groups: ["section-1-instructors"],
    });

    const result = await revokeCollabAccess({ subs: ["assistant"] }, dependencies);

    expect(result).toEqual({ checked: 1, revoked: [] });
    expect(calls).toEqual([]);
  });

  it("disconnects a reviewer whose grade authorization was removed", async () => {
    const { calls, dependencies } = setup({
      records: [connection("learner.tab", "review:room-1", "rw")],
      groups: [],
    });
    dependencies.repository.getHomeworkRoom = async () => ({
      gradeId: "grade-1", ownerId: "owner", invitedUserIds: ["learner"], status: "OPEN",
    });
    dependencies.repository.getGrade = async () => ({
      reviewRoomId: "room-1", reviewerIds: [],
    });
    await revokeCollabAccess({ docKeys: ["review:room-1"] }, dependencies);
    expect(calls).toEqual([
      "publish hs/env/c/learner.tab/i review:room-1",
      "delete learner.tab",
    ]);
  });

  it("disconnects a learner reading a unit's live document", async () => {
    const { calls, dependencies } = setup({
      records: [connection("learner.tab", "unit:u1", "r")],
      readableGroups: ["section-1-instructors", "section-1-learners"],
      groups: ["section-1-learners"],
    });

    await revokeCollabAccess({ subs: ["learner"] }, dependencies);

    expect(calls).toEqual(["publish hs/env/c/learner.tab/i unit:u1", "delete learner.tab"]);
  });

  it("force-revokes all rooms for a disabled user", async () => {
    const { calls, dependencies } = setup({
      records: [connection("learner.tab", "unit:u1", "rw")],
      writableGroups: ["section-1-learners"],
      groups: ["section-1-learners"],
    });

    await revokeCollabAccess(
      { subs: ["learner"], forceSubs: ["learner"] },
      dependencies,
    );

    expect(calls).toEqual(["publish hs/env/c/learner.tab/i unit:u1", "delete learner.tab"]);
  });

  it("rejects force-revocation subjects that were not queried", async () => {
    const { dependencies } = setup({
      records: [],
      groups: [],
    });

    await expect(
      revokeCollabAccess({ forceSubs: ["learner"] }, dependencies),
    ).rejects.toThrow("forceSubs must be included in subs");
  });
});

describe("docKeysForCollabStreamChange", () => {
  const linked = async (unitId: string) => [`word:w-of-${unitId}`];

  it("maps a unit group change to the unit and its linked documents", async () => {
    await expect(
      docKeysForCollabStreamChange(
        {
          kind: "unit",
          eventName: "MODIFY",
          oldImage: { id: "u1", writableGroups: ["g"] },
          newImage: { id: "u1", writableGroups: [] },
        },
        linked,
      ),
    ).resolves.toEqual(["unit:u1", "word:w-of-u1"]);
  });

  it("ignores inserts and changes to fields that do not affect access", async () => {
    await expect(
      docKeysForCollabStreamChange(
        {
          kind: "unit",
          eventName: "MODIFY",
          oldImage: { id: "u1", name: "a" },
          newImage: { id: "u1", name: "b" },
        },
        linked,
      ),
    ).resolves.toEqual([]);
    await expect(
      docKeysForCollabStreamChange(
        { kind: "grade", eventName: "INSERT", newImage: { id: "g1" } },
        linked,
      ),
    ).resolves.toEqual([]);
  });

  it("maps join-row and room deletions to the affected documents", async () => {
    await expect(
      docKeysForCollabStreamChange(
        { kind: "unitWord", eventName: "REMOVE", oldImage: { unitID: "u1", wordID: "w1" } },
        linked,
      ),
    ).resolves.toEqual(["word:w1"]);
    await expect(
      docKeysForCollabStreamChange(
        { kind: "squad", eventName: "REMOVE", oldImage: { id: "s1" } },
        linked,
      ),
    ).resolves.toEqual(["chat:squad.s1"]);
  });

  it("rechecks review sessions when grade reviewer access or the linked room changes", async () => {
    await expect(docKeysForCollabStreamChange({
      kind: "grade",
      eventName: "MODIFY",
      oldImage: { id: "g1", reviewRoomId: "old", reviewerIds: ["peer"] },
      newImage: { id: "g1", reviewRoomId: "new", reviewerIds: [] },
    }, linked)).resolves.toEqual(["workbook:g1", "review:old", "review:new"]);
    await expect(docKeysForCollabStreamChange({
      kind: "grade",
      eventName: "REMOVE",
      oldImage: { id: "g1", reviewRoomId: "old", reviewerIds: ["peer"] },
    }, linked)).resolves.toEqual(["workbook:g1", "review:old"]);
  });
});
