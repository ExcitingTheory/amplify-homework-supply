import { createHeadlessEditor } from "@lexical/headless";
import {
  createBinding,
  syncLexicalUpdateToYjs,
  syncYjsChangesToLexical,
  type Provider,
} from "@lexical/yjs";
import type { SerializedEditorState } from "lexical";
import * as Y from "yjs";
import { headlessNodes } from "../../../src/components/Editor3/headlessNodes";

function createNoOpProvider(): Provider {
  const emptyFunction = () => {};

  return {
    awareness: {
      getLocalState: () => null,
      getStates: () => new Map(),
      off: emptyFunction,
      on: emptyFunction,
      setLocalState: emptyFunction,
      setLocalStateField: emptyFunction,
    },
    connect: emptyFunction,
    disconnect: emptyFunction,
    off: emptyFunction,
    on: emptyFunction,
  };
}

function createHeadlessCollaborationEditor() {
  const editor = createHeadlessEditor({
    namespace: "CollabProjection",
    nodes: headlessNodes,
  });
  const id = "main";
  const doc = new Y.Doc();
  const provider = createNoOpProvider();
  const binding = createBinding(editor, provider, id, doc, new Map([[id, doc]]));
  const stopUpdateListener = editor.registerUpdateListener(
    ({
      dirtyElements,
      dirtyLeaves,
      editorState,
      normalizedNodes,
      prevEditorState,
      tags,
    }) => {
      if (!tags.has("skip-collab")) {
        syncLexicalUpdateToYjs(
          binding,
          provider,
          prevEditorState,
          editorState,
          dirtyElements,
          dirtyLeaves,
          normalizedNodes,
          tags,
        );
      }
    },
  );
  const observer = (
    events: Parameters<typeof syncYjsChangesToLexical>[2],
    transaction: Y.Transaction,
  ) => {
    if (transaction.origin !== binding) {
      syncYjsChangesToLexical(binding, provider, events, false);
    }
  };

  binding.root.getSharedType().observeDeep(observer);

  return {
    editor,
    binding,
    provider,
    dispose() {
      stopUpdateListener();
      binding.root.getSharedType().unobserveDeep(observer);
      doc.destroy();
    },
  };
}

export function projectLexicalYjsUpdate(
  update: Uint8Array,
): SerializedEditorState {
  const { editor, binding, dispose } = createHeadlessCollaborationEditor();
  try {
    Y.applyUpdate(binding.doc, update, { isUpdateRemote: true });
    editor.update(() => {}, { discrete: true });
    return editor.getEditorState().toJSON();
  } finally {
    dispose();
  }
}

export function createLexicalYjsSeedUpdate(
  serializedEditorState: string,
): Uint8Array {
  const state: unknown = JSON.parse(serializedEditorState);
  if (typeof state !== "object" || state === null || Array.isArray(state)) {
    throw new Error("Unit draft must contain a serialized Lexical editor state");
  }

  const { editor, binding, provider, dispose } =
    createHeadlessCollaborationEditor();
  try {
    const previousState = editor.getEditorState();
    const nextState = editor.parseEditorState(state as SerializedEditorState);
    syncLexicalUpdateToYjs(
      binding,
      provider,
      previousState,
      nextState,
      new Map([["root", true]]),
      new Set(),
      new Set(),
      new Set(),
    );
    return Y.encodeStateAsUpdate(binding.doc);
  } finally {
    dispose();
  }
}
