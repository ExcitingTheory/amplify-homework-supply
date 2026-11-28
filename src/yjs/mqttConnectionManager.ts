import { Buffer } from "buffer";
import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import { fetchAuthSession } from "aws-amplify/auth";
import {
  DEFAULT_ROOMS_PER_MQTT_CONNECTION,
  MqttConnectionShards,
} from "./mqttConnectionShards";
import { getAmplifyClient } from "../utils/amplifyClient";

export type CollabRoomMode = "r" | "rw";
export type CollabMqttChannel = "u" | "p" | "a" | "q";
export type CollabMqttStatus =
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export interface CollabSessionTicket {
  ticket: string;
  signature: string;
  expiresAt: number;
  endpoint: string;
  authorizerName: string;
  tokenKeyName: string;
  rooms: Array<{ docKey: string; mode: CollabRoomMode }>;
}

export interface CollabMqttRoomEvents {
  onMessage(topic: string, payload: Uint8Array): void;
  onStatus(status: CollabMqttStatus): void;
  onError(error: Error): void;
  onAccessRevoked?(docKey: string): void;
}

export interface CollabTransport {
  openRoom(docKey: string, events: CollabMqttRoomEvents): () => void;
  publish(
    docKey: string,
    channel: CollabMqttChannel,
    payload: Uint8Array,
  ): Promise<void>;
}

export interface CollabMqttConnectionManagerOptions {
  getSubject(): Promise<string>;
  openSession(clientId: string, rooms: string[]): Promise<CollabSessionTicket>;
  connect?: (url: string, options: IClientOptions) => MqttClient;
  maxRoomsPerConnection?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  roomChangeDebounceMs?: number;
  createId?: () => string;
}

interface RoomSlot {
  shardId: string;
  listeners: Set<CollabMqttRoomEvents>;
  mode?: CollabRoomMode;
}

interface ShardConnection {
  clientId: string;
  environment: string | null;
  revision: number;
  generation: number;
  connecting: boolean;
  client: MqttClient | null;
  retryCount: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  roomChangeTimer: ReturnType<typeof setTimeout> | null;
  ticketTimer: ReturnType<typeof setTimeout> | null;
}

function parseDocKey(docKey: string): { docType: string; docId: string } {
  const separator = docKey.indexOf(":");
  if (separator <= 0 || separator === docKey.length - 1) {
    throw new Error(`Invalid collaboration document key: ${docKey}`);
  }
  const docType = docKey.slice(0, separator);
  const docId = docKey.slice(separator + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(docType) || !/^[A-Za-z0-9._-]+$/.test(docId)) {
    throw new Error(`Invalid collaboration document key: ${docKey}`);
  }
  return { docType, docId };
}

function ticketEnvironment(ticket: string): string {
  const parts = ticket.split("~");
  if (parts[0] !== "v1" || !parts[1]) {
    throw new Error("Collaboration session returned an invalid ticket");
  }
  return parts[1];
}

function connectionUrl(session: CollabSessionTicket): string {
  const endpoint = new URL(
    session.endpoint.startsWith("http")
      ? session.endpoint
      : `https://${session.endpoint}`,
  );
  endpoint.protocol = "wss:";
  endpoint.pathname = "/mqtt";
  endpoint.search = "";
  endpoint.searchParams.set(
    "x-amz-customauthorizer-name",
    session.authorizerName,
  );
  endpoint.searchParams.set(
    "x-amz-customauthorizer-signature",
    session.signature,
  );
  endpoint.searchParams.set(session.tokenKeyName, session.ticket);
  return endpoint.toString();
}

function asError(error: Error | Error[] | null | undefined): Error | null {
  if (!error) return null;
  return Array.isArray(error)
    ? new AggregateError(error, "MQTT connection failed")
    : error;
}

