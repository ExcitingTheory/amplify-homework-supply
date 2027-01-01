"use client";

import * as React from "react";
import { Box, Typography } from "@mui/material";
import UnitContext from "../../../context/unitContext";
import type { CallResponseSlide } from "../../../utils/callResponse/script";
import {
  summarizeSlideBlocks,
  type SlideGrade,
} from "../../../utils/callResponse/gradeCues";

// Lazy: NarrativeReader imports editorConfig, which registers CallResponseNode
// from the plugin that renders this component; a static import would be circular.
const NarrativeReader = React.lazy(() => import("../NarrativeReader"));

function SlideFallback() {
  return <Box sx={{ minHeight: 48 }} aria-busy="true" />;
}

interface CallResponseSlideViewProps {
  slide: CallResponseSlide;
  cueId: string;
  /** Saved slide grade for this cue, used to restore graded block state. */
  slideGrade?: Pick<SlideGrade, "blocks">;
  onSlideGrade?: (cueId: string, grade: SlideGrade) => void;
  ariaLabel: string;
  displayOnly?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readBlocks(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  }
  return isRecord(value) ? value : {};
}

/**
 * Graded workbook blocks (Quiz, MeaningAssociation, ...) read and write grades
 * through UnitContext. Inside a graded slide that context is overridden so the
 * blocks keep their display state in the call-response cue instead of the
 * unit grade directly. Their answers still save to the unit's grade (its id
 * is kept), where the backend scores them with the cue.
 */
function GradedSlideContent({
  slide,
  cueId,
  slideGrade,
  onSlideGrade,
  ariaLabel,
}: CallResponseSlideViewProps & {
  slide: Extract<CallResponseSlide, { type: "lexical" }>;
}) {
  const parentContext = React.useContext(UnitContext);
  const [blocks, setBlocks] = React.useState<Record<string, unknown>>(
    () => slideGrade?.blocks ?? {},
  );
  const blocksRef = React.useRef(blocks);
  const onSlideGradeRef = React.useRef(onSlideGrade);
  onSlideGradeRef.current = onSlideGrade;

  const saveGrade = React.useCallback(
    async (next: unknown) => {
      // Blocks save only their own entry, so it is merged into the others.
      const nextBlocks = { ...blocksRef.current, ...readBlocks(next) };
      blocksRef.current = nextBlocks;
      setBlocks(nextBlocks);
      onSlideGradeRef.current?.(cueId, {
        blocks: nextBlocks,
        ...summarizeSlideBlocks(nextBlocks),
      });
    },
    [cueId],
  );

  const parentGrade = (parentContext as { grade?: Record<string, unknown> | null })?.grade;
  const overriddenContext = React.useMemo(
    () => ({ ...parentContext, grade: { ...(parentGrade ?? {}), data: blocks }, saveGrade }),
    [parentContext, parentGrade, blocks, saveGrade],
  );
  const contentJson = React.useMemo(
    () => JSON.stringify(slide.state),
    [slide.state],
  );

  return (
    <UnitContext.Provider value={overriddenContext}>
      <React.Suspense fallback={<SlideFallback />}>
        <NarrativeReader contentJson={contentJson} ariaLabel={ariaLabel} />
      </React.Suspense>
    </UnitContext.Provider>
  );
}

export default function CallResponseSlideView(
  props: CallResponseSlideViewProps,
) {
  const { slide, ariaLabel, displayOnly } = props;
  if (slide.type === "text") {
    return (
      <Box
        data-testid="call-response-slide"
        sx={{ textAlign: "center", py: 3 }}
      >
        <Typography variant="h3" component="p" aria-label={ariaLabel}>
          {slide.text}
        </Typography>
      </Box>
    );
  }
  if (displayOnly) {
    return <StaticLexicalSlide {...props} slide={slide} />;
  }
  return (
    <Box data-testid="call-response-slide" sx={{ py: 1 }}>
      {slide.graded ? (
        <GradedSlideContent {...props} slide={slide} />
      ) : (
        <React.Suspense fallback={<SlideFallback />}>
          <NarrativeReader
            contentJson={JSON.stringify(slide.state)}
            ariaLabel={ariaLabel}
          />
        </React.Suspense>
      )}
    </Box>
  );
}

function StaticLexicalSlide({
  slide,
  slideGrade,
  ariaLabel,
}: CallResponseSlideViewProps & {
  slide: Extract<CallResponseSlide, { type: "lexical" }>;
}) {
  const parentContext = React.useContext(UnitContext);
  const parentGrade = (parentContext as { grade?: Record<string, unknown> | null })?.grade;
  const context = React.useMemo(
    () => ({
      ...parentContext,
      readOnly: true,
      grade: { ...(parentGrade ?? {}), data: slideGrade?.blocks ?? {} },
      saveGrade: () => { throw new Error("Cannot save grades from a display-only slide"); },
    }),
    [parentContext, parentGrade, slideGrade],
  );
  return (
    <Box data-testid="call-response-slide" sx={{ py: 1 }}>
      <UnitContext.Provider value={context}>
        <React.Suspense fallback={<SlideFallback />}>
          <NarrativeReader contentJson={JSON.stringify(slide.state)} ariaLabel={ariaLabel} />
        </React.Suspense>
      </UnitContext.Provider>
    </Box>
  );
}
