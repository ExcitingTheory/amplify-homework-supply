import { createHash } from "node:crypto";
import {
  evaluateCollabAccess,
  type CollabAccessRepository,
  type CollabIdentity,
} from "./collabAccess";
import {
  narrowCollabAccessMode,
  validateCollabTicket,
  type CollabTicketClaims,
} from "./collabTicket";
import type { CollabConnectionsStore } from "./collabConnections";

const IOT_MIN_DISCONNECT_SECONDS = 300;
const IOT_MAX_DISCONNECT_SECONDS = 86_400;
const IOT_POLICY_DOCUMENT_MAX_CHARS = 2048;
const IOT_POLICY_DOCUMENT_MAX_COUNT = 10;

export interface CollabIotAuthorizerEvent {
  token?: unknown;
  signatureVerified?: unknown;
  protocols?: unknown;
  protocolData?: {
    http?: {
      queryString?: unknown;
    };
    mqtt?: {
      clientId?: unknown;
    };
  };
}

interface IotPolicyStatement {
  Action: string;
  Effect: "Allow";
  Resource: string[];
}

export interface CollabIotPolicyDocument {
  Version: "2012-10-17";
  Statement: IotPolicyStatement[];
}

export interface CollabIotAuthorizerResponse {
  isAuthenticated: true;
  principalId: string;
  disconnectAfterInSeconds: number;
  refreshAfterInSeconds: number;
  policyDocuments: CollabIotPolicyDocument[];
}

export interface CollabIotAuthorizerDependencies {
  repository: CollabAccessRepository;
  connectionStore: Pick<CollabConnectionsStore, "syncClient">;
  recordTicketUse?(input: {
    jti: string;
    expiresAt: number;
  }): Promise<boolean>;
  groupsForSub(sub: string): Promise<string[]>;
  environment: string;
  region: string;
  accountId: string;
  now?: () => number;
  /** Epoch milliseconds; recorded so stale disconnect events can be ignored. */
  nowMs?: () => number;
}

interface PolicyResources {
  connect: string[];
  subscribe: string[];
  receive: string[];
  publish: string[];
  roomCount: number;
}

function getTicket(
  event: CollabIotAuthorizerEvent,
  tokenKeyName: string,
): string {
  if (typeof event.token === "string" && event.token.length > 0) {
    return event.token;
  }

  const queryString = event.protocolData?.http?.queryString;
  if (typeof queryString === "string") {
    const query = queryString.startsWith("?")
      ? queryString.slice(1)
      : queryString;
    const ticket = new URLSearchParams(query).get(tokenKeyName);
    if (ticket) {
      return ticket;
    }
  }

  throw new Error("AWS IoT authorizer request does not contain a ticket");
}

function iotArn(
  region: string,
  accountId: string,
  resourceType: "client" | "topicfilter" | "topic",
  resource: string,
): string {
  return `arn:aws:iot:${region}:${accountId}:${resourceType}/${resource}`;
}

function toPolicyDocument(resources: PolicyResources): CollabIotPolicyDocument {
  const statement = (
    action: string,
    values: string[],
  ): IotPolicyStatement | null =>
    values.length > 0
      ? { Action: action, Effect: "Allow", Resource: values }
      : null;
  const statements = [
    statement("iot:Connect", resources.connect),
    statement("iot:Subscribe", resources.subscribe),
    statement("iot:Receive", resources.receive),
    statement("iot:Publish", resources.publish),
  ].filter((value): value is IotPolicyStatement => value !== null);
  return { Version: "2012-10-17", Statement: statements };
}

function cloneResources(resources: PolicyResources): PolicyResources {
  return {
    connect: [...resources.connect],
    subscribe: [...resources.subscribe],
    receive: [...resources.receive],
    publish: [...resources.publish],
    roomCount: resources.roomCount,
  };
}

