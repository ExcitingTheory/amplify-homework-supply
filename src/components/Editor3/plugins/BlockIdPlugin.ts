/**
 * BlockIdPlugin — gives every top-level block a persistent, unique block ID.
 *
 * Runs as a RootNode transform so IDs are assigned inside the same update that
 * created or pasted the block (no extra undo step). Duplicates, e.g. from
 * copy/paste of a block that already carries an ID, are re-issued.
 */

import { useEffect } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $setState, RootNode } from "lexical";
import { $getBlockId, blockIdState } from "../utils/blockId";

export function $assignBlockIds(root: RootNode): void {
  const seen = new Set<string>();
  for (const child of root.getChildren()) {
    const id = $getBlockId(child);
    if (id && !seen.has(id)) {
      seen.add(id);
      continue;
    }
    const nextId = crypto.randomUUID();
    $setState(child, blockIdState, nextId);
    seen.add(nextId);
  }
}

export default function BlockIdPlugin(): null {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () => editor.registerNodeTransform(RootNode, $assignBlockIds),
    [editor],
  );
  return null;
}
