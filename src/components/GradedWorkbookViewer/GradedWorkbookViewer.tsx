/**
 * GradedWorkbookViewer — Instructor view of a student's completed workbook.
 *
 * Renders the unit's Lexical content in read-only mode and overlays gutter
 * annotations on graded blocks showing wrong answers (including all attempts).
 * Includes a moderation status panel for flagged content review.
 *
 * @module GradedWorkbookViewer
 */

import * as React from "react";
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import {
  Box,
  Paper,
  Typography,
  Chip,
  Divider,
  Alert,
  AlertTitle,
  Stack,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Tooltip,
  LinearProgress,
  IconButton,
  Tabs,
  Tab,
  Button,
  Drawer,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import ShieldIcon from "@mui/icons-material/Shield";
import HistoryIcon from "@mui/icons-material/History";
import CloseIcon from "@mui/icons-material/Close";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { CheckListPlugin } from "@lexical/react/LexicalCheckListPlugin";
import { ClickableLinkPlugin as LexicalClickableLinkPlugin } from "@lexical/react/LexicalClickableLinkPlugin";
import { HashtagPlugin } from "@lexical/react/LexicalHashtagPlugin";
import { HorizontalRulePlugin } from "@lexical/react/LexicalHorizontalRulePlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { TabIndentationPlugin } from "@lexical/react/LexicalTabIndentationPlugin";
import { TablePlugin } from "@lexical/react/LexicalTablePlugin";
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin";

import { AudioPlayerProvider } from "../Editor3/context/AudioPlayerContext";
import { AutocompleteProvider } from "../Editor3/context/SharedAutocompleteContext";
import { DndWrapper } from "../MeaningAssociationExercise/DndWrapper";
import LanguageEditorTheme from "../Editor3/config/LanguageEditorTheme";
import UnitContext from "../../context/unitContext";
import DictionaryContext from "../../context/dictionaryContext";

import YouTubePlugin from "../Editor3/plugins/YouTubePlugin";
import WordBlockPlugin from "../Editor3/plugins/WordBlockPlugin";
import QuizPlugin from "../Editor3/plugins/QuizPlugin";
import MeaningAssociationPlugin from "../Editor3/plugins/MeaningAssociationPlugin";
import PlaylistPlugin from "../Editor3/plugins/PlaylistPlugin";
import PdfViewerPlugin from "../Editor3/plugins/PdfViewerPlugin";
import ImagesPlugin from "../Editor3/plugins/ImagesPlugin";
import AnswerPlugin from "../Editor3/plugins/AnswerPlugin";
import CustomAnswerPlugin from "../Editor3/plugins/CustomAnswerPlugin";

import {
  EditorNodes,
  ALL_TRANSFORMERS,
  onError,
} from "../Editor3/editorConfig";
import { GradedWorkbookStatePlugin } from "./GradedWorkbookStatePlugin";
import { StudentResponsesPanel, type PeerReviewAnswers, type ViewerRole } from "./StudentResponsesPanel";
import { listBlockResponses } from "../../utils/studentResponses";
import { GutterAnnotations } from "./GutterAnnotations";
import { ModerationPanel } from "./ModerationPanel";
import { getGradeCompletionLabel } from "../../utils/gradeTiming";

// ============================================================================
// Types
// ============================================================================

/** A single quiz question response */
export interface QuizResponse {
  selected: string;
  correct: boolean;
}

/** Block-level grade data for a quiz block */
export interface QuizBlockData {
  complete: boolean;
  accuracy: number;
  responses: Record<string, QuizResponse>;
}

/** Block-level grade data for a meaning-association block */
export interface MeaningAssocBlockData {
  complete: boolean;
  accuracy: number;
  matches: Record<string, string>;
}

/** Block-level grade data for a custom-answer block */
export interface CustomAnswerBlockData {
  complete: boolean;
  accuracy: number;
  userAnswer: string | null;
  feedback?: string;
  audioFileId?: string;
  drawingFileId?: string;
}

/** Block-level grade data for an answer (vocab) block */
export interface AnswerBlockData {
  complete: boolean;
  accuracy: number;
  responses: Record<
    string,
    {
      textAnswer?: string;
      audioAnswer?: string;
      audioFileId?: string;
      accuracy?: number;
    }
  >;
}

/** Union of all block data types */
export type GradeBlockData =
  | QuizBlockData
  | MeaningAssocBlockData
  | CustomAnswerBlockData
  | AnswerBlockData;

/** A single grade attempt */
export interface GradeAttempt {
  id: string;
  attempt?: number;
  accuracy: number;
  percentComplete?: number | null;
  complete: boolean;
  timerStarted?: boolean | null;
  data: Record<string, GradeBlockData>;
  feedback?: {
    overall?: string;
    blockFeedback?: Record<string, string>;
    instructorNotes?: string;
  };
  moderationStatus?: string | null;
  moderationFlags?: Record<string, any> | null;
  moderationCheckedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Moderation info */
export interface ModerationInfo {
  status: "pending" | "approved" | "flagged" | null;
  flags?: Record<string, any> | null;
  checkedAt?: string | null;
}

export interface GradedWorkbookViewerProps {
  /** Serialized Lexical JSON content of the unit (Unit.data) */
  contentJson: string;
  /** The student's name for display */
  studentName: string;
  /** All grade attempts for this student/unit (sorted newest first) */
  grades: GradeAttempt[];
  /** Moderation info (from latest grade or standalone) */
  moderation?: ModerationInfo | null;
  /** Callback when instructor triggers a moderation action */
  onModerationAction?: (
    action: "approve" | "flag" | "recheck",
    gradeId: string,
  ) => void;
  /** Optional max height for the workbook content area */
  maxHeight?: string | number;
  /**
   * Who is looking. "student" is the read-only view of their own work: no
   * moderation panel, and recordings load from the student's own storage.
   */
  viewerRole?: ViewerRole;
  peerAnswers?: PeerReviewAnswers;
}

// ============================================================================
// Component
// ============================================================================

export function GradedWorkbookViewer({
  contentJson,
  studentName,
  grades,
  moderation,
  onModerationAction,
  maxHeight,
  viewerRole = "instructor",
  peerAnswers,
}: GradedWorkbookViewerProps) {
  const t = useTranslations("components");
  const tCommon = useTranslations("common");
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [panelOpen, setPanelOpen] = React.useState(false);
  const inheritedUnitContext = React.useContext(UnitContext);
  const dictionaryContext = React.useContext(DictionaryContext);
  const [selectedAttempt, setSelectedAttempt] = React.useState(0);
  const [gutterTab, setGutterTab] = React.useState(0);
  const [gutterWidth, setGutterWidth] = React.useState(320);
  const isDraggingRef = React.useRef(false);
  const startXRef = React.useRef(0);
  const startWidthRef = React.useRef(320);

  const handleMouseDown = React.useCallback(
    (e: React.MouseEvent) => {
      isDraggingRef.current = true;
      startXRef.current = e.clientX;
      startWidthRef.current = gutterWidth;
      e.preventDefault();

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!isDraggingRef.current) return;
        const delta = startXRef.current - moveEvent.clientX;
        const newWidth = Math.max(
          200,
          Math.min(600, startWidthRef.current + delta),
        );
        setGutterWidth(newWidth);
      };

      const handleMouseUp = () => {
        isDraggingRef.current = false;
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    },
    [gutterWidth],
  );

  const currentGrade = grades[selectedAttempt];
  const readOnlyUnitContext = useMemo(
    () => ({
      ...inheritedUnitContext,
      grade: currentGrade,
      dictionary: {
        ...(dictionaryContext.wordMapId || {}),
        ...(inheritedUnitContext.dictionary || {}),
      },
      readOnly: true,
      saveGrade: () => {
        throw new Error("Cannot save grades from the read-only review view");
      },
    }),
    [currentGrade, dictionaryContext.wordMapId, inheritedUnitContext],
  );

  // Collect wrong answers across all attempts for gutter annotations
  const wrongAnswersByBlock = useMemo(() => {
    const result: Record<string, WrongAnswerAnnotation[]> = {};

    grades.forEach((grade, attemptIndex) => {
      if (!grade.data) return;
      const gradeData =
        typeof grade.data === "string" ? JSON.parse(grade.data) : grade.data;
      const attemptNum = grade.attempt || grades.length - attemptIndex;

      Object.entries(gradeData).forEach(([blockId, blockData]) => {
        if (!result[blockId]) result[blockId] = [];
        if (typeof blockData !== "object" || blockData === null) return;

        // Meaning-association blocks — accuracy < 100 means some were wrong
        if ("matches" in blockData) {
          const maData = blockData as MeaningAssocBlockData;
          if (maData.accuracy < 100) {
            result[blockId].push({
              blockId,
              attemptNumber: attemptNum,
              type: "meaning-association",
              accuracy: maData.accuracy,
              timestamp: grade.createdAt,
            });
          }
          return;
        }

        // Quiz, vocabulary and custom-answer blocks. listBlockResponses reads
        // every shape these blocks have saved (quiz attemptedAnswers, the
        // vocabulary feedback map, custom-answer results and userResponse).
        // The old check looked for a `responses` field quizzes never had.
        // Older custom-answer data: no per-question verdict, only a score.
        if ("userAnswer" in blockData) {
          const caData = blockData as CustomAnswerBlockData;
          if (caData.accuracy < 100 && caData.userAnswer) {
            result[blockId].push({
              blockId,
              attemptNumber: attemptNum,
              wrongAnswer: caData.userAnswer,
              feedback: caData.feedback,
              type: "custom-answer",
              accuracy: caData.accuracy,
              timestamp: grade.createdAt,
            });
          }
          return;
        }

        const type: WrongAnswerAnnotation["type"] =
          "attemptedAnswers" in blockData || "responses" in blockData
            ? "quiz"
            : "totalWords" in blockData
              ? "answer"
              : "custom-answer";
        for (const entry of listBlockResponses(blockData)) {
          const { verdict, text, transcript, reason } = entry.record;
          if (verdict !== "incorrect" && verdict !== "misspelled" && verdict !== "error") {
            continue;
          }
          result[blockId].push({
            blockId,
            questionId: entry.key,
            attemptNumber: attemptNum,
            wrongAnswer: text ?? transcript,
            feedback: reason,
            type,
            accuracy: (blockData as { accuracy?: number }).accuracy,
            timestamp: grade.createdAt,
          });
        }
      });
    });

    return result;
  }, [grades]);

  const initialConfig = useMemo(
    () => ({
      namespace: "GradedWorkbookViewer",
      theme: LanguageEditorTheme,
      onError,
      editable: false,
      editorState: null,
      nodes: [...EditorNodes],
    }),
    [],
  );

  const overallAccuracy = currentGrade?.accuracy ?? 0;
  // Attempts finished before percentComplete was saved have none stored.
  const percentComplete =
    currentGrade?.complete && currentGrade.percentComplete == null
      ? 100
      : currentGrade?.percentComplete;
  const accuracyColor =
    overallAccuracy >= 80
      ? "success"
      : overallAccuracy >= 60
        ? "warning"
        : "error";
  const currentCompletionLabel = getGradeCompletionLabel(currentGrade);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {/* Header */}
      <Paper elevation={1} sx={{ p: 2, mb: 2 }}>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          flexWrap="wrap"
          gap={1}
        >
          <Box>
            <Typography variant="h6" component="h2">
              {t("gradedWorkbookViewer.title", { name: studentName })}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {currentCompletionLabel
                ? t("gradedWorkbookViewer.summaryWithCompletion", {
                    count: grades.length,
                    status: currentGrade?.complete ? "complete" : "inProgress",
                    completion: currentCompletionLabel,
                  })
                : t("gradedWorkbookViewer.summary", {
                    count: grades.length,
                    status: currentGrade?.complete ? "complete" : "inProgress",
                  })}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: "wrap", gap: 1 }}>
            <Chip
              icon={
                overallAccuracy >= 80 ? (
                  <CheckCircleOutlineIcon />
                ) : (
                  <ErrorOutlineIcon />
                )
              }
              label={t("gradedWorkbookViewer.accuracyChip", {
                percent: Math.round(overallAccuracy),
              })}
              color={accuracyColor}
              variant="outlined"
            />
            {percentComplete != null && (
              <Chip
                label={t("gradedWorkbookViewer.percentCompleteChip", {
                  percent: Math.round(percentComplete),
                })}
                variant="outlined"
                size="small"
              />
            )}
            {moderation && moderation.status === "flagged" && (
              <Chip
                icon={<WarningAmberIcon />}
                label={t("gradedWorkbookViewer.contentFlagged")}
                color="error"
                size="small"
              />
            )}
          </Stack>
        </Stack>

        {/* Attempt selector */}
        {grades.length > 1 && (
          <Box sx={{ mt: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: { xs: "wrap", sm: "nowrap" }, gap: 1 }}>
              <HistoryIcon fontSize="small" color="action" />
              <Typography variant="caption" color="text.secondary">
                {t("gradedWorkbookViewer.attemptsLabel")}
              </Typography>
              {grades.map((grade, index) => {
                const attempt = grade.attempt || grades.length - index;
                const percent = Math.round(grade.accuracy);
                const completion = getGradeCompletionLabel(grade);
                return (
                  <Chip
                    key={grade.id}
                    label={
                      completion
                        ? t("gradedWorkbookViewer.attemptChipWithCompletion", {
                            attempt,
                            percent,
                            completion,
                          })
                        : t("gradedWorkbookViewer.attemptChip", {
                            attempt,
                            percent,
                          })
                    }
                    size="small"
                    color={index === selectedAttempt ? "primary" : "default"}
                    variant={index === selectedAttempt ? "filled" : "outlined"}
                    onClick={() => setSelectedAttempt(index)}
                  />
                );
              })}
            </Stack>
          </Box>
        )}
      </Paper>

      {/* Moderation Panel */}
      {moderation && viewerRole === "instructor" && (
        <ModerationPanel
          moderation={moderation}
          gradeId={currentGrade?.id || ""}
          onAction={onModerationAction}
        />
      )}

      {isMobile && (
        <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
          {[t("studentResponses.tabAnswers"), t("studentResponses.tabHistory")].map((label, index) => (
            <Button
              key={label}
              variant="outlined"
              sx={{ minHeight: 44 }}
              onClick={() => {
                setGutterTab(index);
                setPanelOpen(true);
              }}
            >
              {label}
            </Button>
          ))}
        </Stack>
      )}

      {/* Main content area: Lexical workbook + gutter */}
      <Box sx={{ display: "flex", flex: 1, minHeight: 0, gap: 2 }}>
        {/* Workbook content */}
        <Paper
          elevation={0}
          variant="outlined"
          sx={{
            flex: 1,
            minWidth: 0,
            overflow: "auto",
            maxHeight: maxHeight || "70vh",
            position: "relative",
          }}
        >
          <UnitContext.Provider value={readOnlyUnitContext}>
            <DndWrapper>
              <AutocompleteProvider>
                <AudioPlayerProvider>
                  <LexicalComposer initialConfig={initialConfig}>
                    <CheckListPlugin />
                    <HashtagPlugin />
                    <HorizontalRulePlugin />
                    <ListPlugin />
                    <TabIndentationPlugin />
                    <MarkdownShortcutPlugin transformers={ALL_TRANSFORMERS} />
                    <TablePlugin />
                    <LexicalClickableLinkPlugin />
                    <YouTubePlugin />
                    <WordBlockPlugin />
                    <QuizPlugin />
                    <MeaningAssociationPlugin />
                    <PlaylistPlugin />
                    <PdfViewerPlugin />
                    <ImagesPlugin captionsEnabled={false} />
                    <AnswerPlugin />
                    <CustomAnswerPlugin />
                    <GradedWorkbookStatePlugin contentJson={contentJson} />

                    <RichTextPlugin
                      contentEditable={
                        <ContentEditable
                          aria-label={t(
                            "gradedWorkbookViewer.contentAriaLabel",
                            { name: studentName },
                          )}
                          style={{
                            width: "100%",
                            padding: "1.5rem",
                            outline: "none",
                            minHeight: "400px",
                          }}
                        />
                      }
                      placeholder={null}
                      ErrorBoundary={LexicalErrorBoundary}
                    />
                  </LexicalComposer>
                </AudioPlayerProvider>
              </AutocompleteProvider>
            </DndWrapper>
          </UnitContext.Provider>
        </Paper>

        {/* Resize handle */}
        {!isMobile && (
          <>
            <Box
              onMouseDown={handleMouseDown}
              sx={{
                width: 8,
                flexShrink: 0,
                cursor: "col-resize",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 1,
                transition: "background-color 0.15s",
                "&:hover": { backgroundColor: "action.hover" },
                "&:active": { backgroundColor: "action.selected" },
              }}
            >
              <Box sx={{ width: 4, height: 32, borderRadius: 2, backgroundColor: "divider" }} />
            </Box>

            <Box sx={{ width: gutterWidth, flexShrink: 0, overflow: "auto", maxHeight: maxHeight || "70vh" }}>
              <Tabs
                value={gutterTab}
                onChange={(_, value) => setGutterTab(value)}
                variant="fullWidth"
                sx={{ minHeight: 36, "& .MuiTab-root": { minHeight: 36 } }}
              >
                <Tab label={t("studentResponses.tabAnswers")} />
                <Tab label={t("studentResponses.tabHistory")} />
              </Tabs>
              {gutterTab === 0 ? (
                <StudentResponsesPanel grade={currentGrade} viewerRole={viewerRole} peerAnswers={peerAnswers} />
              ) : (
                <GutterAnnotations wrongAnswersByBlock={wrongAnswersByBlock} currentAttempt={selectedAttempt} grades={grades} />
              )}
            </Box>
          </>
        )}
      </Box>

      <Drawer
        anchor="right"
        open={isMobile && panelOpen}
        onClose={() => setPanelOpen(false)}
        slotProps={{ paper: { sx: { width: "min(360px, 100vw)", maxWidth: "100vw" } } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1 }}>
          <Typography variant="h6">{t(gutterTab === 0 ? "studentResponses.tabAnswers" : "studentResponses.tabHistory")}</Typography>
          <IconButton aria-label={tCommon("actions.close")} onClick={() => setPanelOpen(false)} sx={{ width: 44, height: 44 }}>
            <CloseIcon />
          </IconButton>
        </Stack>
        <Tabs value={gutterTab} onChange={(_, value) => setGutterTab(value)} variant="fullWidth">
          <Tab label={t("studentResponses.tabAnswers")} />
          <Tab label={t("studentResponses.tabHistory")} />
        </Tabs>
        <Box sx={{ overflow: "auto", minHeight: 0 }}>
          {gutterTab === 0 ? (
            <StudentResponsesPanel grade={currentGrade} viewerRole={viewerRole} peerAnswers={peerAnswers} />
          ) : (
            <GutterAnnotations wrongAnswersByBlock={wrongAnswersByBlock} currentAttempt={selectedAttempt} grades={grades} />
          )}
        </Box>
      </Drawer>

      {/* Feedback section */}
      {currentGrade?.feedback && (
        <Paper elevation={0} variant="outlined" sx={{ mt: 2, p: 2 }}>
          <Typography variant="subtitle2" gutterBottom>
            {t("gradedWorkbookViewer.feedbackTitle", {
              attempt: currentGrade.attempt || grades.length - selectedAttempt,
            })}
          </Typography>
          {currentGrade.feedback.overall && (
            <Typography variant="body2" sx={{ mb: 1 }}>
              {currentGrade.feedback.overall}
            </Typography>
          )}
          {currentGrade.feedback.instructorNotes && (
            <Alert severity="info" sx={{ mt: 1 }}>
              <AlertTitle>
                {t("gradedWorkbookViewer.instructorNotes")}
              </AlertTitle>
              {currentGrade.feedback.instructorNotes}
            </Alert>
          )}
        </Paper>
      )}
    </Box>
  );
}

// ============================================================================
// Supporting types exported for sub-components
// ============================================================================

export interface WrongAnswerAnnotation {
  blockId: string;
  questionId?: string;
  attemptNumber: number;
  wrongAnswer?: string;
  feedback?: string;
  type: "quiz" | "meaning-association" | "custom-answer" | "answer";
  accuracy?: number;
  timestamp: string;
}

export default GradedWorkbookViewer;