export function buildCollabIotPolicyDocuments(
  claims: CollabTicketClaims,
  authorizedRooms: CollabTicketClaims["rooms"],
  dependencies: Pick<
    CollabIotAuthorizerDependencies,
    "region" | "accountId"
  >,
): CollabIotPolicyDocument[] {
  const inboxTopic = `hs/${claims.env}/c/${claims.clientId}/i`;
  const current: PolicyResources = {
    connect: [
      iotArn(
        dependencies.region,
        dependencies.accountId,
        "client",
        claims.clientId,
      ),
    ],
    subscribe: [
      iotArn(
        dependencies.region,
        dependencies.accountId,
        "topicfilter",
        inboxTopic,
      ),
    ],
    receive: [
      iotArn(
        dependencies.region,
        dependencies.accountId,
        "topic",
        inboxTopic,
      ),
    ],
    publish: [],
    roomCount: 0,
  };
  const documents: CollabIotPolicyDocument[] = [];

  const appendRoom = (
    resources: PolicyResources,
    room: CollabTicketClaims["rooms"][number],
  ): void => {
    const topic = `hs/${claims.env}/d/${room.docType}/${room.docId}`;
    resources.subscribe.push(
      iotArn(
        dependencies.region,
        dependencies.accountId,
        "topicfilter",
        `${topic}/+`,
      ),
    );
    resources.receive.push(
      iotArn(
        dependencies.region,
        dependencies.accountId,
        "topic",
        `${topic}/*`,
      ),
    );
    const writableChannels =
      room.mode === "rw" ? ["u", "p", "a", "q"] : ["a", "q"];
    resources.publish.push(
      ...writableChannels.map((channel) =>
        iotArn(
          dependencies.region,
          dependencies.accountId,
          "topic",
          `${topic}/${channel}`,
        ),
      ),
    );
    resources.roomCount += 1;
  };

  const fits = (resources: PolicyResources): boolean =>
    JSON.stringify(toPolicyDocument(resources)).length <=
    IOT_POLICY_DOCUMENT_MAX_CHARS;

  for (const room of authorizedRooms) {
    const candidate = cloneResources(current);
    appendRoom(candidate, room);
    if (fits(candidate)) {
      Object.assign(current, candidate);
      continue;
    }

    if (current.roomCount === 0 && documents.length === 0) {
      documents.push(toPolicyDocument(cloneResources(current)));
      current.connect = [];
      current.subscribe = [];
      current.receive = [];
      current.publish = [];
    } else {
      documents.push(toPolicyDocument(cloneResources(current)));
      current.connect = [];
      current.subscribe = [];
      current.receive = [];
      current.publish = [];
      current.roomCount = 0;
    }

    appendRoom(current, room);
    if (!fits(current)) {
      throw new Error("A collaboration room exceeds AWS IoT policy size limits");
    }
    if (documents.length >= IOT_POLICY_DOCUMENT_MAX_COUNT) {
      throw new Error("Collaboration rooms exceed AWS IoT policy document limits");
    }
  }

  if (current.roomCount > 0 || documents.length === 0) {
    documents.push(toPolicyDocument(current));
  }
  if (documents.length > IOT_POLICY_DOCUMENT_MAX_COUNT) {
    throw new Error("Collaboration rooms exceed AWS IoT policy document limits");
  }

  return documents;
}

export async function authorizeCollabMqttConnection(
  event: CollabIotAuthorizerEvent,
  dependencies: CollabIotAuthorizerDependencies,
  tokenKeyName = "hs-ticket",
): Promise<CollabIotAuthorizerResponse> {
  if (event.signatureVerified !== true) {
    throw new Error("AWS IoT did not verify the collaboration ticket signature");
  }
  if (
    !Array.isArray(event.protocols) ||
    !event.protocols.includes("mqtt")
  ) {
    throw new Error("Collaboration authorizer only supports MQTT connections");
  }
  const clientId = event.protocolData?.mqtt?.clientId;
  if (typeof clientId !== "string" || clientId.length === 0) {
    throw new Error("AWS IoT authorizer request does not contain a client ID");
  }

  const now = dependencies.now
    ? dependencies.now()
    : Math.floor(Date.now() / 1000);
  const claims = validateCollabTicket(getTicket(event, tokenKeyName), {
    env: dependencies.environment,
    clientId,
    now,
  });
  const remainingSeconds = claims.expiresAt - now;
  if (remainingSeconds < IOT_MIN_DISCONNECT_SECONDS) {
    throw new Error("Collaboration ticket expires too soon for an IoT connection");
  }

  const liveGroups = await dependencies.groupsForSub(claims.sub);
  const identity: CollabIdentity = { sub: claims.sub, liveGroups };
  const liveModes = await Promise.all(
    claims.rooms.map((room) =>
      evaluateCollabAccess(dependencies.repository, identity, room),
    ),
  );
  const authorizedRooms = claims.rooms.flatMap((room, index) => {
    const mode = narrowCollabAccessMode(room.mode, liveModes[index] ?? null);
    return mode ? [{ ...room, mode }] : [];
  });
  const policyDocuments = buildCollabIotPolicyDocuments(
    claims,
    authorizedRooms,
    dependencies,
  );
  const isNewTicket = await dependencies.recordTicketUse?.({
    jti: claims.jti,
    expiresAt: claims.expiresAt,
  });
  if (isNewTicket === false) {
    console.warn("[collabIotAuthorizer] DUPLICATE_COLLAB_TICKET_JTI");
  }
  await dependencies.connectionStore.syncClient({
    clientId: claims.clientId,
    sub: claims.sub,
    jti: claims.jti,
    expiresAt: claims.expiresAt,
    authorizedAt: dependencies.nowMs ? dependencies.nowMs() : Date.now(),
    rooms: authorizedRooms.map((room) => ({
      docKey: `${room.docType}:${room.docId}`,
      mode: room.mode,
    })),
  });

  return {
    isAuthenticated: true,
    principalId: createHash("sha256")
      .update(claims.clientId, "utf8")
      .digest("hex"),
    disconnectAfterInSeconds: Math.min(
      IOT_MAX_DISCONNECT_SECONDS,
      remainingSeconds,
    ),
    refreshAfterInSeconds: IOT_MIN_DISCONNECT_SECONDS,
    policyDocuments,
  };
}
