import { createSign, createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CollabAccessRepository } from "./collabAccess";
import {
  COLLAB_TICKET_TTL_SECONDS,
  parseCollabTicket,
} from "./collabTicket";
import { openCollabSession } from "./collabSession";

const now = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const repository: CollabAccessRepository = {
  getUnit: async (id) =>
    id === "allowed" ? { owner: "user-1" } : { owner: "another-user" },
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
};

describe("openCollabSession", () => {
  it("drops unauthorized rooms and signs the exact ticket bytes", async () => {
    const result = await openCollabSession(
      {
        clientId: "user-1.tab-1",
        rooms: ["unit:allowed", "unit:denied"],
      },
      { sub: "user-1", liveGroups: ["Admins"] },
      {
        repository,
        groupsForSub: async () => [],
        environment: "sandbox",
        now: () => now,
        createTicketId: () => "ticket-1",
        sign: async (ticket) => {
          const signer = createSign("RSA-SHA256");
          signer.update(ticket, "utf8");
          return signer.sign(privateKey, "base64");
        },
      },
    );

    const claims = parseCollabTicket(result.ticket);
    expect(result.rooms).toEqual([{ docKey: "unit:allowed", mode: "rw" }]);
    expect(claims.rooms).toEqual([
      { docType: "unit", docId: "allowed", mode: "rw" },
    ]);
    expect(result.expiresAt).toBe(now + COLLAB_TICKET_TTL_SECONDS);

    const verifier = createVerify("RSA-SHA256");
    verifier.update(result.ticket, "utf8");
    expect(verifier.verify(publicKey, result.signature, "base64")).toBe(true);

    const tamperedVerifier = createVerify("RSA-SHA256");
    tamperedVerifier.update(`${result.ticket}x`, "utf8");
    expect(tamperedVerifier.verify(publicKey, result.signature, "base64")).toBe(
      false,
    );
  });

  it("rejects a client ID belonging to another subject", async () => {
    await expect(
      openCollabSession(
        { clientId: "another-user.tab-1", rooms: ["unit:allowed"] },
        { sub: "user-1", liveGroups: [] },
        {
          repository,
          groupsForSub: async () => [],
          sign: async () => "c2ln",
          environment: "sandbox",
        },
      ),
    ).rejects.toThrow("bound to the caller");
  });

  it("rejects invalid and duplicate room keys before authorization", async () => {
    const dependencies = {
      repository,
      groupsForSub: async () => [],
      sign: async () => "c2ln",
      environment: "sandbox",
    };

    await expect(
      openCollabSession(
        { clientId: "user-1.tab-1", rooms: ["unit:a:b"] },
        { sub: "user-1", liveGroups: [] },
        dependencies,
      ),
    ).rejects.toThrow("type:id");
    await expect(
      openCollabSession(
        { clientId: "user-1.tab-1", rooms: ["unit:allowed", "unit:allowed"] },
        { sub: "user-1", liveGroups: [] },
        dependencies,
      ),
    ).rejects.toThrow("Duplicate collaboration room");
  });

  it("fails when no requested room is currently authorized", async () => {
    await expect(
      openCollabSession(
        { clientId: "user-1.tab-1", rooms: ["unit:denied"] },
        { sub: "user-1", liveGroups: [] },
        {
          repository,
          groupsForSub: async () => [],
          sign: async () => "c2ln",
          environment: "sandbox",
        },
      ),
    ).rejects.toThrow("not authorized");
  });
});
