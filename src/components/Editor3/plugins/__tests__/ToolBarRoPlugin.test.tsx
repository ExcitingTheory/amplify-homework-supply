import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import UnitContext from "../../../../context/unitContext";
import ToolBarRoPlugin from "../ToolBarRoPlugin";

const { toolbarPortalRef } = vi.hoisted(() => ({
  toolbarPortalRef: { current: null as HTMLDivElement | null },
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
vi.mock("@/i18n/navigation", async () => {
  const { forwardRef } = await import("react");
  return {
    Link: forwardRef<HTMLAnchorElement, React.ComponentProps<"a">>(
      function Link(props, ref) {
        return <a {...props} ref={ref} />;
      },
    ),
  };
});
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
vi.mock("../../../GlobalSearchBar", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  toolbarPortalRef.current?.remove();
  toolbarPortalRef.current = null;
});

describe("workbook review toolbar action", () => {
  it.each([0, 1])("shows the review link only with previous grades (%i)", (gradeCount) => {
    const toolbar = document.createElement("div");
    toolbarPortalRef.current = toolbar;
    document.body.append(toolbar);
    const value = {
      unit: { id: "biology", name: "Biology" },
      recentGrades: Array.from({ length: gradeCount }, () => ({ id: "grade-1" })),
      finishedQuestions: 0,
      rubric: [],
    };
    render(
      <UnitContext.Provider value={value}>
        <ToolBarRoPlugin />
      </UnitContext.Provider>,
    );
    const link = screen.queryByRole("link", { name: "workbook.reviewAnswers" });
    if (gradeCount) {
      expect(link?.getAttribute("href")).toBe("/workbook/biology/review");
      expect(toolbar.contains(link)).toBe(true);
    } else {
      expect(link).toBeNull();
    }
  });
});
