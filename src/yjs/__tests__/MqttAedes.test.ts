// @vitest-environment node

import { randomUUID, sign, verify, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { createServer as createHttpsServer } from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Aedes, AuthErrorCode, type AuthenticateError } from "aedes";
import mqtt, { type MqttClient } from "mqtt";
import { createWebSocketStream, WebSocketServer } from "ws";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COLLAB_TICKET_TTL_SECONDS,
  encodeCollabTicket,
  parseCollabDocKey,
  validateCollabTicket,
  type CollabTicketClaims,
} from "../../../amplify/functions/shared/collabTicket";
import {
  decodeCollabFrame,
  encodeSyncUpdate,
} from "../mqttCodec";
import {
  CollabMqttConnectionManager,
  type CollabMqttConnectionManagerOptions,
  type CollabSessionTicket,
} from "../mqttConnectionManager";

const ENVIRONMENT = "aedes-test";
const DOC_KEY = "unit:convergence";
const REMOTE_ORIGIN = Symbol("remote-update");
const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const localCertificateDirectory = [
  process.env.COLLAB_LOCAL_CERT_DIR,
  "test/certificates",
  "certificates",
]
  .filter((directory): directory is string => Boolean(directory))
  .map((directory) => path.resolve(projectRoot, directory))
  .find(
    (directory) =>
      existsSync(path.join(directory, "localhost.pem")) &&
      existsSync(path.join(directory, "localhost-key.pem")),
);

