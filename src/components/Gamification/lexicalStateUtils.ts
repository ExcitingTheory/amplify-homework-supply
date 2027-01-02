import type { SerializedEditorState, SerializedLexicalNode } from "lexical";

export function parseLexicalJson(
  value: string,
): SerializedEditorState<SerializedLexicalNode> | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(value);
    if (
      parsed &&
      typeof parsed === "object" &&
      "root" in parsed &&
      parsed.root &&
      typeof parsed.root === "object"
    ) {
      return parsed as SerializedEditorState<SerializedLexicalNode>;
    }
  } catch {
    return null;
  }

  return null;
}
