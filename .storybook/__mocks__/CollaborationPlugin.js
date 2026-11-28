/**
 * Mock CollaborationPlugin for Storybook.
 *
 * With collaboration the editor starts empty and the real plugin seeds the
 * shared document from `initialContent` (the unit's draft) when it is empty.
 * Storybook has no shared document, so this loads that draft into the editor
 * once, as the real plugin does on a first open.
 */

import { useEffect, useRef } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';

export default function YjsCollaborationPlugin({ initialContent }) {
  const [editor] = useLexicalComposerContext();
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current || !initialContent) return;
    loaded.current = true;
    try {
      editor.setEditorState(editor.parseEditorState(initialContent));
    } catch (error) {
      console.warn('[Mock] CollaborationPlugin could not load the draft:', error);
    }
  }, [editor, initialContent]);

  return null;
}
