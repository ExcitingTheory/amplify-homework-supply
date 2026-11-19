/**
 * BlockCommentGutterPlugin — comment icons in the right-hand gutter of every
 * top-level block, plus the thread drawer they open.
 *
 * Blocks with comments always show their icon (with an unresolved badge); other
 * blocks reveal an "add comment" icon while hovered or holding the selection.
 * Threads are keyed by the persistent block ID from `BlockIdPlugin`.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import {
  Box,
  Button,
  IconButton,
  Menu,
  MenuItem,
  Popover,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslations } from "next-intl";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { mergeRegister } from "@lexical/utils";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
} from "lexical";
import { CommentGutterIcon } from "../../Workbook/CommentGutterIcon";
import { CommentThreadDrawer } from "../../Workbook/CommentThreadDrawer";
import { useWorkbookComments } from "../../../yjs/workbookHooks";
import type { BlockCommentStore } from "../../../yjs/blockComments";
import { PROMPT_AI_COMPLETION_COMMAND } from "../constants/aiCompletion";
import { $getTopLevelBlockId } from "../utils/blockId";

const GUTTER_GAP = 8;
const ICON_SIZE = 34;

interface GutterRow {
  key: string;
  blockId: string;
  top: number;
  bottom: number;
  iconTop: number;
  left: number;
}

export interface BlockCommentGutterPluginProps {
  /** Positioned element the icons are portaled into; must contain the editor root. */
  anchorElem: HTMLElement;
  store: BlockCommentStore | null;
  currentUsername?: string;
  showAIActions?: boolean;
  onOpenBlockSuggestions?: () => void;
}