describe("MQTT collaboration against the local Aedes adapter", () => {
  let broker: Aedes;
  let server: Server;
  let tlsServer: ReturnType<typeof createHttpsServer> | null = null;
  let tlsWebSocketServer: WebSocketServer | null = null;
  let tlsClient: MqttClient | null = null;
  let brokerUrl: string;
  let connect: NonNullable<CollabMqttConnectionManagerOptions["connect"]>;
  let openSession: CollabMqttConnectionManagerOptions["openSession"];
  const managers: CollabMqttConnectionManager[] = [];
  const docs: Y.Doc[] = [];

  beforeEach(async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const tickets = new Map<string, CollabTicketClaims>();

    broker = await Aedes.createBroker({
      maxClientsIdLength: 128,
      authenticate(client, username, password, callback) {
        try {
          if (!username || !password || client.version !== 4) {
            throw new Error("Invalid local collaboration credentials");
          }
          const claims = validateCollabTicket(username, {
            env: ENVIRONMENT,
            clientId: client.id,
            now: Math.floor(Date.now() / 1000),
          });
          if (
            !verify(
              "RSA-SHA256",
              Buffer.from(username),
              publicKey,
              Buffer.from(password.toString(), "base64"),
            )
          ) {
            throw new Error("Invalid local collaboration signature");
          }
          tickets.set(client.id, claims);
          callback(null, true);
        } catch {
          const error = Object.assign(new Error("Not authorized"), {
            returnCode: AuthErrorCode.NOT_AUTHORIZED,
          }) as AuthenticateError;
          callback(error, false);
        }
      },
      authorizeSubscribe(client, subscription, callback) {
        const claims = tickets.get(client.id);
        const allowed =
          claims !== undefined &&
          (subscription.topic ===
            `hs/${claims.env}/c/${claims.clientId}/i` ||
            claims.rooms.some(({ docType, docId }) =>
              subscription.topic ===
              `hs/${claims.env}/d/${docType}/${docId}/+`,
            ));
        callback(
          allowed ? null : new Error("Not authorized"),
          allowed ? subscription : null,
        );
      },
      authorizePublish(client, packet, callback) {
        const claims = client ? tickets.get(client.id) : undefined;
        const parts = packet.topic.split("/");
        const [prefix, env, docMarker, docType, docId, channel] = parts;
        const room = claims?.rooms.find(
          (candidate) =>
            prefix === "hs" &&
            env === claims.env &&
            docMarker === "d" &&
            docType === candidate.docType &&
            docId === candidate.docId,
        );
        const allowed =
          room !== undefined &&
          (channel === "a" ||
            channel === "q" ||
            (room.mode === "rw" && (channel === "u" || channel === "p")));
        callback(allowed ? null : new Error("Not authorized"));
      },
    });

    server = createServer(broker.handle);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Aedes did not provide a TCP listener address");
    }
    brokerUrl = `mqtt://127.0.0.1:${address.port}`;

    connect = (url, options): MqttClient => {
      const signedConnection = new URL(url);
      const ticket = signedConnection.searchParams.get("hs-ticket");
      const signature = signedConnection.searchParams.get(
        "x-amz-customauthorizer-signature",
      );
      if (!ticket || !signature) {
        throw new Error("MQTT session URL omitted signed local credentials");
      }

      // Aedes 1.2.0 supports MQTT 3.1.1, so only this test adapter maps the
      // IoT WSS query credentials to MQTT CONNECT credentials and protocol 4.
      return mqtt.connect(brokerUrl, {
        ...options,
        protocolVersion: 4,
        username: ticket,
        password: signature,
      });
    };

    openSession = async (clientId, roomKeys) => {
      const issuedAt = Math.floor(Date.now() / 1000);
      const claims: CollabTicketClaims = {
        env: ENVIRONMENT,
        sub: "local-user",
        clientId,
        issuedAt,
        expiresAt: issuedAt + COLLAB_TICKET_TTL_SECONDS,
        jti: randomUUID(),
        rooms: roomKeys.map((roomKey) => ({
          ...parseCollabDocKey(roomKey),
          mode: "rw",
        })),
      };
      const ticket = encodeCollabTicket(claims);
      return {
        ticket,
        signature: sign("RSA-SHA256", Buffer.from(ticket), privateKey).toString(
          "base64",
        ),
        expiresAt: claims.expiresAt,
        endpoint: "local.iot.test",
        authorizerName: "hsCollab",
        tokenKeyName: "hs-ticket",
        rooms: roomKeys.map((docKey) => ({ docKey, mode: "rw" })),
      } satisfies CollabSessionTicket;
    };
  });

  afterEach(async () => {
    managers.splice(0).forEach((manager) => manager.dispose());
    docs.splice(0).forEach((doc) => doc.destroy());
    if (tlsClient) {
      await tlsClient.endAsync(true);
      tlsClient = null;
    }
    if (tlsWebSocketServer) {
      const webSocketServer = tlsWebSocketServer;
      await new Promise<void>((resolve, reject) => {
        webSocketServer.close((error) =>
          error ? reject(error) : resolve(),
        );
      });
      tlsWebSocketServer = null;
    }
    if (tlsServer) {
      const secureServer = tlsServer;
      await new Promise<void>((resolve, reject) => {
        secureServer.close((error) => (error ? reject(error) : resolve()));
      });
      tlsServer = null;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => broker.close(() => resolve()));
  });

  it("authenticates tickets and converges concurrent binary Yjs updates", async () => {
    const createPeer = (id: string) => {
      let rejectConnection: (error: Error) => void = () => {};
      const connected = new Promise<void>((resolve, reject) => {
        rejectConnection = reject;
        const manager = new CollabMqttConnectionManager({
          getSubject: async () => "local-user",
          openSession,
          connect,
          createId: (() => {
            let sequence = 0;
            return () => `${id}-${sequence++}`;
          })(),
          reconnectBaseMs: 100,
          reconnectMaxMs: 100,
        });
        const doc = new Y.Doc();
        managers.push(manager);
        docs.push(doc);

        doc.on("update", (update, origin) => {
          if (origin === REMOTE_ORIGIN) return;
          void manager
            .publish(DOC_KEY, "u", encodeSyncUpdate(update))
            .catch((error: unknown) =>
              rejectConnection(
                error instanceof Error ? error : new Error(String(error)),
              ),
            );
        });

        manager.openRoom(DOC_KEY, {
          onMessage(_topic, payload) {
            const frame = decodeCollabFrame(payload);
            if (frame.type !== "sync") return;
            syncProtocol.readSyncMessage(
              decoding.createDecoder(frame.message),
              encoding.createEncoder(),
              doc,
              REMOTE_ORIGIN,
            );
          },
          onStatus(status) {
            if (status === "connected") resolve();
          },
          onError: rejectConnection,
        });
      });
      return { connected, doc: docs[docs.length - 1]! };
    };

    const first = createPeer("first");
    const second = createPeer("second");
    const third = createPeer("third");
    await Promise.all([first.connected, second.connected, third.connected]);

    const converged = new Promise<void>((resolve, reject) => {
      const check = () => {
        const firstValue = first.doc.getText("body").toString();
        const secondValue = second.doc.getText("body").toString();
        const thirdValue = third.doc.getText("body").toString();
        if (
          firstValue.length === 3 &&
          firstValue === secondValue &&
          firstValue === thirdValue &&
          firstValue.includes("A") &&
          firstValue.includes("B") &&
          firstValue.includes("C")
        ) {
          clearTimeout(timeout);
          first.doc.off("update", check);
          second.doc.off("update", check);
          third.doc.off("update", check);
          resolve();
        }
      };
      const timeout = setTimeout(() => {
        first.doc.off("update", check);
        second.doc.off("update", check);
        third.doc.off("update", check);
        reject(new Error("Local MQTT peers did not converge"));
      }, 5000);
      first.doc.on("update", check);
      second.doc.on("update", check);
      third.doc.on("update", check);
      check();
    });

    first.doc.getText("body").insert(0, "A");
    second.doc.getText("body").insert(0, "B");
    third.doc.getText("body").insert(0, "C");
    await converged;

    expect(first.doc.getText("body").toString()).toBe(
      second.doc.getText("body").toString(),
    );
    expect(first.doc.getText("body").toString()).toBe(
      third.doc.getText("body").toString(),
    );
    expect(first.doc.getText("body").toString().split("").sort()).toEqual([
      "A",
      "B",
      "C",
    ]);
  });

  it.skipIf(!localCertificateDirectory)(
    "authenticates and transfers binary MQTT messages over local WSS",
    async () => {
      if (!localCertificateDirectory) {
        throw new Error("Local TLS certificates are required for the WSS test");
      }

      const certificate = readFileSync(
        path.join(localCertificateDirectory, "localhost.pem"),
      );
      const secureServer = createHttpsServer({
        cert: certificate,
        key: readFileSync(
          path.join(localCertificateDirectory, "localhost-key.pem"),
        ),
      });
      const webSocketServer = new WebSocketServer({ noServer: true });
      tlsServer = secureServer;
      tlsWebSocketServer = webSocketServer;
      secureServer.on("upgrade", (request, socket, head) => {
        if (
          new URL(request.url ?? "/", "https://localhost").pathname !== "/mqtt"
        ) {
          socket.destroy();
          return;
        }
        webSocketServer.handleUpgrade(request, socket, head, (websocket) => {
          broker.handle(createWebSocketStream(websocket), request);
        });
      });

      await new Promise<void>((resolve, reject) => {
        secureServer.once("error", reject);
        secureServer.listen(0, "localhost", resolve);
      });
      const address = secureServer.address();
      if (!address || typeof address === "string") {
        throw new Error("Local WSS server did not provide a listener address");
      }

      const clientId = "local-user.wss";
      const session = await openSession(clientId, [DOC_KEY]);
      const url = new URL(`wss://localhost:${address.port}/mqtt`);
      url.searchParams.set("x-amz-customauthorizer-name", "hsCollab");
      url.searchParams.set(
        "x-amz-customauthorizer-signature",
        session.signature,
      );
      url.searchParams.set("hs-ticket", session.ticket);
      const client = mqtt.connect(url.toString(), {
        clientId,
        protocolVersion: 4,
        username: session.ticket,
        password: session.signature,
        reconnectPeriod: 0,
        connectTimeout: 5000,
        // The local certificate may chain to a development CA not installed in Node.
        wsOptions: { rejectUnauthorized: false },
      });
      tlsClient = client;

      await new Promise<void>((resolve, reject) => {
        client.once("connect", resolve);
        client.once("error", reject);
      });

      const publishTopic = `hs/${ENVIRONMENT}/d/unit/convergence/u`;
      const subscriptionTopic = `hs/${ENVIRONMENT}/d/unit/convergence/+`;
      await new Promise<void>((resolve, reject) => {
        client.subscribe(subscriptionTopic, { qos: 1 }, (error) =>
          error ? reject(error) : resolve(),
        );
      });

      const sourceDoc = new Y.Doc();
      docs.push(sourceDoc);
      sourceDoc.getText("body").insert(0, "WSS");
      const payload = encodeSyncUpdate(Y.encodeStateAsUpdate(sourceDoc));
      const echoedMessage = new Promise<Uint8Array>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("Local WSS MQTT message was not echoed")),
          5000,
        );
        client.once("message", (receivedTopic, message) => {
          clearTimeout(timeout);
          if (receivedTopic !== publishTopic) {
            reject(new Error(`Unexpected local WSS topic: ${receivedTopic}`));
            return;
          }
          resolve(new Uint8Array(message));
        });
      });
      const published = new Promise<void>((resolve, reject) => {
        client.publish(
          publishTopic,
          Buffer.from(payload),
          { qos: 1 },
          (error) => (error ? reject(error) : resolve()),
        );
      });
      await published;
      expect(await echoedMessage).toEqual(payload);
    },
  );
});
