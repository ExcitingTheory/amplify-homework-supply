import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  let roomEvents: unknown;
  const manager = {
    openRoom: vi.fn((_docKey: string, events: unknown) => {
      roomEvents = events;
      return vi.fn();
    }),
    publish: vi.fn(async () => {}),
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

import type { CollabMqttRoomEvents } from "../mqttConnectionManager";
import { useWorkbookCollaboration } from "../workbookHooks";

describe("workbook connection status", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("tracks connection and sync status from MQTT", async () => {
    mocks.loadHistory.mockResolvedValue({
      stateVector: Uint8Array.of(0),
      updates: [],
    });

    const { result, unmount } = renderHook(() =>
      useWorkbookCollaboration({
        gradeId: "grade-1",
        user: { username: "student", role: "student" },
      }),
    );
    const events = mocks.getRoomEvents() as CollabMqttRoomEvents;

    await act(async () => {
      events.onStatus("connected");
      await Promise.resolve();
    });
    expect(result.current.isConnected).toBe(true);

    await act(async () => {
      events.onStatus("disconnected");
      await Promise.resolve();
    });
    expect(result.current.isConnected).toBe(false);
    expect(result.current.isSynced).toBe(false);

    const provider = result.current.provider;
    unmount();
    provider?.destroy();
  });
});
