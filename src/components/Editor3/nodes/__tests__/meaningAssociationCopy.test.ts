import { createHeadlessEditor } from "@lexical/headless";
import {
  $generateJSONFromSelectedNodes,
  $generateNodesFromSerializedNodes,
  $insertGeneratedNodes,
} from "@lexical/clipboard";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isParagraphNode,
  $setSelection,
  COMMAND_PRIORITY_LOW,
  SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
  type BaseSerializedNode,
  type LexicalEditor,
} from "lexical";
import { describe, expect, it } from "vitest";
import { headlessNodes } from "../../headlessNodes";
import { $insertPastedNodes } from "../../plugins/BlockPastePlugin";
import {
  $createMeaningAssociationNode,
  $isMeaningAssociationNode,
  type MeaningAssociationNode,
} from "../MeaningAssociationNode";

// Instructors copy a matching exercise (select it from its drag handle, then
// copy and paste) to reuse it later as a Hard-only knowledge check. The copy
// must carry the same words and settings, and changing its modes must leave
// the original alone.

function lessonEditor(): LexicalEditor {
  const editor = createHeadlessEditor({ nodes: headlessNodes, onError: (error) => { throw error; } });
  // What BlockPastePlugin registers in the browser editor.
  editor.registerCommand(
    SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
    ({ nodes, selection }) => $insertPastedNodes(nodes, selection),
    COMMAND_PRIORITY_LOW,
  );
  return editor;
}

function copyBlock(editor: LexicalEditor): string {
  let clipboard = "";
  editor.update(() => {
    const selection = $createNodeSelection();
    selection.add(meaningBlocks()[0].getKey());
    $setSelection(selection);
    // The clipboard carries JSON text, as the browser's copy event does.
    clipboard = JSON.stringify($generateJSONFromSelectedNodes(editor, selection));
  }, { discrete: true });
  return clipboard;
}

function paste(editor: LexicalEditor, clipboard: string) {
  const selection = $getSelection()!;
  const { nodes } = JSON.parse(clipboard) as { nodes: BaseSerializedNode[] };
  $insertGeneratedNodes(editor, $generateNodesFromSerializedNodes(nodes), selection);
}

function topLevelTypes() {
  return $getRoot().getChildren().map((node) =>
    $isParagraphNode(node) ? `p:${node.getTextContent()}` : node.getType());
}

function meaningBlocks() {
  return $getRoot().getChildren().filter($isMeaningAssociationNode) as MeaningAssociationNode[];
}

describe("copying a meaning association block", () => {
  it("pastes an independent copy at the top level, with the same words and modes", () => {
    const editor = lessonEditor();
    editor.update(() => {
      $getRoot().append(
        $createMeaningAssociationNode(["w1", "w2"], ["learn", "easy"]),
        $createParagraphNode(),
      );
    }, { discrete: true });
    const clipboard = copyBlock(editor);

    editor.update(() => {
      $getRoot().getLastChildOrThrow<ReturnType<typeof $createParagraphNode>>().selectStart();
      paste(editor, clipboard);
    }, { discrete: true });

    editor.update(() => {
      // Not spliced into the empty paragraph: a block of its own, with a line
      // after it to keep writing on.
      expect(topLevelTypes()).toEqual(["meaning-association", "meaning-association", "p:"]);
      const [original, copy] = meaningBlocks();
      expect(copy.exportJSON()).toMatchObject({ wordIDs: ["w1", "w2"], enabledModes: ["learn", "easy"] });
      copy.getWritable().__enabledModes = ["hard"];
      expect(original.getLatest().exportJSON().enabledModes).toEqual(["learn", "easy"]);
      expect(copy.getLatest().exportJSON().enabledModes).toEqual(["hard"]);
    }, { discrete: true });
  });

  it("splits the paragraph when pasted mid-sentence", () => {
    const editor = lessonEditor();
    editor.update(() => {
      $getRoot().append(
        $createMeaningAssociationNode(["w1"], ["hard"]),
        $createParagraphNode().append($createTextNode("Before after")),
      );
    }, { discrete: true });
    const clipboard = copyBlock(editor);

    editor.update(() => {
      const text = $getRoot().getLastChildOrThrow<ReturnType<typeof $createParagraphNode>>().getFirstChildOrThrow();
      text.select(7, 7);
      paste(editor, clipboard);
    }, { discrete: true });

    editor.getEditorState().read(() => {
      expect(topLevelTypes()).toEqual(["meaning-association", "p:Before ", "meaning-association", "p:after"]);
    });
  });

  it("leaves ordinary pastes to Lexical", () => {
    const editor = lessonEditor();
    editor.update(() => {
      const paragraph = $createParagraphNode();
      $getRoot().append(paragraph);
      const selection = paragraph.selectStart();
      expect($insertPastedNodes([$createTextNode("plain")], selection)).toBe(false);
    }, { discrete: true });
  });

  it("exports copies of its arrays, not the node's own", () => {
    const editor = lessonEditor();
    editor.update(() => {
      const node = $createMeaningAssociationNode(["w1"], ["hard"]);
      $getRoot().append(node);
      const json = node.exportJSON();
      json.wordIDs.push("w2");
      json.enabledModes.push("learn");
      expect(node.exportJSON()).toMatchObject({ wordIDs: ["w1"], enabledModes: ["hard"] });
    }, { discrete: true });
  });
});
