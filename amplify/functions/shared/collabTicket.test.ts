import { describe, expect, it } from "vitest";
import {
  COLLAB_TICKET_TTL_SECONDS,
  encodeCollabTicket,
  narrowCollabAccessMode,
  parseCollabTicket,
  validateCollabTicket,
  type CollabTicketClaims,
} from "./collabTicket";

const claims: CollabTicketClaims = {
  env: "sandbox",
  sub: "user-123",
  clientId: "user-123.tab-456",
  issuedAt: 1_800_000_000,
  expiresAt: 1_800_000_000 + COLLAB_TICKET_TTL_SECONDS,
  jti: "ticket-789",
  rooms: [
    { docType: "unit", docId: "unit-1", mode: "rw" },
    { docType: "chat", docId: "section.class-1", mode: "r" },
  ],
};

describe("collaboration tickets", () => {
  it("encodes and parses the URL-safe signed ticket format", () => {
    const ticket = encodeCollabTicket(claims);

    expect(ticket).toBe(
      "v1~sandbox~user-123~user-123.tab-456~1800000000~1800000900~ticket-789~unit:unit-1:rw,chat:section.class-1:r",
    );
    expect(parseCollabTicket(ticket)).toEqual(claims);
  });

  it("validates the environment, client binding, and ticket lifetime", () => {
    const ticket = encodeCollabTicket(claims);

    expect(
      validateCollabTicket(ticket, {
        env: "sandbox",
        clientId: "user-123.tab-456",
        now: claims.issuedAt + 1,
      }),
    ).toEqual(claims);
    expect(() =>
      validateCollabTicket(ticket, {
        env: "production",
        clientId: claims.clientId,
        now: claims.issuedAt + 1,
      }),
    ).toThrow("different environment");
    expect(() =>
      validateCollabTicket(ticket, {
        env: "sandbox",
        clientId: "user-123.other-tab",
        now: claims.issuedAt + 1,
      }),
    ).toThrow("different client ID");
    expect(() =>
      validateCollabTicket(ticket, {
        env: "sandbox",
        clientId: claims.clientId,
        now: claims.expiresAt,
      }),
    ).toThrow("expired");
  });

  it("accepts collaboration tickets for document projections", () => {
    const projectionClaims: CollabTicketClaims = {
      ...claims,
      rooms: [
        { docType: "document", docId: "document-1", mode: "rw" },
        { docType: "parsedContent", docId: "parsed-content-1", mode: "r" },
      ],
    };

    expect(parseCollabTicket(encodeCollabTicket(projectionClaims))).toEqual(
      projectionClaims,
    );
  });

  it("rejects malformed, duplicate, or delimiter-injected room claims", () => {
    expect(() =>
      encodeCollabTicket({
        ...claims,
        rooms: [
          { docType: "unit", docId: "unit-1", mode: "rw" },
          { docType: "unit", docId: "unit-1", mode: "r" },
        ],
      }),
    ).toThrow("Duplicate collaboration room");
    expect(() =>
      encodeCollabTicket({
        ...claims,
        rooms: [{ docType: "unit", docId: "unit:other", mode: "rw" }],
      }),
    ).toThrow("Document ID contains characters");
    expect(() => parseCollabTicket("v1~sandbox~user~user.tab~1~2~jti~unit:x:rw~extra"))
      .toThrow("Invalid collaboration ticket format");
  });

  it("rejects client IDs longer than the AWS IoT Core limit", () => {
    expect(() =>
      encodeCollabTicket({
        ...claims,
        clientId: `user-123.${"a".repeat(120)}`,
      }),
    ).toThrow("cannot exceed 128 characters");
  });

  it("never widens live permissions beyond the signed ticket mode", () => {
    expect(narrowCollabAccessMode("rw", "rw")).toBe("rw");
    expect(narrowCollabAccessMode("rw", "r")).toBe("r");
    expect(narrowCollabAccessMode("r", "rw")).toBe("r");
    expect(narrowCollabAccessMode("rw", null)).toBeNull();
  });
});
