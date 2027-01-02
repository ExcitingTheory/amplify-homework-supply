import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useColorMode } from "./useColorMode";

const { setMode } = vi.hoisted(() => ({ setMode: vi.fn() }));

vi.mock("@mui/material/styles", () => ({
  useColorScheme: () => ({ mode: undefined, setMode }),
}));

vi.mock("../context/settingsContext", async () => {
  const { createContext } = await import("react");
  return { default: createContext(undefined) };
});

describe("useColorMode", () => {
  it("persists the selected mode without resolving system to a color", () => {
    const { result } = renderHook(() => useColorMode());

    act(() => result.current.setColorMode("auto"));
    expect(setMode).toHaveBeenLastCalledWith("system");
    expect(document.cookie).toContain("mui-color-scheme=system");

    act(() => result.current.setColorMode("dark"));
    expect(setMode).toHaveBeenLastCalledWith("dark");
    expect(document.cookie).toContain("mui-color-scheme=dark");
  });
});
