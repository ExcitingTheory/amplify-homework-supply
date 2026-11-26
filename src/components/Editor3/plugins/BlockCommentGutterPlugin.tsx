/**
 * BlockCommentGutterPlugin — comment icons in the right-hand gutter of every
 * top-level block, plus the thread drawer they open.
 *
 * Blocks with comments always show their icon (with an unresolved badge); other
 * blocks reveal an "add comment" icon while hovered or holding the selection.
 * Threads are keyed by the persistent block ID from `BlockIdPlugin`.
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import CloseIcon from "@mui/icons-material/Close";
import SendIcon from "@mui/icons-material/Send";
import {
  Box,
  IconButton,
  InputBase,
  Menu,
  MenuItem,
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
  lineLeft: number;
  lineWidth: number;
  lineHeight: number;
}

interface GutterActionTarget {
  key: string;
  button: HTMLButtonElement;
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
  const [actionMenu, setActionMenu] = useState<GutterActionTarget | null>(null);
  const [promptTarget, setPromptTarget] = useState<GutterActionTarget | null>(null);
  const [promptText, setPromptText] = useState("");
  const [promptError, setPromptError] = useState(false);
  const rowsRef = useRef<GutterRow[]>([]);
  const actionMenuId = useId();
  const promptErrorId = useId();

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
      const offsetLeft = anchorElem.scrollLeft - anchorRect.left;
      const left = root.getBoundingClientRect().right + offsetLeft + GUTTER_GAP;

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
                lineLeft: rect.left + offsetLeft,
                lineWidth: rect.width,
                lineHeight: Math.min(rect.height, lineHeight),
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

  const closePrompt = () => {
    promptTarget?.button.focus();
    setPromptTarget(null);
  };

  const handlePromptCompletion = () => {
    const prompt = promptText.trim();
    if (!prompt || !promptTarget) return;
    const target = promptTarget;
    const handled = editor.dispatchCommand(PROMPT_AI_COMPLETION_COMMAND, {
      prompt,
      nodeKey: target.key,
      onError: () => {
        setPromptTarget(target);
        setPromptText(prompt);
        setPromptError(true);
      },
    });
    if (!handled) {
      setPromptError(true);
      return;
    }
    // The completion command moves focus back into the editor.
    setPromptTarget(null);
  };

  const handleOpenBlockSuggestions = () => {
    if (!actionMenu) return;
    editor.update(() => {
      const block = $getNodeByKey(actionMenu.key);
      if (block?.isAttached()) block.selectEnd();
    }, { tag: "skip-collab" });
    setActionMenu(null);
    onOpenBlockSuggestions?.();
  };

  if (!store) return null;

  const menuOpen = rows.some((row) => row.key === actionMenu?.key);
  const promptRow = showAIActions ? rows.find((row) => row.key === promptTarget?.key) : undefined;
  const visibleRows = rows.filter(
    (row) =>
      countsByBlock.has(row.blockId) ||
      row.key === hoverKey ||
      row.key === activeKey ||
      row.key === actionMenu?.key ||
      row.key === promptTarget?.key ||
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
                  aria-haspopup="menu"
                  aria-expanded={row.key === actionMenu?.key}
                  aria-controls={row.key === actionMenu?.key ? actionMenuId : undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    setPromptTarget(null);
                    setActionMenu({ key: row.key, button: event.currentTarget });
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
      {actionMenu && (
        <Menu
          anchorEl={actionMenu.button}
          open={showAIActions && menuOpen}
          anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
          transformOrigin={{ vertical: "top", horizontal: "right" }}
          disablePortal={false}
          disableRestoreFocus
          onClose={() => {
            actionMenu.button.focus();
            setActionMenu(null);
          }}
          slotProps={{ list: { id: actionMenuId } }}
        >
          <MenuItem
            onClick={() => {
              setPromptTarget(actionMenu);
              setActionMenu(null);
              setPromptText("");
              setPromptError(false);
            }}
          >
            {t("autocompletePreference.heading")}
          </MenuItem>
          <MenuItem onClick={handleOpenBlockSuggestions}>
            {t("blockSuggestionMenu.aiTitle")}
          </MenuItem>
        </Menu>
      )}
      {promptRow && (
        <Box
          key={promptRow.key}
          component="form"
          aria-label={t("autocompletePreference.heading")}
          onSubmit={(event) => {
            event.preventDefault();
            handlePromptCompletion();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              closePrompt();
            }
          }}
          style={{ top: promptRow.top, left: promptRow.lineLeft, width: promptRow.lineWidth, height: promptRow.lineHeight }}
          sx={{
            position: "absolute",
            zIndex: 10,
            display: "flex",
            alignItems: "center",
            gap: 0.5,
            px: 0.5,
            boxSizing: "border-box",
            borderRadius: 1,
            bgcolor: "background.paper",
            boxShadow: (theme) => `inset 0 0 0 1px ${(theme.vars || theme).palette.primary.main}`,
          }}
        >
          <InputBase
            autoFocus
            value={promptText}
            onChange={(event) => {
              setPromptText(event.target.value);
              setPromptError(false);
            }}
            placeholder={t("unifiedGenerateModal.defaultInputPlaceholder")}
            error={promptError}
            inputProps={{
              "aria-label": t("unifiedGenerateModal.defaultInputPlaceholder"),
              "aria-describedby": promptError ? promptErrorId : undefined,
            }}
            sx={{ flex: 1, minWidth: 0, "& input": { py: 0 } }}
          />
          <IconButton
            size="small"
            title={t("unifiedGenerateModal.cancel")}
            aria-label={t("unifiedGenerateModal.cancel")}
            onClick={closePrompt}
            sx={{ p: 0.25 }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
          <IconButton
            type="submit"
            size="small"
            color="primary"
            title={t("unifiedGenerateModal.generate")}
            aria-label={t("unifiedGenerateModal.generate")}
            disabled={!promptText.trim()}
            sx={{ p: 0.25 }}
          >
            <SendIcon fontSize="small" />
          </IconButton>
          {promptError && (
            <Typography
              id={promptErrorId}
              role="alert"
              variant="caption"
              color="error"
              sx={{ position: "absolute", top: "100%", left: 0, bgcolor: "background.paper" }}
            >
              {t("blockSuggestionMenu.error")}
            </Typography>
          )}
        </Box>
      )}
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
