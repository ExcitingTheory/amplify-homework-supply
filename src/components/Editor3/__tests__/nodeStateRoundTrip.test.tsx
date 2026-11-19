import { describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $getRoot,
  $getState,
  $setState,
  createEditor,
  createState,
  type LexicalNode,
} from "lexical";

import { EditorNodes } from "../editorConfig";
import { $createAnswerNode } from "../plugins/AnswerPlugin";
import { $createQuizNode } from "../plugins/QuizPlugin";
import { $createCustomAnswerNode } from "../plugins/CustomAnswerPlugin";
import { $createImageNode } from "../components/ImageNode";

const blockIdState = createState("blockId", {
  parse: (v) => (typeof v === "string" ? v : ""),
});

const cases: Array<[string, () => LexicalNode]> = [
  ["paragraph", () => $createParagraphNode()],
  ["answer", () => $createAnswerNode(["w1"], false, {}, [], "")],
  ["quiz", () => $createQuizNode([])],
  ["custom-answer", () => $createCustomAnswerNode(["q1"], [], [], "")],
  [
    "image",
    () =>
      $createImageNode({
        altText: "alt",
        height: 100,
        width: 100,
        src: "https://example.com/a.png",
        path: "public/a.png",
        showCaption: false,
      }),
  ],
];

describe("Editor3 custom nodes round-trip NodeState", () => {
  it.each(cases)("%s preserves NodeState through toJSON/parse", (type, create) => {
    const editor = createEditor({
      nodes: EditorNodes,
      onError: (error) => {
        throw error;
      },
    });

    editor.update(
      () => {
        const node = create();
        $getRoot().append(node);
        $setState(node, blockIdState, `block-${type}`);
      },
      { discrete: true },
    );

    const json = editor.getEditorState().toJSON();
    const serialized = json.root.children[0] as Record<string, unknown>;
    expect(serialized.type).toBe(type);
    expect(serialized.$).toEqual({ blockId: `block-${type}` });

    const restored = editor.parseEditorState(JSON.stringify(json));
    const value = restored.read(() =>
      $getState($getRoot().getFirstChildOrThrow(), blockIdState),
    );
    expect(value).toBe(`block-${type}`);
  });
});
