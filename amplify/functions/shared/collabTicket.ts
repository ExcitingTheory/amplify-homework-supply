export const COLLAB_TICKET_TTL_SECONDS = 15 * 60;
export const COLLAB_CLIENT_ID_MAX_LENGTH = 128;

const DOC_TYPES = [
  "unit",
  "word",
  "question",
  "file",
  "document",
  "parsedContent",
  "workbook",
  "practice",
  "review",
  "chat",
  "ichat",
] as const;

const SAFE_TOKEN = /^[A-Za-z0-9._-]+$/;
const UNIX_SECONDS = /^(0|[1-9]\d*)$/;

export type CollabDocType = (typeof DOC_TYPES)[number];
export type CollabAccessMode = "rw" | "r";

export interface CollabTicketRoom {
  docType: CollabDocType;
  docId: string;
  mode: CollabAccessMode;
}

export interface CollabDocumentRef {
  docType: CollabDocType;
  docId: string;
}

export interface CollabTicketClaims {
  env: string;
  sub: string;
  clientId: string;
  issuedAt: number;
  expiresAt: number;
  jti: string;
  rooms: CollabTicketRoom[];
}

export interface CollabTicketValidation {
  env: string;
  clientId: string;
  now: number;
}

function assertSafeToken(value: string, label: string): void {
  if (!SAFE_TOKEN.test(value)) {
    throw new Error(`${label} contains characters not allowed in a ticket`);
  }
}

function assertTicketClaims(claims: CollabTicketClaims): void {
  assertSafeToken(claims.env, "Environment");
  assertSafeToken(claims.sub, "Subject");
  assertSafeToken(claims.clientId, "Client ID");
  assertSafeToken(claims.jti, "Ticket ID");
  if (claims.clientId.length > COLLAB_CLIENT_ID_MAX_LENGTH) {
    throw new Error("Client ID cannot exceed 128 characters");
  }

  if (
    !claims.clientId.startsWith(`${claims.sub}.`) ||
    claims.clientId.length === claims.sub.length + 1
  ) {
    throw new Error("Client ID must be bound to the ticket subject");
  }
  if (!Number.isSafeInteger(claims.issuedAt) || claims.issuedAt < 0) {
    throw new Error("Ticket issuedAt must be a non-negative Unix timestamp");
  }
  if (
    !Number.isSafeInteger(claims.expiresAt) ||
    claims.expiresAt !== claims.issuedAt + COLLAB_TICKET_TTL_SECONDS
  ) {
    throw new Error("Ticket expiry must be exactly 15 minutes after issuedAt");
  }
  if (claims.rooms.length === 0) {
    throw new Error("Ticket must contain at least one room");
  }

  const seenRooms = new Set<string>();
  for (const room of claims.rooms) {
    if (!DOC_TYPES.includes(room.docType)) {
      throw new Error(`Unsupported collaboration document type: ${room.docType}`);
    }
    assertSafeToken(room.docId, "Document ID");
    if (room.mode !== "rw" && room.mode !== "r") {
      throw new Error(`Unsupported collaboration access mode: ${room.mode}`);
    }

    const key = `${room.docType}:${room.docId}`;
    if (seenRooms.has(key)) {
      throw new Error(`Duplicate collaboration room: ${key}`);
    }
    seenRooms.add(key);
  }
}

export function parseCollabDocKey(docKey: string): CollabDocumentRef {
  const separator = docKey.indexOf(":");
  if (
    separator <= 0 ||
    separator === docKey.length - 1 ||
    docKey.indexOf(":", separator + 1) !== -1
  ) {
    throw new Error("Collaboration room must use the type:id format");
  }

  const docType = docKey.slice(0, separator);
  const docId = docKey.slice(separator + 1);
  if (!DOC_TYPES.includes(docType as CollabDocType)) {
    throw new Error(`Unsupported collaboration document type: ${docType}`);
  }
  assertSafeToken(docId, "Document ID");

  return { docType: docType as CollabDocType, docId };
}

export function encodeCollabTicket(claims: CollabTicketClaims): string {
  assertTicketClaims(claims);
  const rooms = claims.rooms
    .map(({ docType, docId, mode }) => `${docType}:${docId}:${mode}`)
    .join(",");
  return [
    "v1",
    claims.env,
    claims.sub,
    claims.clientId,
    String(claims.issuedAt),
    String(claims.expiresAt),
    claims.jti,
    rooms,
  ].join("~");
}

export function parseCollabTicket(ticket: string): CollabTicketClaims {
  const parts = ticket.split("~");
  if (parts.length !== 8 || parts[0] !== "v1") {
    throw new Error("Invalid collaboration ticket format");
  }

  const [, env, sub, clientId, issuedAtValue, expiresAtValue, jti, roomsValue] =
    parts;
  if (!UNIX_SECONDS.test(issuedAtValue) || !UNIX_SECONDS.test(expiresAtValue)) {
    throw new Error("Ticket timestamps must be Unix seconds");
  }

  const rooms = roomsValue.split(",").map((value): CollabTicketRoom => {
    const roomParts = value.split(":");
    if (roomParts.length !== 3) {
      throw new Error("Invalid collaboration room in ticket");
    }
    const [docType, docId, mode] = roomParts;
    if (!DOC_TYPES.includes(docType as CollabDocType)) {
      throw new Error(`Unsupported collaboration document type: ${docType}`);
    }
    if (mode !== "rw" && mode !== "r") {
      throw new Error(`Unsupported collaboration access mode: ${mode}`);
    }
    return { docType: docType as CollabDocType, docId, mode };
  });

  const claims: CollabTicketClaims = {
    env,
    sub,
    clientId,
    issuedAt: Number(issuedAtValue),
    expiresAt: Number(expiresAtValue),
    jti,
    rooms,
  };
  assertTicketClaims(claims);
  return claims;
}

export function validateCollabTicket(
  ticket: string,
  validation: CollabTicketValidation,
): CollabTicketClaims {
  if (!Number.isSafeInteger(validation.now) || validation.now < 0) {
    throw new Error("Ticket validation time must be a non-negative Unix timestamp");
  }
  const claims = parseCollabTicket(ticket);
  if (claims.env !== validation.env) {
    throw new Error("Collaboration ticket belongs to a different environment");
  }
  if (claims.clientId !== validation.clientId) {
    throw new Error("Collaboration ticket is bound to a different client ID");
  }
  if (claims.issuedAt > validation.now) {
    throw new Error("Collaboration ticket is not valid yet");
  }
  if (claims.expiresAt <= validation.now) {
    throw new Error("Collaboration ticket has expired");
  }
  return claims;
}

export function narrowCollabAccessMode(
  ticketMode: CollabAccessMode,
  liveMode: CollabAccessMode | null,
): CollabAccessMode | null {
  if (liveMode === null) {
    return null;
  }
  return ticketMode === "rw" && liveMode === "rw" ? "rw" : "r";
}
