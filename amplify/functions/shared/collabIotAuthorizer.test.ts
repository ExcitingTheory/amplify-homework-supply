import { describe, expect, it } from "vitest";
import type { CollabAccessRepository } from "./collabAccess";
import {
  COLLAB_TICKET_TTL_SECONDS,
  encodeCollabTicket,
} from "./collabTicket";
import {
  authorizeCollabMqttConnection,
  buildCollabIotPolicyDocuments,
  type CollabIotAuthorizerEvent,
} from "./collabIotAuthorizer";

const now = 1_800_000_000;
const clientId = "user-1.tab-1";
const dependencies = {
  repository: {
    getUnit: async (id) => {
      if (id === "owned") {
        return { owner: "user-1::student" };
      }
      if (id === "readable") {
        return { owner: "another-user", readableGroups: ["learners"] };
      }
      return { owner: "another-user" };
    },
    listCollaboratorsForUnit: async () => [],
    getWord: async () => null,
    getQuestion: async () => null,
    getFile: async () => null,
    getDocument: async () => null,
    getParsedContent: async () => null,
    listUnitIdsForWord: async () => [],
    listUnitIdsForQuestion: async () => [],
    listUnitIdsForFile: async () => [],
    getGrade: async () => null,
    getPracticeSession: async () => null,
    getHomeworkRoom: async () => null,
    getSquad: async () => null,
  } satisfies CollabAccessRepository,
  groupsForSub: async () => ["learners"],
  environment: "sandbox",
  region: "us-west-2",
  accountId: "123456789012",
  now: () => now,
  connectionStore: { syncClient: async () => {} },
};

function createEvent(
  rooms: Array<{
    docType: "unit";
    docId: string;
    mode: "rw" | "r";
  }>,
): CollabIotAuthorizerEvent {
  return {
    token: encodeCollabTicket({
      env: dependencies.environment,
      sub: "user-1",
      clientId,
      issuedAt: now,
      expiresAt: now + COLLAB_TICKET_TTL_SECONDS,
      jti: "ticket-1",
      rooms,
    }),
    signatureVerified: true,
    protocols: ["http", "mqtt"],
    protocolData: { mqtt: { clientId } },
  };
}