function parseLocalSessionTicket(value: unknown): CollabSessionTicket {
  if (!value || typeof value !== "object") {
    throw new Error("Local collaboration server returned an invalid session");
  }
  const session = value as Record<string, unknown>;
  if (
    typeof session.ticket !== "string" ||
    typeof session.signature !== "string" ||
    typeof session.expiresAt !== "number" ||
    typeof session.endpoint !== "string" ||
    typeof session.authorizerName !== "string" ||
    typeof session.tokenKeyName !== "string" ||
    !Array.isArray(session.rooms)
  ) {
    throw new Error("Local collaboration server returned an invalid session");
  }
  const rooms = session.rooms.map((room): CollabSessionTicket["rooms"][number] => {
    if (
      !room ||
      typeof room !== "object" ||
      typeof room.docKey !== "string" ||
      (room.mode !== "r" && room.mode !== "rw")
    ) {
      throw new Error("Local collaboration server returned an invalid room");
    }
    return { docKey: room.docKey, mode: room.mode };
  });
  return {
    ticket: session.ticket,
    signature: session.signature,
    expiresAt: session.expiresAt,
    endpoint: session.endpoint,
    authorizerName: session.authorizerName,
    tokenKeyName: session.tokenKeyName,
    rooms,
  };
}

export class CollabMqttConnectionManager implements CollabTransport {
  private readonly shards: MqttConnectionShards;
  private readonly rooms = new Map<string, RoomSlot>();
  private readonly connections = new Map<string, ShardConnection>();
  private readonly previousShard = new Map<string, string>();
  private readonly connectClient: NonNullable<
    CollabMqttConnectionManagerOptions["connect"]
  >;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly roomChangeDebounceMs: number;
  private readonly createId: () => string;
  private disposed = false;

  constructor(private readonly options: CollabMqttConnectionManagerOptions) {
    this.shards = new MqttConnectionShards(
      options.maxRoomsPerConnection ?? DEFAULT_ROOMS_PER_MQTT_CONNECTION,
      () => `collab-${(options.createId ?? this.defaultId)()}`,
    );
    this.connectClient = options.connect ?? mqtt.connect;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30000;
    this.roomChangeDebounceMs = options.roomChangeDebounceMs ?? 25;
    this.createId = options.createId ?? this.defaultId;
  }

  openRoom(docKey: string, events: CollabMqttRoomEvents): () => void {
    if (this.disposed) throw new Error("MQTT connection manager is disposed");
    parseDocKey(docKey);

    let slot = this.rooms.get(docKey);
    if (!slot) {
      const assignment = this.shards.assignRoom(
        docKey,
        this.previousShard.get(docKey),
      );
      slot = { shardId: assignment.shardId, listeners: new Set() };
      this.rooms.set(docKey, slot);
      this.ensureConnection(assignment.shardId);
      this.scheduleRoomSetUpdate(assignment.shardId);
    }
    slot.listeners.add(events);

    return () => {
      const current = this.rooms.get(docKey);
      if (!current) return;
      current.listeners.delete(events);
      if (current.listeners.size > 0) return;

      this.rooms.delete(docKey);
      this.previousShard.set(docKey, current.shardId);
      const released = this.shards.releaseRoom(docKey);
      if (!released) return;

      if (released.shardIsEmpty) {
        this.closeConnection(released.shardId);
        this.connections.delete(released.shardId);
      } else {
        this.scheduleRoomSetUpdate(released.shardId);
      }
    };
  }

