import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import UnitContext from "../../../../context/unitContext";
import ToolBarRoPlugin from "../ToolBarRoPlugin";

const { toolbarPortalRef, viewport } = vi.hoisted(() => ({
  toolbarPortalRef: { current: null as HTMLDivElement | null },
  viewport: { mobile: false },
}));

vi.mock("@mui/material", async (importOriginal) => ({
  ...await importOriginal<typeof import("@mui/material")>(),
  useMediaQuery: () => viewport.mobile,
}));
vi.mock("../../../../context/unitContext", async () => {
  const { createContext } = await import("react");
  return { default: createContext({}) };
});
vi.mock("../../../../context/sectionContext", async () => {
  const { createContext } = await import("react");
  return { default: createContext({}) };
});
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("../../../AppShellContext", () => ({
  useAppShell: () => ({ toolbarPortalRef, appBarHeight: 48 }),
}));
vi.mock("../../../../hooks/useToolbarScroll", () => ({
  useToolbarScroll: () => ({
    toolbarRef: { current: null },
    showLeftArrow: false,
    showRightArrow: false,
    scrollToolbar: vi.fn(),
  }),
}));
vi.mock("../../../../context/gamificationContext", () => ({
  useXP: () => ({ xpLogs: [] }),
}));
vi.mock("../../../Workbook/ConnectionStatus", () => ({ ConnectionStatus: () => null }));
vi.mock("../../../Workbook/WorkbookPresenceBar", () => ({ WorkbookPresenceBar: () => null }));
vi.mock("../../../Gamification/StreakIndicator", () => ({ StreakIndicator: () => null }));
vi.mock("../../../GlobalSearchBar", () => ({ default: () => <input aria-label="global search" /> }));

afterEach(() => {
  cleanup();
  toolbarPortalRef.current?.remove();
  toolbarPortalRef.current = null;
  viewport.mobile = false;
});

describe("mobile workbook toolbar", () => {
  it("keeps the review action out of the toolbar actions menu", () => {
    viewport.mobile = true;
    toolbarPortalRef.current = document.createElement("div");
    document.body.append(toolbarPortalRef.current);
    render(
      <UnitContext.Provider value={{ unit: { id: "biology" }, recentGrades: [{ id: "grade" }], rubric: [] }}>
        <ToolBarRoPlugin />
      </UnitContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "toolBarRoPlugin.actions" }));
    expect(screen.queryByRole("link", { name: "workbook.reviewAnswers" })).toBeNull();
  });

  it("opens and closes mobile search without another sticky search row", () => {
    viewport.mobile = true;
    toolbarPortalRef.current = document.createElement("div");
    document.body.append(toolbarPortalRef.current);
    render(<ToolBarRoPlugin />);
    fireEvent.click(screen.getByRole("button", { name: "common.search" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "actions.close" }));
  });
});
