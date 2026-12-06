/**
 * BlockPastePlugin — keeps pasted exercise blocks at block level.
 *
 * Most exercise nodes keep Lexical's inline default for decorators but are
 * always stored as top-level blocks: their insert commands use
 * `$insertNodeToNearestRoot`. A plain paste treats them as inline and splices
 * them into the paragraph at the caret, so a copied block (selected from its
 * drag handle, then copied and pasted) landed inside a paragraph. This lifts
 * pasted blocks out to the top level, splitting the paragraph around them.
 */

import { useEffect } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $createParagraphNode,
  $isDecoratorNode,
  $isElementNode,
  $isParagraphNode,
  $isRangeSelection,
  $isRootOrShadowRoot,
  COMMAND_PRIORITY_LOW,
  SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
  type BaseSelection,
  type LexicalNode,
} from "lexical";

/** Decorator types that only ever live at the top level of a lesson. */
export const TOP_LEVEL_BLOCK_TYPES = new Set([
  "answer",
  "armor-editor",
  "call-response",
  "conversation-playlist",
  "custom-ai",
  "custom-answer",
  "meaning-association",
  "pdf-viewer",
  "playlist",
  "quiz",
]);

export function $isTopLevelBlock(node: LexicalNode | null | undefined): node is LexicalNode {
  return $isDecoratorNode(node) && TOP_LEVEL_BLOCK_TYPES.has(node.getType());
}

/** Move a block out of the top-level paragraph holding it, splitting that paragraph. */
function $liftOutOfParagraph(node: LexicalNode): void {
  const host = node.getParent();
  if (!$isParagraphNode(host) || !$isRootOrShadowRoot(host.getParent())) return;
  const after = node.getNextSiblings();
  if (after.length > 0) {
    const tail = $createParagraphNode()
      .setFormat(host.getFormatType())
      .setIndent(host.getIndent())
      .setDirection(host.getDirection());
    tail.append(...after);
    host.insertAfter(tail);
  }
  host.insertAfter(node);
  if (host.isEmpty()) host.remove();
}

/**
 * Insert pasted nodes, keeping top-level blocks at the top level. Returns false
 * when nothing pasted is such a block, so Lexical's own insert runs instead.
 */
export function $insertPastedNodes(nodes: LexicalNode[], selection: BaseSelection): boolean {
  if (!$isRangeSelection(selection) || !nodes.some($isTopLevelBlock)) return false;
  selection.insertNodes(nodes);
  for (const node of nodes) {
    if ($isTopLevelBlock(node) && node.isAttached()) $liftOutOfParagraph(node);
  }
  const last = nodes[nodes.length - 1];
  if ($isTopLevelBlock(last) && last.isAttached() && $isRootOrShadowRoot(last.getParent())) {
    // Leave the caret on the line after the pasted block, adding one at the end.
    let next = last.getNextSibling();
    if (!next) {
      next = $createParagraphNode();
      last.insertAfter(next);
    }
    if ($isElementNode(next)) next.selectStart();
    else last.selectNext();
  }
  return true;
}

export default function BlockPastePlugin(): null {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
        ({ nodes, selection }) => $insertPastedNodes(nodes, selection),
        COMMAND_PRIORITY_LOW,
      ),
    [editor],
  );
  return null;
}
