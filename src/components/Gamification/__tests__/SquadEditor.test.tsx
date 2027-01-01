import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArmorEditorConfig } from "../ArmorEditor";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@lexical/react/LexicalComposer", () => ({ LexicalComposer: () => null }));
vi.mock("../LexicalPlainTextField", () => ({
  LexicalPlainTextField: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <input aria-label="name" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock("../ArmorEditor", () => ({
  default: ({
    open,
    initialConfig,
    onSave,
  }: {
    open: boolean;
    initialConfig: ArmorEditorConfig;
    onSave: (config: ArmorEditorConfig, svg: string, name: string, description: string) => void;
  }) => open ? (
    <button onClick={() => onSave({ ...initialConfig, shape: "heater" }, "", "Edited", "Description")}>
      Save crest
    </button>
  ) : null,
  renderShieldSvg: () => "<svg></svg>",
}));
vi.mock("../../MeaningAssociationExercise/DndWrapper", () => ({
  DndWrapper: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../Editor3/context/AudioPlayerContext", () => ({
  AudioPlayerProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../Editor3/context/SharedAutocompleteContext", () => ({
  AutocompleteProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import { SquadEditor } from "../SquadEditor";

describe("SquadEditor autosave", () => {
  afterEach(() => vi.useRealTimers());

  it("does not save on mount but saves an actual edit", () => {
    vi.useFakeTimers();
    const onSave = vi.fn();
    render(
      <React.StrictMode>
        <SquadEditor squadName="Original" squadDescription="Description" onSave={onSave} />
      </React.StrictMode>,
    );
    act(() => vi.advanceTimersByTime(2000));
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("name"), { target: { value: "Edited" } });
    act(() => vi.advanceTimersByTime(1500));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: "Edited", description: "Description" }));
    fireEvent.keyDown(document, { key: "z", ctrlKey: true });
    act(() => vi.advanceTimersByTime(1500));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Original" }));
  });

  it.each(["<svg id='original'></svg>", null])(
    "preserves the original crest on text edits and restores it on undo (%s)",
    (originalCrest) => {
      vi.useFakeTimers();
      const onSave = vi.fn();
      const { rerender } = render(
        <SquadEditor squadName="Original" squadDescription="Description" crestSvg={originalCrest} onSave={onSave} level={2} />,
      );
      fireEvent.change(screen.getByLabelText("name"), { target: { value: "Edited" } });
      act(() => vi.advanceTimersByTime(1500));
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Edited", svg: undefined }));

      fireEvent.click(screen.getByRole("button", { name: /squadEditor.editCrest/ }));
      fireEvent.click(screen.getByRole("button", { name: "Save crest" }));
      act(() => vi.advanceTimersByTime(1500));
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ svg: "<svg></svg>" }));

      rerender(<SquadEditor squadName="Edited" squadDescription="Description" crestSvg="<svg id='new'></svg>" onSave={onSave} level={2} />);
      fireEvent.keyDown(document, { key: "z", ctrlKey: true });
      act(() => vi.advanceTimersByTime(1500));
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ svg: originalCrest ?? "" }));

      fireEvent.change(screen.getByLabelText("name"), { target: { value: "Edited again" } });
      act(() => vi.advanceTimersByTime(1500));
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ svg: originalCrest ?? "" }));
    },
  );
});
