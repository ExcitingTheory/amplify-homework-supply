import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import UnitContext from "../../../../context/unitContext";
import DictionaryContext from "../../../../context/dictionaryContext";
import CustomAIComponent from "./CustomAIComponent";

const mocks = vi.hoisted(() => ({ responseRecorder: vi.fn(() => vi.fn()) }));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}: ${Object.values(values).join(", ")}` : key,
}));
vi.mock("../../components/PlainTextAnswerInput", () => ({
  default: ({ onChange }: { onChange: (value: string) => void }) => (
    <input aria-label="answer input" onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock("../../components/WorkbookBlockEnhancements", () => ({
  WorkbookBlockEnhancements: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../../../../hooks/useResponseRecorder", () => ({
  useResponseRecorder: mocks.responseRecorder,
}));

const props = {
  className: { base: "exercise", focus: "focus" },
  format: "",
  nodeKey: "node-1",
  responseBlockId: "block-1",
  ids: ["question-1"],
  inputMode: "text" as const,
  allowedInput: ["text" as const],
  criteria: "",
};

function renderExercise(readOnly: boolean, data: unknown = {}) {
  const saveGrade = vi.fn();
  const dictionary = {
    dictionary: {}, filteredDictionary: {}, wordMapId: {}, wordMapPhrase: {},
    wordRefs: {}, filter: "", setFilter: () => {}, filterWords: () => {},
    searching: false, setSearching: () => {},
    questionBank: { "question-1": { prompt: "Explain light." } },
  };
  render(
    <UnitContext.Provider value={{ readOnly, grade: { id: "grade-1", data }, saveGrade }}>
      <DictionaryContext.Provider value={dictionary}>
        <CustomAIComponent {...props} />
      </DictionaryContext.Provider>
    </UnitContext.Provider>,
  );
  return saveGrade;
}

describe("CustomAIComponent display-only mode", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows unfinished prompts without answer controls or grade writes", () => {
    const saveGrade = renderExercise(true);
    expect(screen.getByText(/Explain light/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(saveGrade).not.toHaveBeenCalled();
    expect(mocks.responseRecorder).not.toHaveBeenCalled();
  });

  it("shows saved responses and feedback from serialized grade data", () => {
    const saveGrade = renderExercise(true, JSON.stringify({
      "block-1": {
        complete: true,
        userResponse: "Plants use light.",
        results: { "question-1": { score: 90, reason: "Good explanation." } },
      },
    }));
    expect(screen.getByText(/Plants use light/)).toBeTruthy();
    expect(screen.getByText("Good explanation.")).toBeTruthy();
    expect(screen.getByText("customAIComponent.score: 90")).toBeTruthy();
    expect(saveGrade).not.toHaveBeenCalled();
  });

  it("keeps the normal learner workbook answer input interactive", () => {
    renderExercise(false);
    const input = screen.getByRole("textbox", { name: "answer input" });
    fireEvent.change(input, { target: { value: "Light" } });
    expect((input as HTMLInputElement).value).toBe("Light");
  });

  it("reports invalid stored grade data without mounting answer controls", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderExercise(true, "{invalid");
      expect(screen.getByRole("alert").textContent).toBe("status.error");
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
