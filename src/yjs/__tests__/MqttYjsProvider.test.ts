import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  decodeCollabFrame,
  encodeControlFrame,
  encodeSyncUpdate,
} from "../mqttCodec";
import type { CollabMqttRoomEvents } from "../mqttConnectionManager";
import { PeerReviewRoomProvider } from "../PeerReviewRoomProvider";

const mocks = vi.hoisted(() => {
  let roomEvents: unknown;
  const manager = {
    openRoom: vi.fn((_docKey: string, events: unknown) => {
      roomEvents = events;
      return vi.fn();
    }),
    publish: vi.fn(
      async (_docKey: string, _channel: string, _payload: Uint8Array) => {},
    ),
  };
  return {
    manager,
    getRoomEvents: () => roomEvents,
    loadHistory: vi.fn(),
  };
});

vi.mock("../mqttConnectionManager", () => ({
  getCollabMqttConnectionManager: () => mocks.manager,
}));
vi.mock("../collabHistoryClient", () => ({
  loadCollabHistory: mocks.loadHistory,
}));

import { YjsDocProvider } from "../YjsProvider";

describe("YjsDocProvider MQTT provider", () => {
  let provider: YjsDocProvider | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.manager.openRoom.mockClear();
    mocks.manager.publish.mockReset().mockResolvedValue();
    mocks.loadHistory.mockReset().mockResolvedValue({
      stateVector: Uint8Array.of(0),
      updates: [],
    });
  });

  afterEach(() => {
    provider?.destroy();
    provider = null;
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("connects through MQTT", () => {
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });

    expect(mocks.manager.openRoom).toHaveBeenCalledWith(
      "unit:unit-1",
      expect.any(Object),
    );
  });

  it("loads history, requests peer sync, and sends binary live and persistence frames", async () => {
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });
    provider.getText("body").insert(0, "offline edit");

    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onStatus("connected");
    await vi.advanceTimersByTimeAsync(0);

    const published = mocks.manager.publish.mock.calls;
    const request = published.find(([, channel]) => channel === "q");
    expect(request).toBeDefined();
    expect(decodeCollabFrame(request?.[2] as Uint8Array).type).toBe(
      "syncRequest",
    );
    expect(published.some(([, channel]) => channel === "u")).toBe(true);
    expect(published.some(([, channel]) => channel === "a")).toBe(true);
    expect(published.some(([, channel]) => channel === "p")).toBe(true);
  });

  it("loads history for a late joiner when no peer is available", async () => {
    const historyDoc = new Y.Doc();
    historyDoc.getText("body").insert(0, "history-only");
    const historyUpdate = Y.encodeStateAsUpdate(historyDoc);
    mocks.loadHistory.mockResolvedValueOnce({
      stateVector: Y.encodeStateVector(historyDoc),
      updates: [historyUpdate],
    });
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });

    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onStatus("connected");
    await vi.advanceTimersByTimeAsync(0);

    expect(provider.getText("body").toString()).toBe("history-only");
    expect(mocks.manager.publish.mock.calls.some(([, channel]) => channel === "q"))
      .toBe(true);
    historyDoc.destroy();
  });

  it("publishes edits made while disconnected after reconnecting", async () => {
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });
    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onStatus("connected");
    await vi.advanceTimersByTimeAsync(0);
    mocks.manager.publish.mockClear();

    events.onStatus("disconnected");
    provider.getText("body").insert(0, "offline reconnect edit");
    events.onStatus("connected");
    await vi.advanceTimersByTimeAsync(0);

    const published = mocks.manager.publish.mock.calls;
    expect(published.some(([, channel]) => channel === "u")).toBe(true);
    expect(published.some(([, channel]) => channel === "p")).toBe(true);
  });

  it("clears local document content when collaboration access is revoked", async () => {
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });
    provider.getText("body").insert(0, "private text");

    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onMessage(
      "hs/sandbox/c/subject.client/i",
      encodeControlFrame({ kind: "revoked", docKey: "unit:unit-1" }),
    );
    await Promise.resolve();

    expect(provider.getText("body").toString()).toBe("");
    expect(provider.isConnected()).toBe(false);
  });

  it("does not persist updates received from another Yjs client", async () => {
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });

    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onStatus("connected");
    await vi.advanceTimersByTimeAsync(0);

    const remoteDoc = new Y.Doc();
    remoteDoc.getText("body").insert(0, "peer edit");
    events.onMessage(
      "hs/sandbox/d/unit/unit-1/u",
      encodeSyncUpdate(Y.encodeStateAsUpdate(remoteDoc)),
    );

    await vi.advanceTimersByTimeAsync(2_000);

    expect(
      mocks.manager.publish.mock.calls.some(([, channel]) => channel === "p"),
    ).toBe(false);
    remoteDoc.destroy();
  });

  it("ignores reset controls for other documents on the shared inbox", async () => {
    provider = new YjsDocProvider({
      docName: "unit-unit-1",
      collabDocKey: "unit:unit-1",
      connect: true,
      persistence: false,
    });
    provider.getText("body").insert(0, "private text");

    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onMessage(
      "hs/sandbox/c/subject.client/i",
      encodeControlFrame({
        kind: "reset",
        reason: "corrupt update",
        docKey: "unit:unit-2",
      }),
    );
    await Promise.resolve();

    expect(provider.getText("body").toString()).toBe("private text");
  });

  it("forwards retract controls to peer-review listeners", () => {
    const peerProvider = new PeerReviewRoomProvider({
      roomId: "room-1",
      gradeId: "grade-1",
      user: { username: "reviewer", role: "student" },
      connect: true,
      persistence: false,
    });
    provider = peerProvider;
    const onRetract = vi.fn();
    peerProvider.onRetract(onRetract);

    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;
    events.onMessage(
      "hs/sandbox/c/subject.client/i",
      encodeControlFrame({ kind: "retract", messageId: "message-1" }),
    );

    expect(onRetract).toHaveBeenCalledWith("message-1");
    expect(peerProvider.isRetracted("message-1")).toBe(true);
  });
});
