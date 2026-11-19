import { randomUUID } from "node:crypto";
import {
  evaluateCollabAccess,
  type CollabAccessRepository,
  type CollabIdentity,
} from "./collabAccess";
import {
  COLLAB_CLIENT_ID_MAX_LENGTH,
  COLLAB_TICKET_TTL_SECONDS,
  encodeCollabTicket,
  parseCollabDocKey,
  type CollabDocumentRef,
  type CollabTicketRoom,
} from "./collabTicket";

export interface OpenCollabSessionArguments {
  clientId: string;
  rooms: string[];
}

export interface CollabSessionRoom {
  docKey: string;
  mode: CollabTicketRoom["mode"];
}

export interface OpenCollabSessionResult {
  ticket: string;
  signature: string;
  expiresAt: number;
  rooms: CollabSessionRoom[];
}

export interface CollabSessionDependencies {
  repository: CollabAccessRepository;
  groupsForSub(sub: string): Promise<string[]>;
  sign(ticket: string): Promise<string>;
  environment: string;
  now?: () => number;
  createTicketId?: () => string;
}

function parseUniqueRooms(roomKeys: string[]): CollabDocumentRef[] {
  if (roomKeys.length === 0) {
    throw new Error("At least one collaboration room is required");
  }

  const seen = new Set<string>();
  return roomKeys.map((roomKey) => {
    const room = parseCollabDocKey(roomKey);
    const key = `${room.docType}:${room.docId}`;
    if (seen.has(key)) {
      throw new Error(`Duplicate collaboration room: ${key}`);
    }
    seen.add(key);
    return room;
  });
}

export async function openCollabSession(
  args: OpenCollabSessionArguments,
  caller: CollabIdentity,
  dependencies: CollabSessionDependencies,
): Promise<OpenCollabSessionResult> {
  if (!caller.sub) {
    throw new Error("A Cognito subject is required to open a collaboration session");
  }
  if (args.clientId.length > COLLAB_CLIENT_ID_MAX_LENGTH) {
    throw new Error("Client ID cannot exceed 128 characters");
  }
  if (!args.clientId.startsWith(`${caller.sub}.`)) {
    throw new Error("Client ID must be bound to the caller's Cognito subject");
  }

  const requestedRooms = parseUniqueRooms(args.rooms);
  const liveGroups = await dependencies.groupsForSub(caller.sub);
  const identity: CollabIdentity = {
    ...caller,
    liveGroups,
  };
  const accessModes = await Promise.all(
    requestedRooms.map((room) =>
      evaluateCollabAccess(dependencies.repository, identity, room),
    ),
  );
  const rooms: CollabTicketRoom[] = requestedRooms.flatMap((room, index) => {
    const mode = accessModes[index];
    return mode ? [{ ...room, mode }] : [];
  });
  if (rooms.length === 0) {
    throw new Error("Caller is not authorized for any requested collaboration room");
  }

  const issuedAt = dependencies.now
    ? dependencies.now()
    : Math.floor(Date.now() / 1000);
  const claims = {
    env: dependencies.environment,
    sub: caller.sub,
    clientId: args.clientId,
    issuedAt,
    expiresAt: issuedAt + COLLAB_TICKET_TTL_SECONDS,
    jti: dependencies.createTicketId?.() ?? randomUUID(),
    rooms,
  };
  const ticket = encodeCollabTicket(claims);
  const signature = await dependencies.sign(ticket);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
    throw new Error("KMS returned an invalid collaboration ticket signature");
  }

  return {
    ticket,
    signature,
    expiresAt: claims.expiresAt,
    rooms: rooms.map(({ docType, docId, mode }) => ({
      docKey: `${docType}:${docId}`,
      mode,
    })),
  };
}
