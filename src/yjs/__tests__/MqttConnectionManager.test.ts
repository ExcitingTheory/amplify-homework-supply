import { afterEach, describe, expect, it, vi } from "vitest";
import type { MqttClient } from "mqtt";
import {
  CollabMqttConnectionManager,
  type CollabSessionTicket,
} from "../mqttConnectionManager";

type Listener = (...args: unknown[]) => void;

class FakeMqttClient {
  connected = false;
  subscribedTopics: string[] = [];
  published: Array<{
    topic: string;
    payload: Uint8Array;
    options: {
      qos: number;
      retain: boolean;
      properties?: { userProperties?: Record<string, string | string[]> };
    };
  }> = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  on(event: string, listener: Listener): this {
    const listeners = this.listeners.get(event) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(event, listeners);
    return this;
  }

  subscribe(
    topics: string[],
    _options: { qos: number },
    callback: (error?: Error | null) => void,
  ): this {
    this.subscribedTopics = topics;
    callback();
    return this;
  }

  publish(
    topic: string,
    payload: Uint8Array,
    options: {
      qos: number;
      retain: boolean;
      properties?: { userProperties?: Record<string, string | string[]> };
    },
    callback: (error?: Error | null) => void,
  ): this {
    this.published.push({ topic, payload, options });
    callback();
    return this;
  }

  end(): this {
    this.connected = false;
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    if (event === "connect") this.connected = true;
    for (const listener of this.listeners.get(event) ?? []) {
      listener(...args);
    }
  }
}

function session(
  rooms: CollabSessionTicket["rooms"],
): CollabSessionTicket {
  const expiresAt = Math.floor(Date.now() / 1000) + 900;
  return {
    ticket: `v1~sandbox~subject~subject.client~100~${expiresAt}~ticket~unit:one:rw`,
    signature: "signature+/=",
    expiresAt,
    endpoint: "a1b2c3-ats.iot.us-east-1.amazonaws.com",
    authorizerName: "hsCollab",
    tokenKeyName: "hs-ticket",
    rooms,
  };
}

