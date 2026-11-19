/**
 * @fileoverview MeaningAssociationPlugin - Creates vocabulary matching exercises.
 *
 * This plugin provides interactive exercises where learners match words with their
 * definitions or meanings. Supports Easy, Hard, and Learn modes for different
 * difficulty levels.
 *
 * @module MeaningAssociationPlugin
 */

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $insertNodeToNearestRoot } from "@lexical/utils";
import { COMMAND_PRIORITY_EDITOR, createCommand, DecoratorNode } from "lexical";
// import { BlockWithAlignableContents } from '@lexical/react/LexicalBlockWithAlignableContents';
import * as React from "react";
import { useEffect } from "react";

import MeaningAssociationExercise from "../../MeaningAssociationExercise";

// Lazy-load the authoring editor so read-only consumers (NarrativeReader, MiniEditorReadOnly) don't bundle it
const MeaningAssociationEditor = React.lazy(
  () => import("../components/MeaningAssociationEditor"),
);

const DEFAULT_ENABLED_MODES = ["learn", "easy", "hard"];
const DEFAULT_PROMPT_FOR = "definition";

/**
 * Converts a DOM element into a MeaningAssociationNode.
 *
 * @param {HTMLElement} domNode - DOM element with meaning-association data attribute
 * @returns {{node: MeaningAssociationNode} | null} Created node or null
 */
function convertMeaningAssociationElement(domNode) {
  // comma separated list of word ids
  const wordIDs =
    domNode.getAttribute("data-lexical-meaning-association").split(",") || [];

  if (wordIDs) {
    const node = $createMeaningAssociationNode(wordIDs);
    return { node };
  }
  return null;
}

/**
 * MeaningAssociationNode - Lexical DecoratorNode for word-meaning matching exercises.
 *
 * Creates interactive vocabulary exercises where learners match words with definitions.
 * Includes three difficulty modes: Easy (direct matching), Hard (with distractors),
 * and Learn (flashcard study mode).
 *
 * @class MeaningAssociationNode
 * @extends {DecoratorNode}
 */
export class MeaningAssociationNode extends DecoratorNode {
  __ids;
  __enabledModes;
  __promptFor;
  __showAudio;
  __showPronunciation;

  static getType() {
    return "meaning-association";
  }

  static clone(node) {
    return new MeaningAssociationNode(
      node.__ids,
      node.__enabledModes,
      node.__promptFor,
      node.__showAudio,
      node.__showPronunciation,
      node.__format,
      node.__key,
    );
  }

  static importJSON(serializedNode) {
    const node = $createMeaningAssociationNode(
      serializedNode.wordIDs,
      serializedNode.enabledModes,
      serializedNode.promptFor,
      serializedNode.showAudio,
      serializedNode.showPronunciation,
    );
    // node.setFormat(serializedNode.format);
    return node.updateFromJSON(serializedNode);
  }

  exportJSON() {
    return {
      ...super.exportJSON(),
      type: "meaning-association",
      version: 1,
      wordIDs: [...this.__ids],
      enabledModes: this.__enabledModes || ["learn", "easy", "hard"],
      promptFor: this.__promptFor || "definition",
      showAudio: this.__showAudio !== false,
      showPronunciation: this.__showPronunciation !== false,
    };
  }

  constructor(
    ids = [],
    enabledModes = ["learn", "easy", "hard"],
    promptFor = "definition",
    showAudio = true,
    showPronunciation = true,
    format,
    key,
  ) {
    super(key);
    this.__ids = ids;
    this.__enabledModes = enabledModes;
    this.__promptFor = promptFor || "definition";
    this.__showAudio = showAudio !== false;
    this.__showPronunciation = showPronunciation !== false;
  }

  exportDOM() {
    const element = document.createElement("div");
    element.setAttribute(
      "data-lexical-meaning-association",
      this.__ids.join(","),
    );
    return { element };
  }

  createDOM(config) {
    const div = document.createElement("div");
    div.setAttribute("data-lexical-meaning-association", this.__ids.join(","));
    const theme = config.theme;
    const className = theme.image;
    if (className !== undefined) {
      div.className = className;
    }
    return div;
  }

  static importDOM() {
    return {
      div: (domNode) => {
        if (!domNode.hasAttribute("data-lexical-meaning-association")) {
          return null;
        }
        return {
          conversion: convertMeaningAssociationElement,
          priority: 1,
        };
      },
    };
  }

  updateDOM() {
    return false;
  }

  isKeyboardSelectable() {
    return true;
  }

  canBeEmpty() {
    return true;
  }

  getIds() {
    return this.__ids;
  }

  getEnabledModes() {
    return this.__enabledModes || ["learn", "easy", "hard"];
  }

