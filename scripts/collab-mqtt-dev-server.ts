import { randomUUID, sign, verify, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { Buffer } from "node:buffer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Aedes, AuthErrorCode, type AuthenticateError } from "aedes";
import { createWebSocketStream, WebSocketServer } from "ws";
import * as Y from "yjs";
import {
  COLLAB_TICKET_TTL_SECONDS,
  encodeCollabTicket,
  parseCollabDocKey,
  validateCollabTicket,
  type CollabTicketClaims,
} from "../amplify/functions/shared/collabTicket";
import {
  ChunkAssembler,
  COLLAB_FRAME_TYPE,
  decodeCollabFrame,
  encodeControlFrame,
} from "../src/yjs/mqttCodec";
import { decodeCollabPersistPayload } from "../amplify/functions/shared/collabStorage";
import { isAllowedLocalOrigin } from "./yjsDevOrigin";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.COLLAB_LOCAL_PORT ?? 3001);
const environment = "local";
const subject = process.env.COLLAB_LOCAL_SUBJECT ?? "local-user";
const allowedRooms = new Set(
  (process.env.COLLAB_LOCAL_ROOMS ?? "unit:local-demo,workbook:local-demo")
    .split(",")
    .map((room) => room.trim())
    .filter(Boolean),
);
const readOnlyRooms = new Set(
  (process.env.COLLAB_LOCAL_READ_ONLY_ROOMS ?? "")
    .split(",")
    .map((room) => room.trim())
    .filter(Boolean),
);