describe("CollabMqttConnectionManager", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens a ticketed MQTT 5 connection and publishes binary payloads", async () => {
    vi.useFakeTimers();
    const client = new FakeMqttClient();
    let url = "";
    let connectOptions: Record<string, unknown> = {};
    const openSession = vi.fn(async () => session([{ docKey: "unit:one", mode: "rw" }]));
    const manager = new CollabMqttConnectionManager({
      getSubject: async () => "subject",
      openSession,
      createId: () => "client",
      roomChangeDebounceMs: 1,
      connect: (nextUrl, options) => {
        url = nextUrl;
        connectOptions = options as unknown as Record<string, unknown>;
        queueMicrotask(() => client.emit("connect"));
        return client as unknown as MqttClient;
      },
    });

    const onMessage = vi.fn();
    const unsubscribe = manager.openRoom("unit:one", {
      onMessage,
      onStatus: vi.fn(),
      onError: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(1);

    expect(openSession).toHaveBeenCalledWith(
      "subject.client",
      ["unit:one"],
    );
    expect(decodeURIComponent(url)).toContain(
      "x-amz-customauthorizer-signature=signature+/=",
    );
    expect(url).toContain("hs-ticket=");
    expect(connectOptions).toMatchObject({
      clientId: "subject.client",
      protocolVersion: 5,
      clean: true,
      reconnectPeriod: 0,
      resubscribe: false,
      binary: true,
    });
    expect(client.subscribedTopics).toEqual([
      "hs/sandbox/d/unit/one/+",
      "hs/sandbox/c/subject.client/i",
    ]);

    const payload = Uint8Array.from([0, 1, 128, 255]);
    await manager.publish("unit:one", "u", payload);
    expect(client.published).toHaveLength(1);
    expect(client.published[0].topic).toBe("hs/sandbox/d/unit/one/u");
    expect(Array.from(client.published[0].payload)).toEqual(Array.from(payload));
    expect(client.published[0].options.properties?.userProperties).toEqual({
      collabClientId: "subject.client",
    });

    unsubscribe();
    manager.dispose();
  });

  it("rejects state publishes to a read-only room", async () => {
    vi.useFakeTimers();
    const client = new FakeMqttClient();
    const manager = new CollabMqttConnectionManager({
      getSubject: async () => "subject",
      openSession: async () => session([{ docKey: "unit:one", mode: "r" }]),
      createId: () => "client",
      roomChangeDebounceMs: 1,
      connect: (_url, _options) => {
        queueMicrotask(() => client.emit("connect"));
        return client as unknown as MqttClient;
      },
    });

    const unsubscribe = manager.openRoom("unit:one", {
      onMessage: vi.fn(),
      onStatus: vi.fn(),
      onError: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(1);
    await expect(
      manager.publish("unit:one", "p", Uint8Array.from([1])),
    ).rejects.toThrow("read-only");
    expect(client.published).toHaveLength(0);

    unsubscribe();
    manager.dispose();
  });

  it("filters this MQTT connection's echoed publications by client metadata", async () => {
    vi.useFakeTimers();
    const client = new FakeMqttClient();
    const onMessage = vi.fn();
    const manager = new CollabMqttConnectionManager({
      getSubject: async () => "subject",
      openSession: async () => session([{ docKey: "unit:one", mode: "rw" }]),
      createId: () => "client",
      roomChangeDebounceMs: 1,
      connect: (_url, _options) => {
        queueMicrotask(() => client.emit("connect"));
        return client as unknown as MqttClient;
      },
    });

    const unsubscribe = manager.openRoom("unit:one", {
      onMessage,
      onStatus: vi.fn(),
      onError: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(1);
    const topic = "hs/sandbox/d/unit/one/u";
    const payload = Uint8Array.from([1]);

    client.emit("message", topic, payload, {
      properties: { userProperties: { collabClientId: "subject.client" } },
    });
    expect(onMessage).not.toHaveBeenCalled();

    client.emit("message", topic, payload, {
      properties: { userProperties: { collabClientId: "other-client" } },
    });
    expect(onMessage).toHaveBeenCalledWith(topic, payload);

    unsubscribe();
    manager.dispose();
  });

  it("keeps each ticket within the 49-document subscription allocation", async () => {
    vi.useFakeTimers();
    const clients: FakeMqttClient[] = [];
    const connectionOptions: Array<Record<string, unknown>> = [];
    const ticketRoomCounts: number[] = [];
    let id = 0;
    const manager = new CollabMqttConnectionManager({
      getSubject: async () => "subject",
      openSession: async (_clientId, rooms) => {
        ticketRoomCounts.push(rooms.length);
        return session(rooms.map((docKey) => ({ docKey, mode: "rw" as const })));
      },
      createId: () => `id-${++id}`,
      roomChangeDebounceMs: 1,
      connect: (_url, options) => {
        const client = new FakeMqttClient();
        clients.push(client);
        connectionOptions.push(options as unknown as Record<string, unknown>);
        queueMicrotask(() => client.emit("connect"));
        return client as unknown as MqttClient;
      },
    });

    const unsubscribe = Array.from({ length: 50 }, (_, index) =>
      manager.openRoom(`unit:unit-${index}`, {
        onMessage: vi.fn(),
        onStatus: vi.fn(),
        onError: vi.fn(),
      }),
    );
    await vi.advanceTimersByTimeAsync(1);

    expect(ticketRoomCounts.sort((left, right) => left - right)).toEqual([
      1, 49,
    ]);
    expect(clients).toHaveLength(2);
    expect(
      connectionOptions.every(
        (options) =>
          options.protocolVersion === 5 &&
          options.subscribeBatchSize === 8,
      ),
    ).toBe(true);

    unsubscribe.forEach((closeRoom) => closeRoom());
    manager.dispose();
  });
});