  setEnabledModes(modes) {
    const writable = this.getWritable();
    writable.__enabledModes = modes;
  }

  getPromptFor() {
    return this.__promptFor || "definition";
  }

  setPromptFor(promptFor) {
    const writable = this.getWritable();
    writable.__promptFor = promptFor === "word" ? "word" : "definition";
  }

  getShowAudio() {
    return this.__showAudio !== false;
  }

  getShowPronunciation() {
    return this.__showPronunciation !== false;
  }

  setShowAudio(showAudio) {
    this.getWritable().__showAudio = Boolean(showAudio);
  }

  setShowPronunciation(showPronunciation) {
    this.getWritable().__showPronunciation = Boolean(showPronunciation);
  }

  removeIntersection(ids) {
    const writable = this.getWritable();

    let intersection = this.__ids.filter((x) => !ids.includes(x));
    writable.__ids = [...new Set([...intersection])];
  }

  setIds(ids) {
    const writable = this.getWritable();
    writable.__ids = [...new Set([...ids])];
  }

  mergeIds(ids) {
    const writable = this.getWritable();
    // Deduplicate with a Set and then convert back to array
    writable.__ids = [...new Set([...writable.__ids, ...ids])];
  }

  appendId(id) {
    const writable = this.getWritable();
    // Deduplicate with a Set and then convert back to array
    writable.__ids = [...new Set([...writable.__ids, id])];
  }

  getTextContent(_includeInert, _includeDirectionless) {
    return this.__ids;
  }

  decorate(_editor, config) {
    const isEditable = _editor.isEditable();
    const embedBlockTheme = config.theme.embedBlock || {};
    const className = {
      base: embedBlockTheme.base || "",
      focus: embedBlockTheme.focus || "",
    };
    return (
      <>
        {isEditable && (
          <React.Suspense fallback={null}>
            <MeaningAssociationEditor
              className={className}
              format={this.__format}
              nodeKey={this.getKey()}
              wordIDs={this.__ids}
              enabledModes={this.__enabledModes || DEFAULT_ENABLED_MODES}
              promptFor={this.__promptFor || DEFAULT_PROMPT_FOR}
              showAudio={this.__showAudio !== false}
              showPronunciation={this.__showPronunciation !== false}
            />
          </React.Suspense>
        )}

        {!isEditable && (
          <MeaningAssociationExercise
            className={className}
            format={this.__format}
            nodeKey={this.getKey()}
            wordIDs={this.__ids}
            enabledModes={this.__enabledModes || DEFAULT_ENABLED_MODES}
            promptFor={this.__promptFor || DEFAULT_PROMPT_FOR}
            showAudio={this.__showAudio !== false}
            showPronunciation={this.__showPronunciation !== false}
          />
        )}
      </>
    );
  }
}

/**
 * Factory function to create a MeaningAssociationNode.
 *
 * @param {string[]} wordIDs - Array of Word IDs to include in exercise
 * @param {string[]} enabledModes - Array of enabled difficulty modes ['learn', 'easy', 'hard']
 * @returns {MeaningAssociationNode} New node instance
 */
export function $createMeaningAssociationNode(
  wordIDs,
  enabledModes = ["learn", "easy", "hard"],
  promptFor = "definition",
  showAudio = true,
  showPronunciation = true,
) {
  return new MeaningAssociationNode(
    wordIDs,
    enabledModes,
    promptFor,
    showAudio,
    showPronunciation,
  );
}

/**
 * Type guard for MeaningAssociationNode.
 *
 * @param {LexicalNode} node - Node to check
 * @returns {boolean} True if node is a MeaningAssociationNode
 */
export function $isMeaningAssociationNode(node) {
  return node instanceof MeaningAssociationNode;
}

/**
 * Command to insert a meaning association exercise.
 * @type {LexicalCommand}
 */
export const INSERT_MEANING_ASSOCIATION_BLOCK_COMMAND = createCommand(
  "INSERT_MEANING_ASSOCIATION_BLOCK_COMMAND",
);

/**
 * MeaningAssociationPlugin - Registers and manages meaning association exercises.
 *
 * @returns {null} Plugin returns null
 */
export default function MeaningAssociationPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!editor.hasNodes([MeaningAssociationNode])) {
      throw new Error(
        "MeaningAssociationPlugin: MeaningAssociationNode not registered on editor",
      );
    }

    return editor.registerCommand(
      INSERT_MEANING_ASSOCIATION_BLOCK_COMMAND,
      (payload) => {
        const meaningAssociationNode = $createMeaningAssociationNode(payload);
        $insertNodeToNearestRoot(meaningAssociationNode);

        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
  }, [editor]);

  return null;
}
