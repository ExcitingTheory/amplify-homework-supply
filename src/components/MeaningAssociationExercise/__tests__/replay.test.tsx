import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, fallback?: string) =>
    typeof fallback === "string" ? fallback : key,
}));

vi.mock("../Easy", () => ({
  Easy: ({ readOnly }: { readOnly: boolean }) => (
    <div data-testid="easy-mode" data-readonly={String(readOnly)} />
  ),
}));

vi.mock("../Hard", () => ({
  Hard: ({ readOnly }: { readOnly: boolean }) => (
    <div data-testid="hard-mode" data-readonly={String(readOnly)} />
  ),
}));

vi.mock("../Learn", () => ({
  Learn: ({ readOnly }: { readOnly: boolean }) => (
    <div data-testid="learn-mode" data-readonly={String(readOnly)} />
  ),
}));

vi.mock("../DndWrapper", () => ({
  DndWrapper: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("../../Editor3/components/ExerciseBlockCard", () => ({
  ExerciseBlockCard: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("../../Editor3/components/ExerciseProgressMeters", () => ({
  ExerciseProgressMeters: () => null,
}));

vi.mock("../../../utils/serverGrading", () => ({
  gradeAnswer: vi.fn(async () => ({ result: { pending: true } })),
}));

import MeaningAssociationExercise from "../index";
import UnitContext from "../../../context/unitContext";
import DictionaryContext from "../../../context/dictionaryContext";
import { blockRefs } from "../../../utils/gradedBlocks";

const completedGrade = {
  id: "grade-1",
  data: JSON.stringify({
    "meaning-block": {
      complete: true,
      tabIndex: "learn",
      learn: { complete: true, percentComplete: 1 },
      easy: { complete: true, percentComplete: 1 },
      hard: { complete: true, percentComplete: 1 },
    },
  }),
};

function renderCompletedExercise(
  retryEnabled: boolean,
  saveGrade = vi.fn(async (_data: Record<string, unknown>) => {}),
) {
  function Exercise() {
    const [grade, setGrade] = React.useState(completedGrade);
    const handleSave = async (data: Record<string, unknown>) => {
      await saveGrade(data);
      setGrade((current) => ({
        ...current,
        data: JSON.stringify({
          ...JSON.parse(current.data),
          ...data,
        }),
      }));
    };

    return (
      <UnitContext.Provider
        value={{ grade, retryEnabled, saveGrade: handleSave } as any}
      >
        <MeaningAssociationExercise nodeKey="meaning-block" wordIDs={[]} />
      </UnitContext.Provider>
    );
  }

  return {
    saveGrade,
    ...render(<Exercise />),
  };
}

describe("meaning association replay", () => {
  it("displays unfinished modes without enabling answer or replay controls in review mode", () => {
    const saveGrade = vi.fn();
    render(
      <UnitContext.Provider value={{ grade: { id: "grade-1", data: "{}" }, retryEnabled: true, readOnly: true, saveGrade } as any}>
        <MeaningAssociationExercise nodeKey="meaning-block" wordIDs={[]} />
      </UnitContext.Provider>,
    );
    expect(screen.getByText("studentResponses.noMatchingAttemptsAvailable")).toBeInTheDocument();
    expect(screen.queryByTestId("learn-mode")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
    expect(saveGrade).not.toHaveBeenCalled();
  });

  it("shows saved attempts as display-only text", () => {
    const grade = {
      id: "grade-1",
      data: { "meaning-block": { learn: { attemptedAnswers: { word1: ["word2"] } } } },
    };
    const saveGrade = vi.fn();
    render(
      <DictionaryContext.Provider value={{ wordMapId: {
        word1: { definition: "A cell structure" },
        word2: { phrase: "nucleus" },
      } } as any}>
        <UnitContext.Provider value={{ grade, readOnly: true, saveGrade } as any}>
          <MeaningAssociationExercise nodeKey="meaning-block" wordIDs={[]} />
        </UnitContext.Provider>
      </DictionaryContext.Provider>,
    );
    expect(screen.getByText("A cell structure: nucleus")).toBeInTheDocument();
    expect(screen.queryByTestId("learn-mode")).not.toBeInTheDocument();
    expect(saveGrade).not.toHaveBeenCalled();
  });

  it("does not offer replay for a completed exercise in review mode", () => {
    render(
      <UnitContext.Provider value={{ grade: completedGrade, retryEnabled: true, readOnly: true, saveGrade: vi.fn() } as any}>
        <MeaningAssociationExercise nodeKey="meaning-block" wordIDs={[]} />
      </UnitContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
  });

  it("keeps every completed mode read-only when replay is disabled", () => {
    renderCompletedExercise(false);

    for (const mode of ["learn-mode", "easy-mode", "hard-mode"]) {
      expect(screen.getByTestId(mode)).toHaveAttribute("data-readonly", "true");
    }
    expect(
      screen.queryByRole("button", { name: "Replay" }),
    ).not.toBeInTheDocument();
  });

  it("resets the completed block and unlocks its modes", async () => {
    const saveGrade = vi.fn(async (_data: Record<string, unknown>) => {});
    renderCompletedExercise(true, saveGrade);

    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    // Saved under the block's ref from the unit content; the old node key
    // is only read.
    await waitFor(() =>
      expect(saveGrade).toHaveBeenCalledWith({
        [blockRefs.meaningAssociation({ wordIDs: [] })]: { tabIndex: "learn" },
      }),
    );
    await waitFor(() => {
      for (const mode of ["learn-mode", "easy-mode", "hard-mode"]) {
        expect(screen.getByTestId(mode)).toHaveAttribute(
          "data-readonly",
          "false",
        );
      }
    });
  });
});
