import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import UnitContext from "../../../../context/unitContext";
import DictionaryContext from "../../../../context/dictionaryContext";
import CustomAnswerComponent from "./CustomAnswerComponent";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), recorder: vi.fn(), getUrl: vi.fn() }));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("../../../../hooks/useVerifyContext", () => ({
  useVerifyContext: mocks.verify,
}));
vi.mock("../../../../hooks/useResponseRecorder", () => ({
  useResponseRecorder: mocks.recorder,
}));
vi.mock("../../../../utils/getCachedUrl", () => ({ default: mocks.getUrl }));

function renderReview(direction = "question-to-answer", data: unknown = {}, audio = false) {
  const saveGrade = vi.fn();
  const dictionary = {
    dictionary: {}, filteredDictionary: {}, wordMapId: {}, wordMapPhrase: {},
    wordRefs: {}, filter: "", setFilter: () => {}, filterWords: () => {},
    searching: false, setSearching: () => {},
    questionBank: { "q-1": {
      prompt: "What is the question?", answer: "Given answer",
      audio: ["question.mp3"], answerAudio: ["answer.mp3"],
    } },
  };
  render(
    <UnitContext.Provider value={{ readOnly: true, grade: { data }, saveGrade }}>
      <DictionaryContext.Provider value={dictionary}>
        <CustomAnswerComponent
          className={{ base: "exercise", focus: "focus" }}
          nodeKey="node-1"
          responseBlockId="block-1"
          ids={["q-1"]}
          direction={direction}
          promptMethod={[audio ? "audio" : "text"]}
        />
      </DictionaryContext.Provider>
    </UnitContext.Provider>,
  );
  return saveGrade;
}

describe("custom answer display-only review", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows a prompt and saved answer without mounting answer or grading controls", () => {
    const saveGrade = renderReview("question-to-answer", {
      "block-1": { userResponse: "Learner answer", results: { "q-1": { reason: "Feedback" } } },
    });
    expect(screen.getByText(/What is the question/)).toBeTruthy();
    expect(screen.getByText(/Learner answer/)).toBeTruthy();
    expect(screen.getByText("Feedback")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(saveGrade).not.toHaveBeenCalled();
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(mocks.recorder).not.toHaveBeenCalled();
  });

  it("uses the reversed prompt without exposing the expected response", () => {
    renderReview("answer-to-question");
    expect(screen.getByText(/Given answer/)).toBeTruthy();
    expect(screen.queryByText(/What is the question/)).toBeNull();
  });

  it.each([
    ["question-to-answer", "question.mp3"],
    ["answer-to-question", "answer.mp3"],
  ])("plays only the %s audio prompt without mounting recording controls", async (direction, path) => {
    mocks.getUrl.mockResolvedValue("https://example.test/prompt.mp3");
    const saveGrade = renderReview(direction, {}, true);
    const player = await screen.findByLabelText("customAnswerComponent.audioQuestion");
    expect(player.getAttribute("src")).toBe("https://example.test/prompt.mp3");
    expect(mocks.getUrl).toHaveBeenCalledWith(path);
    expect(screen.queryByText(/What is the question/)).toBeNull();
    expect(screen.queryByText(/Given answer/)).toBeNull();
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(mocks.recorder).not.toHaveBeenCalled();
    expect(saveGrade).not.toHaveBeenCalled();
  });

  it("reports an unavailable prompt when audio URL resolution fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.getUrl.mockRejectedValue(new Error("Audio unavailable"));
      renderReview("question-to-answer", {}, true);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "answerComponent.audioNotAvailableParens",
      );
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
