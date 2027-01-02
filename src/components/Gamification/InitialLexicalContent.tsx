import React from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { parseLexicalJson } from "./lexicalStateUtils";

export function InitialLexicalContent({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (json: string) => void;
}) {
  const [editor] = useLexicalComposerContext();
  const hasLoaded = React.useRef(false);
  const isInternalUpdate = React.useRef(false);

  React.useEffect(() => {
    if (hasLoaded.current || !value) return;
    let cancelled = false;
    try {
      const parsed = parseLexicalJson(value);
      if (!parsed || parsed.root.children?.length > 0) {
        const editorState = parsed ? editor.parseEditorState(parsed) : null;
        queueMicrotask(() => {
          if (cancelled || hasLoaded.current) return;
          isInternalUpdate.current = true;
          try {
            if (editorState) {
              editor.setEditorState(editorState);
            } else {
              editor.update(() => {
                const root = $getRoot();
                root.clear();
                root.append($createParagraphNode().append($createTextNode(value)));
              }, { discrete: true });
            }
            hasLoaded.current = true;
          } catch (error) {
            console.error("[InitialLexicalContent] Failed to load content:", error);
          } finally {
            isInternalUpdate.current = false;
          }
        });
      } else {
        hasLoaded.current = true;
      }
    } catch (error) {
      console.error("[InitialLexicalContent] Failed to parse content:", error);
    }
    return () => {
      cancelled = true;
    };
  }, [value, editor]);

  React.useEffect(() => {
    if (!onChange) return;
    return editor.registerUpdateListener(({ editorState }) => {
      if (!isInternalUpdate.current && (hasLoaded.current || !value)) {
        onChange(JSON.stringify(editorState.toJSON()));
      }
    });
  }, [editor, onChange, value]);

  return null;
}
