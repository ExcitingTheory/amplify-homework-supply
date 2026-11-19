import { $getState, createState, type LexicalNode } from "lexical";

/**
 * Persistent identity for a top-level block. Lexical node keys are regenerated
 * on every load, so anything that must stay attached to a block across
 * sessions and collaborators (e.g. comment threads) keys off this instead.
 */
export const blockIdState = createState("blockId", {
  parse: (value) => (typeof value === "string" ? value : ""),
});

export function $getBlockId(node: LexicalNode): string {
  return $getState(node, blockIdState);
}

/** Falls back to the block's position for content saved before block IDs existed. */
export function $getTopLevelBlockId(node: LexicalNode, index: number): string {
  return $getBlockId(node) || `root.${index}`;
}