  publish(
    docKey: string,
    channel: CollabMqttChannel,
    payload: Uint8Array,
  ): Promise<void> {
    const room = this.rooms.get(docKey);
    if (!room) {
      return Promise.reject(
        new Error(`Collaboration room is not open: ${docKey}`),
      );
    }
    if (
      (channel === "u" || channel === "p") &&
      room.mode !== undefined &&
      room.mode !== "rw"
    ) {
      return Promise.reject(
        new Error(`Collaboration room is read-only: ${docKey}`),
      );
    }

    const connection = this.connections.get(room.shardId);
    if (!connection?.client?.connected) {
      return Promise.reject(new Error("MQTT connection is not connected"));
    }
    if (!connection.environment) {
      return Promise.reject(new Error("MQTT connection has no environment"));
    }
    const { docType, docId } = parseDocKey(docKey);
    return new Promise((resolve, reject) => {
      connection.client!.publish(
        this.documentTopic(connection.environment!, docType, docId, channel),
        Buffer.from(payload),
        {
          qos: 1,
          retain: false,
          properties: {
            userProperties: { collabClientId: connection.clientId },
          },
        },
        (error) => (error ? reject(error) : resolve()),
      );
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const shardId of this.connections.keys()) {
      this.closeConnection(shardId);
    }
    this.connections.clear();
    this.rooms.clear();
  }

  private ensureConnection(shardId: string): ShardConnection {
    let connection = this.connections.get(shardId);
    if (!connection) {
      connection = {
        clientId: "",
        environment: null,
        revision: 0,
        generation: 0,
        connecting: false,
        client: null,
        retryCount: 0,
        reconnectTimer: null,
        roomChangeTimer: null,
        ticketTimer: null,
      };
      this.connections.set(shardId, connection);
    }
    return connection;
  }

  private scheduleRoomSetUpdate(shardId: string): void {
    const connection = this.ensureConnection(shardId);
    connection.revision++;
    if (connection.roomChangeTimer) {
      clearTimeout(connection.roomChangeTimer);
    }
    connection.roomChangeTimer = setTimeout(() => {
      connection.roomChangeTimer = null;
      void this.connectShard(shardId);
    }, this.roomChangeDebounceMs);
  }

  private async connectShard(shardId: string): Promise<void> {
    const connection = this.connections.get(shardId);
    const roomKeys = this.shards.getRoomsForShard(shardId);
    if (!connection || connection.connecting || roomKeys.length === 0) return;

    connection.connecting = true;
    const revision = connection.revision;
    const generation = ++connection.generation;
    this.clearConnectionTimers(connection);
    this.endClient(connection);
    for (const roomKey of roomKeys) {
      const slot = this.rooms.get(roomKey);
      if (slot) this.emitStatus(slot, "connecting");
    }

    try {
      const subject = await this.options.getSubject();
      if (!subject) throw new Error("A signed-in Cognito subject is required");
      if (!connection.clientId) {
        connection.clientId = `${subject}.${this.createId()}`;
      }

      const session = await this.options.openSession(
        connection.clientId,
        roomKeys,
      );
      if (this.disposed || connection.generation !== generation) return;
      if (connection.revision !== revision) {
        this.scheduleRoomSetUpdate(shardId);
        return;
      }

      const authorizedRooms = new Map(
        session.rooms.map(({ docKey, mode }) => [docKey, mode]),
      );
      for (const roomKey of roomKeys) {
        const slot = this.rooms.get(roomKey);
        if (!slot) continue;
        slot.mode = undefined;
        const mode = authorizedRooms.get(roomKey);
        if (!mode) {
          slot.listeners.forEach((listener) => {
            listener.onError(
              new Error(`Collaboration access denied for ${roomKey}`),
            );
            listener.onAccessRevoked?.(roomKey);
          });
          continue;
        }
        slot.mode = mode;
      }
      const acceptedRooms = roomKeys.filter((roomKey) =>
        authorizedRooms.has(roomKey),
      );
      if (acceptedRooms.length === 0) {
        throw new Error("No requested collaboration rooms were authorized");
      }
      const environment = ticketEnvironment(session.ticket);
      connection.environment = environment;

      const client = this.connectClient(connectionUrl(session), {
        clientId: connection.clientId,
        protocolVersion: 5,
        clean: true,
        reconnectPeriod: 0,
        resubscribe: false,
        binary: true,
        connectTimeout: 30000,
        subscribeBatchSize: 8,
      });
      connection.client = client;

      const subscriptions = [
        ...acceptedRooms.map((roomKey) => {
          const { docType, docId } = parseDocKey(roomKey);
          return this.documentTopic(environment, docType, docId, "+");
        }),
        `hs/${environment}/c/${connection.clientId}/i`,
      ];

      client.on("connect", () => {
        if (connection.generation !== generation) return;
        connection.retryCount = 0;
        client.subscribe(subscriptions, { qos: 1 }, (error, granted) => {
          const subscriptionError = asError(error);
          if (subscriptionError) {
            this.reportError(shardId, subscriptionError);
            this.endClient(connection);
            this.scheduleReconnect(shardId);
            return;
          }
          if (connection.generation !== generation) return;
          const deniedTopics = new Set(
            (granted ?? [])
              .filter(({ qos }) => qos === 128)
              .map(({ topic }) => topic),
          );
          const deniedRooms = new Set<string>();
          for (const roomKey of acceptedRooms) {
            const { docType, docId } = parseDocKey(roomKey);
            if (
              deniedTopics.has(
                this.documentTopic(environment, docType, docId, "+"),
              )
            ) {
              deniedRooms.add(roomKey);
              const slot = this.rooms.get(roomKey);
              if (!slot) continue;
              slot.mode = undefined;
              slot.listeners.forEach((listener) =>
                listener.onAccessRevoked?.(roomKey),
              );
            }
          }
          for (const roomKey of acceptedRooms) {
            if (deniedRooms.has(roomKey)) continue;
            const slot = this.rooms.get(roomKey);
            if (slot) this.emitStatus(slot, "connected");
          }
          this.scheduleTicketRefresh(shardId, session.expiresAt, generation);
        });
      });

      client.on("message", (topic, message, packet) => {
        if (connection.generation !== generation) return;
        if (!(message instanceof Uint8Array)) {
          this.reportError(
            shardId,
            new Error("MQTT collaboration payload was not binary"),
          );
          return;
        }
        const senderClientId =
          packet?.properties?.userProperties?.collabClientId;
        if (
          senderClientId === connection.clientId ||
          (Array.isArray(senderClientId) &&
            senderClientId.includes(connection.clientId))
        ) {
          return;
        }
        const payload = new Uint8Array(message);
        for (const roomKey of acceptedRooms) {
          const { docType, docId } = parseDocKey(roomKey);
          const prefix = this.documentTopic(environment, docType, docId, "");
          const inbox = `hs/${environment}/c/${connection.clientId}/i`;
          if (topic.startsWith(prefix) || topic === inbox) {
            const slot = this.rooms.get(roomKey);
            slot?.listeners.forEach((listener) => {
              try {
                listener.onMessage(topic, payload);
              } catch (error) {
                listener.onError(
                  error instanceof Error ? error : new Error(String(error)),
                );
              }
            });
          }
        }
      });

      client.on("error", (error) => {
        if (connection.generation !== generation) return;
        // A live socket can surface a recoverable error (a rejected packet, a
        // keepalive hiccup). Marking its rooms "error" would leave them looking
        // offline until the next reconnect, so only report the status when
        // the socket is actually down; "close" schedules the reconnect.
        if (client.connected) {
          for (const roomKey of this.shards.getRoomsForShard(shardId)) {
            const slot = this.rooms.get(roomKey);
            if (slot) this.emitRoomError(slot, error);
          }
          return;
        }
        this.reportError(shardId, error);
      });
      client.on("disconnect", (packet) => {
        if (process.env.NODE_ENV !== "production") {
          console.info(
            `[Collab] server disconnect ${shardId}`,
            packet?.reasonCode ?? "",
            packet?.properties?.reasonString ?? "",
          );
        }
      });
      client.on("close", () => this.handleDisconnect(shardId, generation));
      client.on("offline", () => this.handleDisconnect(shardId, generation));
    } catch (error) {
      if (!this.disposed && connection.generation === generation) {
        this.reportError(
          shardId,
          error instanceof Error ? error : new Error(String(error)),
        );
        this.scheduleReconnect(shardId);
      }
    } finally {
      connection.connecting = false;
    }
  }

  private handleDisconnect(shardId: string, generation: number): void {
    const connection = this.connections.get(shardId);
    if (!connection || connection.generation !== generation) return;
    for (const roomKey of this.shards.getRoomsForShard(shardId)) {
      const slot = this.rooms.get(roomKey);
      if (slot) this.emitStatus(slot, "disconnected");
    }
    this.scheduleReconnect(shardId);
  }

  private scheduleReconnect(shardId: string): void {
    const connection = this.connections.get(shardId);
    if (!connection || this.disposed || connection.reconnectTimer) return;
    const base = Math.min(
      this.reconnectBaseMs * 2 ** connection.retryCount,
      this.reconnectMaxMs,
    );
    connection.retryCount++;
    const delay = Math.round(base * (0.75 + Math.random() * 0.5));
    connection.reconnectTimer = setTimeout(() => {
      connection.reconnectTimer = null;
      void this.connectShard(shardId);
    }, delay);
  }

  private scheduleTicketRefresh(
    shardId: string,
    expiresAt: number,
    generation: number,
  ): void {
    const connection = this.connections.get(shardId);
    if (!connection) return;
    const refreshAt = Math.max(Date.now(), expiresAt * 1000 - 60_000);
    connection.ticketTimer = setTimeout(() => {
      if (connection.generation === generation) {
        void this.connectShard(shardId);
      }
    }, refreshAt - Date.now());
  }

  private reportError(shardId: string, error: Error): void {
    for (const roomKey of this.shards.getRoomsForShard(shardId)) {
      const slot = this.rooms.get(roomKey);
      if (!slot) continue;
      this.emitStatus(slot, "error");
      this.emitRoomError(slot, error);
    }
  }

  private emitStatus(slot: RoomSlot, status: CollabMqttStatus): void {
    slot.listeners.forEach((listener) => listener.onStatus(status));
  }

  private emitRoomError(slot: RoomSlot, error: Error): void {
    slot.listeners.forEach((listener) => listener.onError(error));
  }

  private closeConnection(shardId: string): void {
    const connection = this.connections.get(shardId);
    if (!connection) return;
    connection.generation++;
    this.clearConnectionTimers(connection);
    this.endClient(connection);
  }

  private clearConnectionTimers(connection: ShardConnection): void {
    for (const timer of [
      connection.reconnectTimer,
      connection.roomChangeTimer,
      connection.ticketTimer,
    ]) {
      if (timer) clearTimeout(timer);
    }
    connection.reconnectTimer = null;
    connection.roomChangeTimer = null;
    connection.ticketTimer = null;
  }

  private endClient(connection: ShardConnection): void {
    const client = connection.client;
    connection.client = null;
    if (client) client.end(true);
  }

  private documentTopic(
    environment: string,
    docType: string,
    docId: string,
    channel: string,
  ): string {
    return `hs/${environment}/d/${docType}/${docId}/${channel}`;
  }

  private defaultId(): string {
    return globalThis.crypto.randomUUID();
  }
}

let sharedManager: CollabMqttConnectionManager | null = null;

export function getCollabMqttConnectionManager(): CollabMqttConnectionManager {
  if (typeof window === "undefined") {
    throw new Error("MQTT collaboration is available only in the browser");
  }
  if (sharedManager) return sharedManager;

  const localEndpoint = process.env.NEXT_PUBLIC_COLLAB_LOCAL_ENDPOINT;
  if (localEndpoint) {
    const localSubject =
      process.env.NEXT_PUBLIC_COLLAB_LOCAL_SUBJECT || "local-user";
    sharedManager = new CollabMqttConnectionManager({
      async getSubject() {
        return localSubject;
      },
      async openSession(clientId, rooms) {
        const response = await fetch(new URL("/session", localEndpoint), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-collab-local-subject": localSubject,
          },
          body: JSON.stringify({ clientId, rooms }),
        });
        if (!response.ok) {
          throw new Error(
            `Local collaboration session failed (${response.status} ${response.statusText})`,
          );
        }
        return parseLocalSessionTicket(await response.json());
      },
      connect(url, options) {
        const endpoint = new URL(url);
        if (
          endpoint.searchParams.get("x-amz-customauthorizer-name") !==
          "local-collab"
        ) {
          return mqtt.connect(url, options);
        }
        const ticket = endpoint.searchParams.get("hs-ticket");
        const signature = endpoint.searchParams.get(
          "x-amz-customauthorizer-signature",
        );
        if (!ticket || !signature) {
          throw new Error("Local collaboration URL omitted signed credentials");
        }
        return mqtt.connect(url, {
          ...options,
          protocolVersion: 4,
          username: ticket,
          password: signature,
        });
      },
    });
    return sharedManager;
  }

  sharedManager = new CollabMqttConnectionManager({
    async getSubject() {
      const session = await fetchAuthSession();
      const subject = session.tokens?.idToken?.payload.sub;
      if (typeof subject !== "string" || !subject) {
        throw new Error("A signed-in Cognito subject is required");
      }
      return subject;
    },
    async openSession(clientId, rooms) {
      const response =
        await getAmplifyClient().mutations.openCollabSession({
          clientId,
          rooms,
        });
      if (response.errors?.length) {
        throw new AggregateError(
          response.errors.map((error) => new Error(error.message)),
          "Unable to open the collaboration session",
        );
      }
      if (!response.data) {
        throw new Error("openCollabSession returned no session");
      }
      const sessionRooms: CollabSessionTicket["rooms"] =
        response.data.rooms.flatMap((room) => {
        if (!room) return [];
        if (
          !room.docKey ||
          (room.mode !== "r" && room.mode !== "rw")
        ) {
          throw new Error("openCollabSession returned an invalid room");
        }
        return [{ docKey: room.docKey, mode: room.mode }];
        });
      return { ...response.data, rooms: sessionRooms };
    },
  });
  return sharedManager;
}
