import { createHeadlessEditor } from "@lexical/headless";
import { createBinding, syncLexicalUpdateToYjs, type Provider } from "@lexical/yjs";
import type { Klass, LexicalNode, SerializedEditorState } from "lexical";
import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { headlessNodes } from "../../headlessNodes";
import * as server from "../server-nodes";
import { AnswerNode } from "../../plugins/AnswerPlugin";
import { CustomAINode } from "../../plugins/CustomAIPlugin";
import { CustomAnswerNode } from "../../plugins/CustomAnswerPlugin";
import { YouTubeNode } from "../../plugins/YouTubePlugin";
import { createLexicalYjsSeedUpdate, projectLexicalYjsUpdate } from "../../../../../amplify/functions/shared/collabLexical";

// The server projection (collabLexical) turns the shared document the
// browser editors write into the JSON that drafts, published copies and the
// grader read. Each server node must read the browser node's `__` fields and
// write the browser node's JSON.

const noop = () => {};
const provider = {
  awareness: {
    getLocalState: () => null,
    getStates: () => new Map(),
    off: noop,
    on: noop,
    setLocalState: noop,
    setLocalStateField: noop,
  },
  connect: noop,
  disconnect: noop,
  off: noop,
  on: noop,
} as unknown as Provider;

const browserNodes: Array<[Klass<LexicalNode>, Klass<LexicalNode>]> = [
  [server.AnswerNode as Klass<LexicalNode>, AnswerNode as Klass<LexicalNode>],
  [server.CustomAINode as Klass<LexicalNode>, CustomAINode as Klass<LexicalNode>],
  [server.CustomAnswerNode as Klass<LexicalNode>, CustomAnswerNode as Klass<LexicalNode>],
  [server.YouTubeNode as Klass<LexicalNode>, YouTubeNode as Klass<LexicalNode>],
];

const blocks = [
  {
    type: "answer",
    version: 1,
    wordIDs: ["word-1", "word-2"],
    requestDefinition: "translation",
    allowedInput: ["text"],
    promptMethod: ["phrase"],
    responseBlockId: "answer123",
  },
  {
    type: "custom-ai",
    version: 1,
    ids: ["question-1", "question-2"],
    inputMode: "text",
    criteria: "Mentions chlorophyll and light.",
    allowedInput: ["text", "audio"],
    format: "",
    responseBlockId: "ai123",
  },
  {
    type: "custom-answer",
    version: 1,
    ids: ["question-3"],
    promptMethod: [],
    allowedInput: ["text"],
    format: "",
    direction: "question-to-answer",
    responseBlockId: "custom123",
  },
  { type: "youtube", version: 1, videoID: "abc123", format: "center" },
];

const state = {
  root: {
    type: "root",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    children: blocks,
  },
};

/** The shared-document update a browser editor (with the real nodes) sends. */
function browserUpdate(serialized: unknown): Uint8Array {
  const nodes = headlessNodes.map((node) => browserNodes.find(([serverNode]) => serverNode === node)?.[1] ?? node);
  const editor = createHeadlessEditor({ namespace: "Browser", nodes });
  const doc = new Y.Doc();
  const binding = createBinding(editor, provider, "main", doc, new Map([["main", doc]]));
  syncLexicalUpdateToYjs(
    binding,
    provider,
    editor.getEditorState(),
    editor.parseEditorState(serialized as SerializedEditorState),
    new Map([["root", true]]),
    new Set(),
    new Set(),
    new Set(),
  );
  return Y.encodeStateAsUpdate(doc);
}

describe("server nodes", () => {
  it("project the blocks a browser editor wrote", () => {
    const children = projectLexicalYjsUpdate(browserUpdate(state)).root.children;
    blocks.forEach((block, index) => expect(children[index]).toMatchObject(block));
  });

  it("keep the blocks through a seed built from a draft", () => {
    const children = projectLexicalYjsUpdate(createLexicalYjsSeedUpdate(JSON.stringify(state))).root.children;
    blocks.forEach((block, index) => expect(children[index]).toMatchObject(block));
  });

  it("read the question IDs older server copies wrote as wordIDs", () => {
    const legacy = { type: "custom-answer", version: 1, wordIDs: ["question-3"], promptMethod: [], allowedInput: [], format: "", direction: "question-to-answer" };
    const old = { root: { ...state.root, children: [legacy] } };
    const [node] = projectLexicalYjsUpdate(createLexicalYjsSeedUpdate(JSON.stringify(old))).root.children;
    expect(node).toMatchObject({ type: "custom-answer", ids: ["question-3"] });
  });
});
