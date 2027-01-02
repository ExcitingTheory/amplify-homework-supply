import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { $createTextNode, $getRoot, $isElementNode, type LexicalEditor } from "lexical";
import { InitialLexicalContent } from "../InitialLexicalContent";

const savedContent = JSON.stringify({
  root: {
    children: [{
      children: [{
        detail: 0,
        format: 0,
        mode: "normal",
        style: "",
        text: "Saved description",
        type: "text",
        version: 1,
      }],
      direction: null,
      format: "",
      indent: 0,
      type: "paragraph",
      version: 1,
    }],
    direction: null,
    format: "",
    indent: 0,
    type: "root",
    version: 1,
  },
});

function CaptureEditor({ capture }: { capture: (editor: LexicalEditor) => void }) {
  const [editor] = useLexicalComposerContext();
  React.useEffect(() => capture(editor), [capture, editor]);
  return null;
}

describe("InitialLexicalContent", () => {
  it("preserves legacy plain text without treating initialization as an edit", async () => {
    const onChange = vi.fn();
    let editor: LexicalEditor | undefined;
    render(
      <React.StrictMode>
        <LexicalComposer initialConfig={{ namespace: "legacy", onError: (error) => { throw error; } }}>
          <PlainTextPlugin
            contentEditable={<ContentEditable aria-label="Editor" />}
            placeholder={null}
            ErrorBoundary={LexicalErrorBoundary}
          />
          <CaptureEditor capture={(instance) => { editor = instance; }} />
          <InitialLexicalContent value="Legacy description" onChange={onChange} />
        </LexicalComposer>
      </React.StrictMode>,
    );
    await waitFor(() => expect(screen.getByLabelText("Editor")).toHaveTextContent("Legacy description"));
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      editor?.update(() => {
        const paragraph = $getRoot().getFirstChildOrThrow();
        if (!$isElementNode(paragraph)) throw new Error("Expected a paragraph");
        paragraph.append($createTextNode(" edited"));
      }, { discrete: true });
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.stringContaining("Legacy description")));
  });

  it("loads saved content in Strict Mode without reporting it as an edit", async () => {
    const onChange = vi.fn();
    let editor: LexicalEditor | undefined;
    render(
      <React.StrictMode>
        <LexicalComposer initialConfig={{ namespace: "test", onError: (error) => { throw error; } }}>
          <PlainTextPlugin
            contentEditable={<ContentEditable aria-label="Editor" />}
            placeholder={null}
            ErrorBoundary={LexicalErrorBoundary}
          />
          <CaptureEditor capture={(instance) => { editor = instance; }} />
          <InitialLexicalContent value={savedContent} onChange={onChange} />
        </LexicalComposer>
      </React.StrictMode>,
    );

    await waitFor(() => expect(screen.getByLabelText("Editor")).toHaveTextContent("Saved description"));
    expect(onChange).not.toHaveBeenCalled();

    expect(editor).toBeDefined();
    act(() => {
      editor?.update(() => {
        const paragraph = $getRoot().getFirstChildOrThrow();
        if (!$isElementNode(paragraph)) throw new Error("Expected a paragraph");
        paragraph.append($createTextNode(" edited"));
      }, { discrete: true });
    });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.stringContaining(" edited")));
  });
});