for (const room of [...allowedRooms, ...readOnlyRooms]) {
  parseCollabDocKey(room);
}
for (const room of readOnlyRooms) {
  if (!allowedRooms.has(room)) {
    throw new Error(`Read-only local room is not allowlisted: ${room}`);
  }
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid local collaboration port: ${port}`);
}

const certDirs = [
  process.env.COLLAB_LOCAL_CERT_DIR,
  "test/certificates",
  "certificates",
].filter((dir): dir is string => !!dir);
const certDir = certDirs
  .map((dir) => path.resolve(root, dir))
  .find(
    (dir) =>
      existsSync(path.join(dir, "localhost.pem")) &&
      existsSync(path.join(dir, "localhost-key.pem")),
  );
if (!certDir) {
  throw new Error(
    `Local MQTT WSS needs localhost.pem and localhost-key.pem in ${certDirs.join(" or ")}`,
  );
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const claimsByClient = new Map<string, CollabTicketClaims>();
const history = new Map<string, Uint8Array[]>();
const chunkAssemblers = new Map<string, ChunkAssembler>();

const broker = await Aedes.createBroker({
  maxClientsIdLength: 128,
  authenticate(client, username, password, callback) {
    try {
      if (!username || !password || client.version !== 4) {
        throw new Error("Invalid local collaboration credentials");
      }
      const claims = validateCollabTicket(username, {
        env: environment,
        clientId: client.id,
        now: Math.floor(Date.now() / 1000),
      });
      if (
        claims.sub !== subject ||
        !verify(
          "RSA-SHA256",
          Buffer.from(username),
          publicKey,
          Buffer.from(password.toString(), "base64"),
        )
      ) {
        throw new Error("Invalid local collaboration signature");
      }
      claimsByClient.set(client.id, claims);
      callback(null, true);
    } catch {
      const error = Object.assign(new Error("Not authorized"), {
        returnCode: AuthErrorCode.NOT_AUTHORIZED,
      }) as AuthenticateError;
      callback(error, false);
    }
  },
  authorizeSubscribe(client, subscription, callback) {
    const claims = claimsByClient.get(client.id);
    const allowed =
      claims !== undefined &&
      (subscription.topic ===
        `hs/${environment}/c/${claims.clientId}/i` ||
        claims.rooms.some(({ docType, docId }) => {
          const roomKey = `${docType}:${docId}`;
          return (
            allowedRooms.has(roomKey) &&
            subscription.topic ===
              `hs/${environment}/d/${docType}/${docId}/+`
          );
        }));
    callback(allowed ? null : new Error("Not authorized"), allowed ? subscription : null);
  },
  authorizePublish(client, packet, callback) {
    const claims = client ? claimsByClient.get(client.id) : undefined;
    const [prefix, env, marker, docType, docId, channel] =
      packet.topic.split("/");
    const room = claims?.rooms.find(
      (candidate) =>
        prefix === "hs" &&
        env === environment &&
        marker === "d" &&
        docType === candidate.docType &&
        docId === candidate.docId &&
        allowedRooms.has(`${candidate.docType}:${candidate.docId}`),
    );
    const allowed =
      room !== undefined &&
      (channel === "a" ||
        channel === "q" ||
        (room.mode === "rw" && (channel === "u" || channel === "p")));
    callback(allowed ? null : new Error("Not authorized"));
  },
});

broker.on("clientDisconnect", (client) => claimsByClient.delete(client.id));
broker.on("publish", (packet, client) => {
  if (!client || packet.payload.length === 0) return;
  const [prefix, env, marker, docType, docId, channel] =
    packet.topic.split("/");
  if (
    prefix !== "hs" ||
    env !== environment ||
    marker !== "d" ||
    channel !== "p"
  ) {
    return;
  }
  const roomKey = `${docType}:${docId}`;
  const claims = claimsByClient.get(client.id);
  if (
    !allowedRooms.has(roomKey) ||
    !claims?.rooms.some(
      (room) => `${room.docType}:${room.docId}` === roomKey && room.mode === "rw",
    )
  ) {
    return;
  }

  let update = new Uint8Array(packet.payload);
  if (update[0] === COLLAB_FRAME_TYPE.chunk) {
    try {
      const frame = decodeCollabFrame(update);
      if (frame.type !== "chunk") return;
      let assembler = chunkAssemblers.get(roomKey);
      if (!assembler) {
        assembler = new ChunkAssembler((messageId) => {
          console.error(
            `[collab-mqtt-dev] Timed out assembling ${roomKey} message ${messageId}`,
          );
        });
        chunkAssemblers.set(roomKey, assembler);
      }
      const assembled = assembler.add(frame);
      if (!assembled) return;
      update = assembled;
    } catch (error) {
      console.error(`[collab-mqtt-dev] Invalid history frame for ${roomKey}`, error);
      return;
    }
  }

  try {
    const persisted = decodeCollabPersistPayload(update);
    if (persisted.type !== "update") return;
    const updates = history.get(roomKey) ?? [];
    updates.push(persisted.update.slice());
    history.set(roomKey, updates);
  } catch (error) {
    console.error(`[collab-mqtt-dev] Invalid persist frame for ${roomKey}`, error);
  }
});

const server = createServer({
  key: readFileSync(path.join(certDir, "localhost-key.pem")),
  cert: readFileSync(path.join(certDir, "localhost.pem")),
});
const webSocketServer = new WebSocketServer({ noServer: true });

server.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", "https://localhost");
  const origin = request.headers.origin;
  if (
    url.pathname !== "/mqtt" ||
    (origin !== undefined && !isAllowedLocalOrigin(origin))
  ) {
    socket.destroy();
    return;
  }
  webSocketServer.handleUpgrade(request, socket, head, (websocket) => {
    broker.handle(createWebSocketStream(websocket), request);
  });
});

function setCors(
  request: import("node:http").IncomingMessage,
  response: import("node:http").ServerResponse,
): boolean {
  const origin = request.headers.origin;
  if (origin && !isAllowedLocalOrigin(origin)) return false;
  response.setHeader("access-control-allow-origin", origin ?? "*");
  response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  response.setHeader(
    "access-control-allow-headers",
    "content-type, x-collab-local-subject",
  );
  response.setHeader("vary", "origin");
  return true;
}

function respond(
  response: import("node:http").ServerResponse,
  status: number,
  value: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

async function readJsonBody(
  request: import("node:http").IncomingMessage,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += data.length;
    if (size > 32 * 1024) throw new Error("Request body exceeds 32 KiB");
    chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

server.on("request", async (request, response) => {
  if (!setCors(request, response)) {
    respond(response, 403, { error: "Origin is not allowed" });
    return;
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  const url = new URL(request.url ?? "/", "https://localhost");
  if (request.method === "GET" && url.pathname === "/health") {
    respond(response, 200, { status: "ok", protocol: "mqtt-3.1.1" });
    return;
  }

  if (request.method === "POST" && url.pathname === "/session") {
    try {
      if (request.headers["x-collab-local-subject"] !== subject) {
        respond(response, 403, { error: "Local subject is not authorized" });
        return;
      }
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object") {
        throw new Error("Invalid local session request");
      }
      const { clientId, rooms } = body as {
        clientId?: unknown;
        rooms?: unknown;
      };
      if (
        typeof clientId !== "string" ||
        !clientId.startsWith(`${subject}.`) ||
        !Array.isArray(rooms) ||
        !rooms.every((room) => typeof room === "string")
      ) {
        throw new Error("Invalid local session request");
      }
      const authorizedRooms = [...new Set(rooms)]
        .map((room) => {
          const parsed = parseCollabDocKey(room);
          return {
            docKey: room,
            ...parsed,
            mode: readOnlyRooms.has(room) ? ("r" as const) : ("rw" as const),
          };
        })
        .filter((room) => allowedRooms.has(room.docKey));
      if (authorizedRooms.length === 0) {
        respond(response, 403, { error: "No requested local rooms are allowed" });
        return;
      }

      const issuedAt = Math.floor(Date.now() / 1000);
      const claims: CollabTicketClaims = {
        env: environment,
        sub: subject,
        clientId,
        issuedAt,
        expiresAt: issuedAt + COLLAB_TICKET_TTL_SECONDS,
        jti: randomUUID(),
        rooms: authorizedRooms.map(({ docType, docId, mode }) => ({
          docType,
          docId,
          mode,
        })),
      };
      const ticket = encodeCollabTicket(claims);
      respond(response, 200, {
        ticket,
        signature: sign("RSA-SHA256", Buffer.from(ticket), privateKey).toString(
          "base64",
        ),
        expiresAt: claims.expiresAt,
        endpoint: `localhost:${port}`,
        authorizerName: "local-collab",
        tokenKeyName: "hs-ticket",
        rooms: authorizedRooms.map(({ docKey, mode }) => ({ docKey, mode })),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Invalid local session request";
      respond(response, 400, { error: message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/history") {
    if (request.headers["x-collab-local-subject"] !== subject) {
      respond(response, 403, { error: "Local subject is not authorized" });
      return;
    }
    try {
      const docKey = url.searchParams.get("docKey");
      if (!docKey || !allowedRooms.has(docKey)) {
        respond(response, 403, { error: "Local room is not allowed" });
        return;
      }
      const updates = history.get(docKey) ?? [];
      const doc = new Y.Doc();
      try {
        updates.forEach((update) => Y.applyUpdate(doc, update));
        const snapshot = Y.encodeStateAsUpdate(doc);
        response.writeHead(200, {
          "content-type": "application/vnd.yjs.v1",
          "content-length": snapshot.byteLength,
        });
        response.end(Buffer.from(snapshot));
      } finally {
        doc.destroy();
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to load local history";
      respond(response, 400, { error: message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/revoke") {
    try {
      if (request.headers["x-collab-local-subject"] !== subject) {
        respond(response, 403, { error: "Local subject is not authorized" });
        return;
      }
      const body = await readJsonBody(request);
      const docKey =
        body && typeof body === "object"
          ? (body as { docKey?: unknown }).docKey
          : undefined;
      if (typeof docKey !== "string" || !allowedRooms.delete(docKey)) {
        respond(response, 404, { error: "Local room is not active" });
        return;
      }
      const { docType, docId } = parseCollabDocKey(docKey);
      for (const [clientId, claims] of claimsByClient) {
        if (
          claims.rooms.some(
            (room) => room.docType === docType && room.docId === docId,
          )
        ) {
          broker.publish(
            {
              topic: `hs/${environment}/c/${clientId}/i`,
              payload: Buffer.from(
                encodeControlFrame({ kind: "revoked", docKey }),
              ),
              qos: 1,
              retain: false,
            },
            (error) => {
              if (error) console.error("[collab-mqtt-dev] Revoke publish failed", error);
            },
          );
        }
      }
      respond(response, 200, { revoked: docKey });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to revoke local room";
      respond(response, 400, { error: message });
    }
    return;
  }

  respond(response, 404, { error: "Not found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    `[collab-mqtt-dev] WSS MQTT 3.1.1 listening at wss://localhost:${port}/mqtt`,
  );
  console.log(
    `[collab-mqtt-dev] Allowlisted rooms: ${[...allowedRooms].join(", ") || "(none)"}`,
  );
});

function shutdown(): void {
  webSocketServer.close();
  server.close();
  for (const assembler of chunkAssemblers.values()) assembler.clear();
  broker.close((error) => {
    if (error) {
      console.error("[collab-mqtt-dev] Broker shutdown failed", error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
