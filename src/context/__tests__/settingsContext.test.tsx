import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { Settings, observers } = vi.hoisted(() => ({
  observers: [] as any[],
  Settings: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    observeQuery: vi.fn(),
  },
}));
vi.mock("../../utils/amplifyClient", () => ({
  getAmplifyClient: () => ({ models: { Settings } }),
}));

import AuthContext from "../authContext";
import SettingsContext, {
  SettingsProvider,
  findOwnSettings,
} from "../settingsContext";

const mine = { id: "mine", owner: "emma", _version: 3, showAntiBadgesOnProfile: false };
const theirs = { id: "theirs", owner: "liam", _version: 9, showAntiBadgesOnProfile: true };

let context: any;
const Probe = () => {
  context = React.useContext(SettingsContext as any);
  return <p>{context.settings?.id ?? "none"}</p>;
};
const renderSettings = () =>
  render(
    <AuthContext.Provider
      value={{ isLoading: false, user: { attributes: { sub: "emma" } } } as any}
    >
      <SettingsProvider>
        <Probe />
      </SettingsProvider>
    </AuthContext.Provider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  observers.length = 0;
  Settings.list.mockResolvedValue({ data: [theirs, mine] });
  Settings.observeQuery.mockReturnValue({
    subscribe: (observer: any) => {
      observers.push(observer);
      return { unsubscribe: vi.fn() };
    },
  });
});

describe("findOwnSettings", () => {
  it("matches the owner by sub, however it is stored", () => {
    expect(findOwnSettings([theirs, mine], "emma")).toBe(mine);
    expect(findOwnSettings([{ ...mine, owner: "emma::emma" }], "emma")?.id).toBe("mine");
    expect(findOwnSettings([theirs, null], "emma")).toBeNull();
    expect(findOwnSettings([mine], undefined)).toBeNull();
  });
});

describe("SettingsProvider", () => {
  it("loads the user's own record when others come first", async () => {
    renderSettings();
    expect(await screen.findByText("mine")).toBeTruthy();
    expect(Settings.create).not.toHaveBeenCalled();
  });

  it("creates a record for a new user even when other users have one", async () => {
    Settings.list.mockResolvedValue({ data: [theirs] });
    Settings.create.mockResolvedValue({ data: { id: "new", owner: "emma", _version: 1 } });
    renderSettings();
    expect(await screen.findByText("new")).toBeTruthy();
  });

  it("does not create a second record when loading fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    Settings.list.mockResolvedValue({ data: [], errors: [{ message: "denied" }] });
    renderSettings();
    await waitFor(() => expect(context.isLoading).toBe(false));
    expect(Settings.create).not.toHaveBeenCalled();
  });

  it("saves to the user's own record", async () => {
    Settings.update.mockResolvedValue({
      data: { ...mine, _version: 4, showAntiBadgesOnProfile: true },
    });
    renderSettings();
    await screen.findByText("mine");
    await act(() => context.updateSettings({ showAntiBadgesOnProfile: true }));
    expect(Settings.update).toHaveBeenCalledWith({
      id: "mine",
      _version: 4,
      showAntiBadgesOnProfile: true,
    });
    expect(context.settings.showAntiBadgesOnProfile).toBe(true);
  });

  it("rejects a refused save instead of hiding it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    Settings.update.mockResolvedValue({ data: null, errors: [{ message: "Not Authorized" }] });
    renderSettings();
    await screen.findByText("mine");
    await expect(context.updateSettings({ reducedMotion: true })).rejects.toThrow("Not Authorized");
  });

  it("applies live updates to its own record", async () => {
    renderSettings();
    await screen.findByText("mine");
    act(() =>
      observers[0].next({
        items: [{ ...mine, _version: 5, showAntiBadgesOnProfile: true }],
      }),
    );
    expect(context.settings.showAntiBadgesOnProfile).toBe(true);
  });
});
