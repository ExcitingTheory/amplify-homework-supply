import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GradedWorkbookViewer } from "../GradedWorkbookViewer";

const viewport = vi.hoisted(() => ({ mobile: true }));
vi.mock("@mui/material", async (importOriginal) => ({
  ...await importOriginal<typeof import("@mui/material")>(),
  useMediaQuery: () => viewport.mobile,
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("../../../context/unitContext", async () => {
  const { createContext } = await import("react");
  return { default: createContext({}) };
});
vi.mock("../../../context/dictionaryContext", async () => {
  const { createContext } = await import("react");
  return { default: createContext({}) };
});
vi.mock("../../Editor3/editorConfig", () => ({ EditorNodes: [], ALL_TRANSFORMERS: [], onError: vi.fn() }));
vi.mock("../../Editor3/context/AudioPlayerContext", () => ({ AudioPlayerProvider: ({ children }: React.PropsWithChildren) => children }));
vi.mock("../../Editor3/context/SharedAutocompleteContext", () => ({ AutocompleteProvider: ({ children }: React.PropsWithChildren) => children }));
vi.mock("../../MeaningAssociationExercise/DndWrapper", () => ({ DndWrapper: ({ children }: React.PropsWithChildren) => children }));
vi.mock("../../Editor3/plugins/YouTubePlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/WordBlockPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/QuizPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/MeaningAssociationPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/PlaylistPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/PdfViewerPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/ImagesPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/AnswerPlugin", () => ({ default: () => null }));
vi.mock("../../Editor3/plugins/CustomAnswerPlugin", () => ({ default: () => null }));
vi.mock("../GradedWorkbookStatePlugin", () => ({ GradedWorkbookStatePlugin: () => null }));
vi.mock("../StudentResponsesPanel", () => ({ StudentResponsesPanel: () => <p>Saved answers</p> }));
vi.mock("../GutterAnnotations", () => ({ GutterAnnotations: () => <p>Attempt history</p> }));
vi.mock("../ModerationPanel", () => ({ ModerationPanel: () => null }));
vi.mock("@lexical/react/LexicalMarkdownShortcutPlugin", () => ({ MarkdownShortcutPlugin: () => null }));
vi.mock("@lexical/react/LexicalTablePlugin", () => ({ TablePlugin: () => null }));
vi.mock("@lexical/react/LexicalHorizontalRulePlugin", () => ({ HorizontalRulePlugin: () => null }));
vi.mock("@lexical/react/LexicalListPlugin", () => ({ ListPlugin: () => null }));
vi.mock("@lexical/react/LexicalCheckListPlugin", () => ({ CheckListPlugin: () => null }));
vi.mock("@lexical/react/LexicalHashtagPlugin", () => ({ HashtagPlugin: () => null }));

afterEach(() => {
  cleanup();
  viewport.mobile = true;
});

const props = { contentJson: "", studentName: "Learner", grades: [], viewerRole: "student" as const };

describe("mobile graded workbook panels", () => {
  it("opens Answers and History on demand and closes the panel", async () => {
    render(<GradedWorkbookViewer {...props} />);
    expect(screen.queryByText("Saved answers")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "studentResponses.tabAnswers" }));
    expect(screen.getByText("Saved answers")).toBeDefined();
    fireEvent.click(screen.getAllByRole("tab", { name: "studentResponses.tabHistory" }).at(-1)!);
    expect(screen.getByText("Attempt history")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "actions.close" }));
    await waitFor(() => expect(screen.queryByText("Attempt history")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "studentResponses.tabHistory" }));
    expect(screen.getByText("Attempt history")).toBeDefined();
  });

  it("preserves the desktop sidebar without mobile launch controls", () => {
    viewport.mobile = false;
    render(<GradedWorkbookViewer {...props} />);
    expect(screen.queryByRole("button", { name: "studentResponses.tabAnswers" })).toBeNull();
    expect(screen.getByText("Saved answers")).toBeDefined();
    fireEvent.click(screen.getByRole("tab", { name: "studentResponses.tabHistory" }));
    expect(screen.getByText("Attempt history")).toBeDefined();
  });
});