export default function BlockCommentGutterPlugin({
  anchorElem,
  store,
  currentUsername = "",
  showAIActions = false,
  onOpenBlockSuggestions,
}: BlockCommentGutterPluginProps): React.ReactPortal | null {
  const [editor] = useLexicalComposerContext();
  const t = useTranslations("editor.ai");
  const [rows, setRows] = useState<GutterRow[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [drawerBlockId, setDrawerBlockId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [actionMenuAnchor, setActionMenuAnchor] = useState<HTMLElement | null>(
    null,
  );
  const [promptAnchor, setPromptAnchor] = useState<HTMLElement | null>(null);
  const [promptTargetKey, setPromptTargetKey] = useState<string | null>(null);
  const [promptText, setPromptText] = useState("");
  const [promptError, setPromptError] = useState(false);
  const rowsRef = useRef<GutterRow[]>([]);

  const { threads, replyToComment, resolveThread } = useWorkbookComments(store);

  const countsByBlock = useMemo(() => {
    const counts = new Map<string, { total: number; unresolved: number }>();
    for (const thread of threads) {
      const entry = counts.get(thread.blockId) ?? { total: 0, unresolved: 0 };
      entry.total += 1;
      if (!thread.resolved) entry.unresolved += 1;
      counts.set(thread.blockId, entry);
    }
    return counts;
  }, [threads]);

  useEffect(() => {
    let frame = 0;
    const observer = new ResizeObserver(() => schedule());
    const observed = new Set<Element>();

    function refresh() {
      const root = editor.getRootElement();
      if (!root) {
        rowsRef.current = [];
        setRows([]);
        return;
      }
      const anchorRect = anchorElem.getBoundingClientRect();
      const offsetTop = anchorElem.scrollTop - anchorRect.top;
      const left =
        root.getBoundingClientRect().right -
        anchorRect.left +
        anchorElem.scrollLeft +
        GUTTER_GAP;

      editor.getEditorState().read(() => {
        const selection = $getSelection();
        const selectedNode = $isRangeSelection(selection)
          ? selection.focus.getNode()
          : selection?.getNodes()[0];
        setActiveKey(selectedNode?.getTopLevelElement()?.getKey() ?? null);

        const nextRows = $getRoot()
          .getChildren()
          .flatMap((node, index) => {
            const key = node.getKey();
            const element = editor.getElementByKey(key);
            if (!element) return [];
            const rect = element.getBoundingClientRect();
            const lineHeight =
              parseFloat(window.getComputedStyle(element).lineHeight) || 24;
            const top = rect.top + offsetTop;
            return [
              {
                key,
                blockId: $getTopLevelBlockId(node, index),
                top,
                bottom: top + rect.height,
                iconTop: top + Math.min(rect.height, lineHeight) / 2 - ICON_SIZE / 2,
                left,
              },
            ];
          });
        rowsRef.current = nextRows;
        setRows(nextRows);

        const elements = new Set<Element>([
          anchorElem,
          root,
          ...nextRows.flatMap(({ key }) => editor.getElementByKey(key) ?? []),
        ]);
        observed.forEach((element) => {
          if (!elements.has(element)) {
            observer.unobserve(element);
            observed.delete(element);
          }
        });
        elements.forEach((element) => {
          if (!observed.has(element)) {
            observer.observe(element);
            observed.add(element);
          }
        });
      });
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    }

    const scrollers = [anchorElem, anchorElem.parentElement].filter(
      (element): element is HTMLElement => element !== null,
    );
    const unregister = mergeRegister(
      editor.registerUpdateListener(schedule),
      editor.registerRootListener(schedule),
    );
    window.addEventListener("resize", schedule);
    scrollers.forEach((element) =>
      element.addEventListener("scroll", schedule, { passive: true }),
    );
    schedule();
    return () => {
      unregister();
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      scrollers.forEach((element) =>
        element.removeEventListener("scroll", schedule),
      );
    };
  }, [editor, anchorElem]);

  useEffect(() => {
    // Listen on the scroller so moving from a block across the gutter padding keeps its icon visible.
    const hoverTarget = anchorElem.parentElement ?? anchorElem;
    function onMouseMove(event: MouseEvent) {
      const anchorRect = anchorElem.getBoundingClientRect();
      const y = event.clientY - anchorRect.top + anchorElem.scrollTop;
      const row = rowsRef.current.find(
        ({ top, bottom }) => y >= top && y < bottom,
      );
      const nextKey = row?.key ?? null;
      setHoverKey((prev) => (prev === nextKey ? prev : nextKey));
    }
    function onMouseLeave() {
      setHoverKey(null);
    }
    hoverTarget.addEventListener("mousemove", onMouseMove, { passive: true });
    hoverTarget.addEventListener("mouseleave", onMouseLeave, { passive: true });
    return () => {
      hoverTarget.removeEventListener("mousemove", onMouseMove);
      hoverTarget.removeEventListener("mouseleave", onMouseLeave);
    };
  }, [anchorElem]);

  const handleAddComment = useCallback(
    (text: string) => {
      if (store && drawerBlockId) store.addComment(drawerBlockId, text);
    },
    [store, drawerBlockId],
  );

  const drawerThreads = useMemo(
    () => threads.filter((thread) => thread.blockId === drawerBlockId),
    [threads, drawerBlockId],
  );

  const handlePromptCompletion = useCallback(() => {
    if (!promptText.trim() || !promptTargetKey) return;
    const handled = editor.dispatchCommand(PROMPT_AI_COMPLETION_COMMAND, {
      prompt: promptText,
      nodeKey: promptTargetKey,
    });
    if (!handled) {
      setPromptError(true);
      return;
    }
    setPromptAnchor(null);
    setPromptText("");
    setPromptError(false);
  }, [editor, promptTargetKey, promptText]);

  const handleOpenBlockSuggestions = useCallback(() => {
    const nodeKey = promptTargetKey;
    if (!nodeKey) return;
    editor.update(() => {
      const block = $getNodeByKey(nodeKey);
      if (block?.isAttached()) block.selectEnd();
    }, { tag: "skip-collab" });
    setActionMenuAnchor(null);
    onOpenBlockSuggestions?.();
  }, [editor, onOpenBlockSuggestions, promptTargetKey]);

  if (!store) return null;

  const visibleRows = rows.filter(
    (row) =>
      countsByBlock.has(row.blockId) ||
      row.key === hoverKey ||
      row.key === activeKey ||
      (drawerOpen && row.blockId === drawerBlockId),
  );

  return createPortal(
    <>
      {visibleRows.map((row) => {
        const counts = countsByBlock.get(row.blockId);
        return (
          <div
            key={row.key}
            className="editor-comment-gutter-item"
            data-block-id={row.blockId}
            style={{ top: row.iconTop, left: row.left }}
          >
            <div className="editor-comment-gutter-actions">
              <CommentGutterIcon
                commentCount={counts?.total ?? 0}
                unresolvedCount={counts?.unresolved ?? 0}
                onClick={() => {
                  setDrawerBlockId(row.blockId);
                  setDrawerOpen(true);
                }}
              />
              {showAIActions && (
                <IconButton
                  size="small"
                  title={t("autocompletePreference.heading")}
                  aria-label={t("autocompletePreference.heading")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    setPromptTargetKey(row.key);
                    setActionMenuAnchor(event.currentTarget);
                  }}
                  sx={{ opacity: 0.3, "&:hover": { opacity: 1 } }}
                >
                  <AutoAwesomeIcon fontSize="small" />
                </IconButton>
              )}
            </div>
          </div>
        );
      })}
      <Menu
        anchorEl={actionMenuAnchor}
        open={Boolean(actionMenuAnchor)}
        onClose={() => setActionMenuAnchor(null)}
      >
        <MenuItem
          onClick={() => {
            setPromptAnchor(actionMenuAnchor);
            setActionMenuAnchor(null);
            setPromptError(false);
          }}
        >
          {t("autocompletePreference.heading")}
        </MenuItem>
        <MenuItem onClick={handleOpenBlockSuggestions}>
          {t("blockSuggestionMenu.aiTitle")}
        </MenuItem>
      </Menu>
      <Popover
        anchorEl={promptAnchor}
        open={Boolean(promptAnchor)}
        onClose={() => {
          setPromptAnchor(null);
          setPromptError(false);
        }}
        anchorOrigin={{ vertical: "center", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <Box
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            handlePromptCompletion();
          }}
          sx={{ p: 2, width: 320, maxWidth: "calc(100vw - 32px)" }}
        >
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {t("autocompletePreference.heading")}
          </Typography>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={2}
            maxRows={5}
            value={promptText}
            onChange={(event) => setPromptText(event.target.value)}
            placeholder={t("unifiedGenerateModal.defaultInputPlaceholder")}
            error={promptError}
            helperText={promptError ? t("blockSuggestionMenu.error") : undefined}
          />
          <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 1.5 }}>
            <Button
              onClick={() => {
                setPromptAnchor(null);
                setPromptError(false);
              }}
            >
              {t("unifiedGenerateModal.cancel")}
            </Button>
            <Button type="submit" variant="contained" disabled={!promptText.trim()}>
              {t("unifiedGenerateModal.generate")}
            </Button>
          </Stack>
        </Box>
      </Popover>
      <CommentThreadDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        blockId={drawerBlockId ?? ""}
        threads={drawerThreads}
        onAddComment={handleAddComment}
        onReply={replyToComment}
        onResolve={resolveThread}
        currentUsername={currentUsername}
      />
    </>,
    anchorElem,
  );
}