describe("authorizeCollabMqttConnection", () => {
  it("rechecks live access and narrows ticket permissions", async () => {
    const response = await authorizeCollabMqttConnection(
      createEvent([
        { docType: "unit", docId: "owned", mode: "rw" },
        { docType: "unit", docId: "readable", mode: "rw" },
        { docType: "unit", docId: "revoked", mode: "rw" },
      ]),
      dependencies,
    );
    const serializedPolicy = JSON.stringify(response.policyDocuments);
    const statements = response.policyDocuments.flatMap(
      (document) => document.Statement,
    );
    const publishResources = statements
      .filter((statement) => statement.Action === "iot:Publish")
      .flatMap((statement) => statement.Resource);
    const receiveResources = statements
      .filter((statement) => statement.Action === "iot:Receive")
      .flatMap((statement) => statement.Resource);

    expect(response.isAuthenticated).toBe(true);
    expect(response.disconnectAfterInSeconds).toBe(
      COLLAB_TICKET_TTL_SECONDS,
    );
    expect(response.principalId).toMatch(/^[a-f0-9]{64}$/);
    expect(serializedPolicy).toContain(
      "topicfilter/hs/sandbox/d/unit/owned/+",
    );
    expect(serializedPolicy).toContain("topic/hs/sandbox/d/unit/owned/u");
    expect(serializedPolicy).toContain("topic/hs/sandbox/d/unit/readable/a");
    expect(serializedPolicy).toContain("topic/hs/sandbox/d/unit/readable/q");
    expect(serializedPolicy).not.toContain("topic/hs/sandbox/d/unit/readable/u");
    expect(serializedPolicy).not.toContain("topic/hs/sandbox/d/unit/revoked");
    expect(publishResources).not.toContain(
      "arn:aws:iot:us-west-2:123456789012:topic/hs/sandbox/d/unit/owned/e",
    );
    expect(receiveResources).toContain(
      "arn:aws:iot:us-west-2:123456789012:topic/hs/sandbox/d/unit/owned/*",
    );
  });

  it("registers ticket rooms before rechecking live access", async () => {
    let registeredRooms: Array<{ docKey: string; mode: "r" | "rw" }> = [];
    const calls: string[] = [];
    await authorizeCollabMqttConnection(
      createEvent([
        { docType: "unit", docId: "owned", mode: "rw" },
        { docType: "unit", docId: "readable", mode: "rw" },
        { docType: "unit", docId: "revoked", mode: "rw" },
      ]),
      {
        ...dependencies,
        groupsForSub: async () => {
          calls.push("access-check");
          return ["learners"];
        },
        connectionStore: {
          syncClient: async (input) => {
            calls.push("registry-sync");
            registeredRooms = input.rooms;
          },
        },
      },
    );

    expect(calls).toEqual(["registry-sync", "access-check"]);
    expect(registeredRooms).toEqual([
      { docKey: "unit:owned", mode: "rw" },
      { docKey: "unit:readable", mode: "rw" },
      { docKey: "unit:revoked", mode: "rw" },
    ]);
  });

  it("records a duplicate ticket identifier while preserving authorization", async () => {
    let registered = false;
    const response = await authorizeCollabMqttConnection(
      createEvent([{ docType: "unit", docId: "owned", mode: "rw" }]),
      {
        ...dependencies,
        recordTicketUse: async () => false,
        connectionStore: {
          syncClient: async () => {
            registered = true;
          },
        },
      },
    );

    expect(response.isAuthenticated).toBe(true);
    expect(registered).toBe(true);
  });

  it("requires an IoT-verified signature and a matching client ID", async () => {
    const event = createEvent([{ docType: "unit", docId: "owned", mode: "rw" }]);
    await expect(
      authorizeCollabMqttConnection(
        { ...event, signatureVerified: false },
        dependencies,
      ),
    ).rejects.toThrow("did not verify");

    await expect(
      authorizeCollabMqttConnection(
        {
          ...event,
          protocolData: { mqtt: { clientId: "another-user.tab-1" } },
        },
        dependencies,
      ),
    ).rejects.toThrow("different client ID");
  });

  it("reads the ticket from the WSS query string and leaves revoked rooms out", async () => {
    const event = createEvent([
      { docType: "unit", docId: "revoked", mode: "rw" },
    ]);
    const queryEvent: CollabIotAuthorizerEvent = {
      ...event,
      token: undefined,
      protocolData: {
        http: {
          queryString: `?hs-ticket=${encodeURIComponent(event.token as string)}`,
        },
        mqtt: { clientId },
      },
    };

    const response = await authorizeCollabMqttConnection(
      queryEvent,
      dependencies,
    );
    const serializedPolicy = JSON.stringify(response.policyDocuments);

    expect(serializedPolicy).toContain("topicfilter/hs/sandbox/c/user-1.tab-1/i");
    expect(serializedPolicy).not.toContain("d/unit/revoked");
  });

  it("keeps every policy document within AWS IoT limits", () => {
    const claims = {
      env: dependencies.environment,
      sub: "user-1",
      clientId,
      issuedAt: now,
      expiresAt: now + COLLAB_TICKET_TTL_SECONDS,
      jti: "ticket-1",
      rooms: Array.from({ length: 20 }, (_, index) => ({
        docType: "unit" as const,
        docId: `room-${index}`,
        mode: "rw" as const,
      })),
    };

    const documents = buildCollabIotPolicyDocuments(claims, claims.rooms, {
      region: dependencies.region,
      accountId: dependencies.accountId,
    });

    expect(documents.length).toBeGreaterThan(1);
    expect(documents.length).toBeLessThanOrEqual(10);
    for (const document of documents) {
      expect(JSON.stringify(document).length).toBeLessThanOrEqual(2048);
    }
  });

  it("rejects tickets too close to expiry for AWS IoT's minimum connection duration", async () => {
    const event = createEvent([{ docType: "unit", docId: "owned", mode: "rw" }]);
    const expiringEvent: CollabIotAuthorizerEvent = {
      ...event,
      token: encodeCollabTicket({
        env: dependencies.environment,
        sub: "user-1",
        clientId,
        issuedAt: now - COLLAB_TICKET_TTL_SECONDS + 299,
        expiresAt: now + 299,
        jti: "ticket-2",
        rooms: [{ docType: "unit", docId: "owned", mode: "rw" }],
      }),
    };

    await expect(
      authorizeCollabMqttConnection(expiringEvent, dependencies),
    ).rejects.toThrow("expires too soon");
  });
});
