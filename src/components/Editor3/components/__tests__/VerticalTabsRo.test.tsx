import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import UnitContext from "../../../../context/unitContext";
import VerticalTabsRo from "../VerticalTabsRo";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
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
vi.mock("../TableOfContents", () => ({ default: () => <div>Contents</div> }));
vi.mock("../GradeHistory", () => ({ default: () => <div>History</div> }));
vi.mock("../WorkbookSettings", () => ({ default: () => <div>Settings</div> }));
vi.mock("../../../ChatSidebar", () => ({ default: () => <div>Chat</div> }));

afterEach(cleanup);

describe("workbook vertical tabs", () => {
  it.each([0, 1])("offers review in the tab bar only with previous grades (%i)", (gradeCount) => {
    render(
      <UnitContext.Provider value={{
        unit: { id: "biology" },
        recentGrades: Array.from({ length: gradeCount }, () => ({ id: "grade" })),
      }}>
        <VerticalTabsRo open={false} setOpen={vi.fn()} value={0} setValue={vi.fn()} />
      </UnitContext.Provider>,
    );

    const tabs = screen.getByRole("tablist");
    const review = screen.queryByRole("link", { name: "workbook.reviewAnswers" });
    if (gradeCount) {
      expect(review?.getAttribute("href")).toBe("/workbook/biology/review");
    } else {
      expect(review).toBeNull();
    }
    expect(within(tabs).getAllByRole("tab")).toHaveLength(4);
    if (review) {
      expect(tabs.closest(".MuiTabs-root")?.parentElement?.contains(review)).toBe(true);
    }
  });

  it("keeps the existing tabs functional", () => {
    const setOpen = vi.fn();
    const setValue = vi.fn();
    render(
      <UnitContext.Provider value={{ unit: { id: "biology" }, recentGrades: [{ id: "grade" }] }}>
        <VerticalTabsRo open={false} setOpen={setOpen} value={0} setValue={setValue} />
      </UnitContext.Provider>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "verticalTabsRo.previousAttempts" }));
    expect(setOpen).toHaveBeenCalledWith(true);
    expect(setValue).toHaveBeenCalledWith(1);
  });

  it("does not offer review without a workbook id", () => {
    render(
      <UnitContext.Provider value={{ unit: {}, recentGrades: [{ id: "grade" }] }}>
        <VerticalTabsRo open={false} setOpen={vi.fn()} value={0} setValue={vi.fn()} />
      </UnitContext.Provider>,
    );
    expect(screen.queryByRole("link", { name: "workbook.reviewAnswers" })).toBeNull();
  });
});
