/**
 * Node types that exist only while someone is editing: the AI ghost-text
 * suggestion and its "Generating..." indicator. They serialize as bare
 * { type } records, so a save made while one was on screen stored an empty
 * node in the draft, and publishing copied it into the published lesson.
 * They are removed from content before it is saved or published.
 */
export const TRANSIENT_NODE_TYPES: ReadonlySet<string> = new Set(["ai-content-suggestion", "ai-loading"]);

/** Removes transient nodes under `node` in place; true when any were found. */
export function stripTransientNodes(node: any): boolean {
  if (!node || !Array.isArray(node.children)) return false;
  let changed = false;
  const kept: unknown[] = [];
  for (const child of node.children) {
    if (child && TRANSIENT_NODE_TYPES.has(child.type)) {
      changed = true;
      continue;
    }
    if (stripTransientNodes(child)) changed = true;
    kept.push(child);
  }
  if (changed) node.children = kept;
  return changed;
}

/**
 * Serialized Lexical content (a JSON string or a parsed editor state)
 * without transient nodes, in the form it was given. Content without any is
 * returned unchanged; a string that is not JSON is returned as is.
 */
export function withoutTransientNodes<T extends string | object>(content: T): T {
  if (typeof content === "string") {
    if (![...TRANSIENT_NODE_TYPES].some((type) => content.includes(`"${type}"`))) return content;
    let parsed: any;
    try {
      parsed = JSON.parse(content);
    } catch {
      return content;
    }
    return stripTransientNodes(parsed?.root ?? parsed) ? (JSON.stringify(parsed) as T) : content;
  }
  if (!content || typeof content !== "object") return content;
  const copy: any = structuredClone(content);
  return stripTransientNodes(copy.root ?? copy) ? copy : content;
}
