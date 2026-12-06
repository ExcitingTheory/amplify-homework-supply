import * as React from "react";
import { createPortal } from "react-dom";
import { useDragLayer } from "react-dnd";
import { Box } from "@mui/material";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import { alpha } from "@mui/material/styles";

import { SEMANTIC_THEME } from "../../themes/semanticTheme";

/**
 * Draws the card being dragged under the pointer.
 *
 * The browser's own drag image is not part of the page: touch drags never get
 * one, and screen recordings of the page leave it out, so the card seemed to
 * vanish while it moved. DragBox turns that image off and this layer draws the
 * card instead, the same way for mouse and touch.
 */
export function DragCardLayer() {
  const { item, itemType, isDragging, offset } = useDragLayer((monitor) => ({
    item: monitor.getItem(),
    itemType: monitor.getItemType(),
    isDragging: monitor.isDragging(),
    offset: monitor.getSourceClientOffset(),
  }));

  if (!isDragging || itemType !== "box" || !offset || typeof document === "undefined") {
    return null;
  }

  const width = item?.cardWidth ?? 140;
  return createPortal(
    <Box
      data-testid="drag-card-preview"
      aria-hidden
      sx={{
        position: "fixed",
        left: 0,
        top: 0,
        zIndex: (theme) => theme.zIndex.tooltip + 1,
        pointerEvents: "none",
        transform: `translate(${offset.x}px, ${offset.y}px)`,
      }}
    >
      <Box
        sx={(theme) => ({
          minHeight: 48,
          m: 0.5,
          px: 1,
          py: 0.75,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 0.5,
          width: `${width}px`,
          boxSizing: "border-box",
          borderRadius: `${SEMANTIC_THEME.radius.control}px`,
          border: "1px solid",
          borderColor: "primary.main",
          bgcolor: alpha(theme.palette.background.paper, 0.97),
          color: "text.primary",
          fontSize: "1rem",
          fontWeight: SEMANTIC_THEME.typography.controlWeight,
          textAlign: "center",
          wordBreak: "break-word",
          boxShadow: theme.shadows[8],
          transform: "rotate(-2deg) scale(1.03)",
          "@media (prefers-reduced-motion: reduce)": { transform: "none" },
        })}
      >
        <DragIndicatorIcon aria-hidden sx={{ fontSize: 18, color: "text.disabled", flexShrink: 0 }} />
        <Box component="span" sx={{ minWidth: 0 }}>
          {item?.answer}
        </Box>
      </Box>
    </Box>,
    document.body,
  );
}
