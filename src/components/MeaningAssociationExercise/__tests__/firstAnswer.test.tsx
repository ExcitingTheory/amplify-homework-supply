import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, fallback?: string) =>
    typeof fallback === "string" ? fallback : key,
}));

const mounts = vi.hoisted(() => ({ learn: 0 }));

vi.mock("../Learn", async () => {
  const ReactModule = await import("react");
  return {
    Learn: ({ onProgressChange }: { onProgressChange?: (mode: string, progress: unknown) => void }) => {
      ReactModule.useEffect(() => {
        mounts.learn += 1;
      }, []);
      return (
        <button
          type="button"
          onClick={() => onProgressChange?.("learn", { percentComplete: 0.5, attemptsCount: 1, accuracy: 1 })}
        >
          Match one
        </button>
      );
    },
  };
});

vi.mock("../Easy", () => ({ Easy: () => <div data-testid="easy-mode" /> }));
vi.mock("../Hard", () => ({ Hard: () => <div data-testid="hard-mode" /> }));
vi.mock("../DndWrapper", () => ({
  DndWrapper: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../Editor3/components/ExerciseBlockCard", () => ({
  ExerciseBlockCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../Editor3/components/ExerciseProgressMeters", () => ({
  ExerciseProgressMeters: ({ percentComplete }: { percentComplete: number }) => (
    <div data-testid="progress">{Math.round(percentComplete)}</div>
  ),
}));
vi.mock("../../../utils/serverGrading", () => ({
  gradeAnswer: vi.fn(async () => ({ result: { pending: true } })),
}));

import MeaningAssociationExercise from "../index";
import UnitContext from "../../../context/unitContext";

function Harness({ grade }: { grade: { id: string; data: string } | null }) {
  return (
    <UnitContext.Provider value={{ grade, retryEnabled: true, saveGrade: vi.fn() } as any}>
      <MeaningAssociationExercise nodeKey="meaning-block" wordIDs={[]} />
    </UnitContext.Provider>
  );
}

describe("meaning association first answer", () => {
  it("keeps the match when the first answer creates the grade", () => {
    mounts.learn = 0;
    const { rerender } = render(<Harness grade={null} />);
    expect(mounts.learn).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Match one" }));
    const progress = screen.getByTestId("progress").textContent;
    expect(progress).not.toBe("0");

    act(() => rerender(<Harness grade={{ id: "grade-1", data: "{}" }} />));
    expect(mounts.learn).toBe(1);
    expect(screen.getByTestId("progress").textContent).toBe(progress);
  });

  it("starts over for a different grade", () => {
    mounts.learn = 0;
    const { rerender } = render(<Harness grade={{ id: "grade-1", data: "{}" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Match one" }));

    act(() => rerender(<Harness grade={{ id: "grade-2", data: "{}" }} />));
    expect(mounts.learn).toBe(2);
  });

  it("restores the saved mode on load but not over the learner's own choice", () => {
    const withTab = (tabIndex: string) => ({
      id: "grade-1",
      data: JSON.stringify({ "meaning-block": { tabIndex } }),
    });
    const { rerender } = render(<Harness grade={null} />);
    act(() => rerender(<Harness grade={withTab("easy")} />));
    expect(screen.getByTestId("easy-mode")).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: /hard/i }));
    expect(screen.getByTestId("hard-mode")).toBeVisible();

    // The next answer saves its tab, then a late server copy of the grade
    // from the answer before still carries the earlier one.
    act(() => rerender(<Harness grade={withTab("hard")} />));
    act(() => rerender(<Harness grade={withTab("easy")} />));
    expect(screen.getByTestId("hard-mode")).toBeVisible();
  });
});
