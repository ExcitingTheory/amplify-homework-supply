import React, { useEffect, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $setState,
  COMMAND_PRIORITY_LOW,
  type LexicalEditor,
} from "lexical";
import { PROMPT_AI_COMPLETION_COMMAND } from "../../constants/aiCompletion";
import BlockIdPlugin from "../BlockIdPlugin";
import BlockCommentGutterPlugin from "../BlockCommentGutterPlugin";
import { $getBlockId, blockIdState } from "../../utils/blockId";
import {
  YMapBlockCommentStore,
  type BlockCommentStore,
  type CommentThread,
} from "../../../../yjs/blockComments";

function Harness({
  store,
  onReady,
  showAIActions = false,
  onOpenBlockSuggestions,
  onPrompt,
}: {
  store: BlockCommentStore | null;
  onReady: (editor: LexicalEditor) => void;
  showAIActions?: boolean;
  onOpenBlockSuggestions?: () => void;
  onPrompt?: (payload: { prompt: string; nodeKey: string }) => void;
}) {
  const [editor] = useLexicalComposerContext();
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  useEffect(() => onReady(editor), [editor, onReady]);
  useEffect(() => {
    if (!onPrompt) return;
    return editor.registerCommand(
      PROMPT_AI_COMPLETION_COMMAND,
      (payload) => {
        onPrompt(payload);
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );
  }, [editor, onPrompt]);
  return (
    <div>
      <div ref={setAnchor} style={{ position: "relative" }}>
        <RichTextPlugin
          contentEditable={<ContentEditable />}
          placeholder={null}
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <BlockIdPlugin />
      {anchor && (
        <BlockCommentGutterPlugin
          anchorElem={anchor}
          store={store}
          showAIActions={showAIActions}
          onOpenBlockSuggestions={onOpenBlockSuggestions}
        />
      )}
    </div>
  );
}

function renderEditor(
  store: BlockCommentStore | null,
  options: {
    showAIActions?: boolean;
    onOpenBlockSuggestions?: () => void;
    onPrompt?: (payload: { prompt: string; nodeKey: string }) => void;
  } = {},
) {
  let editor!: LexicalEditor;
  render(
    <LexicalComposer
      initialConfig={{
        namespace: "block-comments",
        onError: (error) => {
          throw error;
        },
        editorState: () => {
          $getRoot().append(
            $createParagraphNode().append($createTextNode("First")),
            $createParagraphNode().append($createTextNode("Second")),
          );
        },
      }}
    >
      <Harness
        store={store}
        onReady={(value) => { editor = value; }}
        {...options}
      />
    </LexicalComposer>,
  );
  return () => editor;
}

const readBlockIds = (editor: LexicalEditor) =>
  editor.getEditorState().read(() => $getRoot().getChildren().map($getBlockId));

describe("block comment gutter", () => {
  it("gives every top-level block a unique persistent ID and re-issues duplicates", async () => {
    const getEditor = renderEditor(null);

    await waitFor(() => {
      const ids = readBlockIds(getEditor());
      expect(ids.every(Boolean)).toBe(true);
      expect(new Set(ids).size).toBe(2);
    });
    const [firstId] = readBlockIds(getEditor());

    await act(async () => {
      getEditor().update(
        () => {
          $setState($getRoot().getLastChildOrThrow(), blockIdState, firstId);
        },
        { discrete: true },
      );
    });

    const ids = readBlockIds(getEditor());
    expect(ids[0]).toBe(firstId);
    expect(ids[1]).toBeTruthy();
    expect(ids[1]).not.toBe(firstId);

    const json = getEditor().getEditorState().toJSON();
    const reparsed = getEditor().parseEditorState(json);
    expect(reparsed.read(() => $getRoot().getChildren().map($getBlockId))).toEqual(ids);
  });

  it("shows the right-gutter icon for commented blocks and replies to their threads", async () => {
    const commentsMap = new Y.Doc().getMap<CommentThread>("comments");
    const store = new YMapBlockCommentStore(commentsMap, () => ({
      username: "author-1",
      role: "instructor",
      displayName: "Author",
    }));
    const getEditor = renderEditor(store);

    await waitFor(() => expect(readBlockIds(getEditor())[0]).toBeTruthy());
    const [firstId] = readBlockIds(getEditor());

    act(() => {
      store.addComment(firstId, "Clarify this sentence");
    });

    const icon = await screen.findByTitle("commentGutterIcon.unresolvedCount");
    expect(icon.closest("[data-block-id]")).toHaveAttribute("data-block-id", firstId);

    fireEvent.click(icon);
    expect(await screen.findByText("Clarify this sentence")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "commentThreadDrawer.reply" }));
    fireEvent.change(screen.getByPlaceholderText("commentThreadDrawer.replyPlaceholder"), {
      target: { value: "Done" },
    });
    fireEvent.keyDown(screen.getByPlaceholderText("commentThreadDrawer.replyPlaceholder"), {
      key: "Enter",
    });

    await waitFor(() => {
      expect(store.getComments(firstId)[0].replies.map((reply) => reply.text)).toEqual(["Done"]);
    });
  });

  it("offers a prompted inline completion or opens block suggestions for the selected block", async () => {
    const store = new YMapBlockCommentStore(
      new Y.Doc().getMap<CommentThread>("comments"),
      () => ({ username: "author-1", role: "instructor" }),
    );
    const onPrompt = vi.fn();
    const onOpenBlockSuggestions = vi.fn();
    const getEditor = renderEditor(store, {
      showAIActions: true,
      onPrompt,
      onOpenBlockSuggestions,
    });
    await waitFor(() => expect(readBlockIds(getEditor())[0]).toBeTruthy());
    const blockIds = readBlockIds(getEditor());
    act(() => store.addComment(blockIds[1], "Existing note"));
    const targetKey = getEditor().getEditorState().read(() =>
      $getRoot().getLastChildOrThrow().getKey(),
    );
    const sparkle = await screen.findByRole("button", {
      name: "autocompletePreference.heading",
    });

    fireEvent.mouseDown(sparkle);
    fireEvent.click(sparkle);
    fireEvent.click(screen.getByRole("menuitem", {
      name: "autocompletePreference.heading",
    }));
    fireEvent.change(screen.getByPlaceholderText("unifiedGenerateModal.defaultInputPlaceholder"), {
      target: { value: "Explain the next step" },
    });
    fireEvent.click(screen.getByRole("button", {
      name: "unifiedGenerateModal.generate",
    }));
    expect(onPrompt).toHaveBeenCalledWith({
      prompt: "Explain the next step",
      nodeKey: targetKey,
    });

    fireEvent.mouseDown(sparkle);
    fireEvent.click(sparkle);
    fireEvent.click(screen.getByRole("menuitem", {
      name: "blockSuggestionMenu.aiTitle",
    }));
    expect(onOpenBlockSuggestions).toHaveBeenCalledOnce();
  });
});
