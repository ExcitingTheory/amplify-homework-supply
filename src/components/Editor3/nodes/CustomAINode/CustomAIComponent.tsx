/**
 * @fileoverview CustomAIComponent - Student-facing AI-graded exercise.
 *
 * Renders an immutable exercise interface where students submit answers
 * in the configured input mode (text/audio/image/drawing). Submissions
 * are graded in the browser and then by the submitAnswer Server Action,
 * against the block's question and criteria in the published unit.
 *
 * @module CustomAINode/CustomAIComponent
 */

import React, {
  useState,
  useRef,
  useEffect,
  useContext,
  lazy,
  Suspense,
} from "react";
import { useTranslations } from "next-intl";
import {
  Box,
  Typography,
  ToggleButton,
  ToggleButtonGroup,
  CircularProgress,
} from "@mui/material";
import { createEmptyHistoryState } from "@lexical/react/LexicalHistoryPlugin";

import PlainTextAnswerInput from "../../components/PlainTextAnswerInput";
import AudioAutoSubmitWrapper from "../../components/AudioAutoSubmitWrapper";
import AudioWaveformPlayer from "../../components/AudioWaveformPlayer";
import UnitContext from "../../../../context/unitContext";
import DictionaryContext from "../../../../context/dictionaryContext";
import { WorkbookBlockEnhancements } from "../../components/WorkbookBlockEnhancements";
import { ExerciseBlockCard } from "../../components/ExerciseBlockCard";
import { ExerciseProgressMeters } from "../../components/ExerciseProgressMeters";
import { StaticQuestionReview } from "../../components/StaticQuestionReview";
import { AUDIO_WAVEFORM_PLAYER_DEFAULTS } from "../../../../utils/waveformDefaults";
import {
  gradeAnswer,
  type SubmitAnswerRequest,
} from "../../../../utils/serverGrading";
import getCachedUrl from "../../../../utils/getCachedUrl";
import {
  buildResponse,
  createResponseAttemptId,
  INPUT_METHOD,
} from "../../../../utils/studentResponses";
import { useResponseRecorder } from "../../../../hooks/useResponseRecorder";
import { uploadStudentSubmission } from "../../../../utils/userSubmissionStorage";

import type { CustomAIInputMode } from "../../plugins/CustomAIPlugin";

const SketchPad = lazy(() => import("../../components/SketchPad"));
const CUSTOM_AI_BLOCK_TYPE = "custom-ai";

interface GradingResponse {
  correct: boolean;
  score: number;
  feedback: string;
}

interface CustomAIComponentProps {
  className: { base: string; focus: string };
  format: string;
  nodeKey: string;
  responseBlockId?: string;
  ids: string[];
  inputMode: CustomAIInputMode;
  criteria: string;
  allowedInput: CustomAIInputMode[];
}

interface ServerGrading {
  result: GradingResponse;
  token?: string;
  pending?: SubmitAnswerRequest;
}

export default function CustomAIComponent(props: CustomAIComponentProps) {
  const { readOnly } = useContext(UnitContext);
  return readOnly ? (
    <StaticQuestionReview
      className={props.className?.base}
      blockType={CUSTOM_AI_BLOCK_TYPE}
      blockKey={props.responseBlockId || props.nodeKey}
      ids={props.ids}
    />
  ) : <InteractiveCustomAI {...props} />;
}

/**
 * Grade one answer in the browser and then on the server, by the same rules:
 * the question and the block's criteria come from the unit itself. Offline,
 * the server grades it at sync.
 */
function toGradingResponse(r: Record<string, any> = {}): GradingResponse {
  return {
    correct: (r.correct ?? r.answer) === true,
    score: typeof r.score === "number" ? r.score : 0,
    feedback: r.feedback ?? r.reason ?? "",
    ...(r.pending || r.provisional ? { provisional: true } : {}),
  } as GradingResponse;
}

async function gradeOnServer(
  request: SubmitAnswerRequest,
  onResult?: (result: GradingResponse) => void,
): Promise<ServerGrading> {
  const graded = await gradeAnswer(
    request,
    onResult ? (r) => onResult(toGradingResponse(r)) : undefined,
  );
  if (graded.error && !graded.result?.provisional) throw new Error(graded.error);
  return {
    result: toGradingResponse(graded.result),
    token: graded.token,
    pending: graded.pending,
  };
}

function InteractiveCustomAI({
  className,
  nodeKey,
  responseBlockId,
  ids: questionIDs,
  inputMode: defaultInputMode,
  // `criteria` is read by the server from the unit, not sent from here.
  allowedInput,
}: CustomAIComponentProps) {
  const t = useTranslations("workbook");
  const tEditor = useTranslations("editor");

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, GradingResponse>>({});
  const [grading, setGrading] = useState<Record<string, boolean>>({});
  const [currentInputMethod, setCurrentInputMethod] =
    useState<CustomAIInputMode>(
      allowedInput?.[0] || defaultInputMode || "text",
    );

  const sharedHistoryState = useRef(createEmptyHistoryState());
  const completionSavedRef = useRef(false);

  const { grade, saveGrade, workbook, createGrade, unit } = useContext(UnitContext);
  const unitId = (unit as { id?: string } | undefined)?.id ?? "";
  const blockRef = responseBlockId ?? "";
  const { questionBank } = useContext(DictionaryContext);
  const questionBankMap = (questionBank || {}) as Record<string, any>;
  const workbookApi = workbook as any;

  const gradeId = grade?.id;
  const blockDataKey = responseBlockId || nodeKey;
  const inProgress = grade?.data?.[blockDataKey];

  // Saves what the student actually submitted for each question (typed
  // text, recording, drawing strokes, uploaded photo) with the grader's
  // verdict as GradeResponse items, for teacher review.
  const recordResponse = useResponseRecorder({
    grade,
    blockKey: blockDataKey,
    createGrade,
  });

  // Lets the recorder upload a spoken first answer, before any grade exists.
  const latestGradeIdRef = useRef(gradeId);
  latestGradeIdRef.current = gradeId;
  const ensureGradeId = React.useCallback(async () => {
    if (latestGradeIdRef.current) return latestGradeIdRef.current;
    const created = await (createGrade as () => Promise<{ id?: string } | null>)();
    return created?.id ?? "";
  }, [createGrade]);

  // Fields this component has written to its block. Merged into every block
  // save so a save made while the grade in context is a render behind cannot
  // drop them (for example `complete`).
  const ownBlockFieldsRef = useRef<Record<string, unknown>>({});
  const saveBlock = React.useCallback(
    (fields: Record<string, unknown>) => {
      ownBlockFieldsRef.current = { ...ownBlockFieldsRef.current, ...fields };
      saveGrade({
        [blockDataKey]: {
          ...(grade?.data?.[blockDataKey] || {}),
          ...ownBlockFieldsRef.current,
        },
      });
    },
    [blockDataKey, grade, saveGrade],
  );

  // Reset when grade changes
  const gradeIdRef = useRef(gradeId);
  useEffect(() => {
    if (gradeId && gradeId !== gradeIdRef.current) {
      gradeIdRef.current = gradeId;
      ownBlockFieldsRef.current = {};
      if (!grade?.data?.[blockDataKey]) {
        setAnswers({});
        setFeedback({});
        setGrading({});
        completionSavedRef.current = false;
      }
    }
  }, [blockDataKey, gradeId, grade?.data]);

  // Load saved feedback from progress data
  useEffect(() => {
    if (inProgress?.complete && inProgress?.feedback) {
      const completeFeedback: Record<string, GradingResponse> = {};
      questionIDs?.forEach((qid) => {
        // Show each question's saved verdict when we have it.
        const saved = inProgress.results?.[qid];
        completeFeedback[qid] = {
          correct: saved?.answer ?? true,
          score: saved?.score ?? (inProgress.score || 100),
          feedback:
            saved?.reason ||
            inProgress.feedback ||
            t("customAIComponent.completed"),
        };
      });
      setFeedback(completeFeedback);
    }
  }, [inProgress, questionIDs, t]);

  // Reset completion guard when exercise changes
  useEffect(() => {
    completionSavedRef.current = false;
  }, [nodeKey]);

  // Track completion
  useEffect(() => {
    if (completionSavedRef.current) return;
    if (!questionIDs || questionIDs.length === 0) return;

    const allAnswered = questionIDs.every((qid) => feedback[qid] !== undefined);

    if (allAnswered && !inProgress?.complete) {
      completionSavedRef.current = true;

      // Calculate average score
      const scores = questionIDs.map((qid) => feedback[qid]?.score || 0);
      const avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;

      const firstId = questionIDs[0];
      // Update this exercise's block; saveGrade keeps the other blocks.
      saveBlock({
        complete: true,
        userResponse: answers[firstId] || "",
        feedback: feedback[firstId]?.feedback || "All questions completed",
        accuracy: avgScore / 100,
        score: avgScore,
        // Per-question verdicts, so a reload shows each question's result.
        results: Object.fromEntries(
          questionIDs.map((qid) => [
            qid,
            {
              answer: feedback[qid]?.correct === true,
              score: feedback[qid]?.score ?? 0,
              reason: (feedback[qid]?.feedback || "").slice(0, 500),
            },
          ]),
        ),
      });
    }
  }, [feedback, questionIDs, saveBlock, inProgress, answers]);

  const handleInputChange = (
    _: React.MouseEvent<HTMLElement>,
    newMethod: CustomAIInputMode,
  ) => {
    if (newMethod) setCurrentInputMethod(newMethod);
  };

  const handleTextSubmit = async (questionID: string, text: string) => {
    const question = questionBankMap[questionID];
    if (!question) return;

    setGrading((prev) => ({ ...prev, [questionID]: true }));

    try {
      const { result, token, pending } = await gradeOnServer(
        {
          unitId,
          blockRef,
          questionKey: questionID,
          answer: { inputMethod: "text", text },
        },
        // The browser's result shows at once; the server's replaces it.
        (early) => setFeedback((prev) => ({ ...prev, [questionID]: early })),
      );

      recordResponse(
        questionID,
        buildResponse({
          inputMethod: INPUT_METHOD.text,
          prompt: question.prompt || question.question,
          text,
          result: pending ? undefined : result,
        }),
        { token, pending },
      );
      setFeedback((prev) => ({ ...prev, [questionID]: result }));
      workbookApi?.setFeedback?.(nodeKey, {
        text: result.feedback,
        timestamp: Date.now(),
      });
    } catch (error) {
      console.error("[CustomAIComponent] Grading error:", error);
      recordResponse(
        questionID,
        buildResponse({
          inputMethod: INPUT_METHOD.text,
          prompt: question.prompt || question.question,
          text,
          result: { error: (error as Error)?.message || String(error) },
        }),
      );
      setFeedback((prev) => ({
        ...prev,
        [questionID]: {
          correct: false,
          score: 0,
          feedback: t("customAIComponent.gradingError"),
        },
      }));
    } finally {
      setGrading((prev) => ({ ...prev, [questionID]: false }));
    }
  };

  const handleDrawingSubmit = async (
    questionID: string,
    imageBase64: string,
    imagePath?: string | null,
  ) => {
    const question = questionBankMap[questionID];
    if (!question) return;

    setGrading((prev) => ({ ...prev, [questionID]: true }));
    const record = (result: unknown, options?: { token?: string; pending?: SubmitAnswerRequest }) =>
      recordResponse(
        questionID,
        buildResponse({
          inputMethod: INPUT_METHOD.image,
          prompt: question.prompt || question.question,
          imagePath,
          result,
        }),
        options,
      );

    try {
      const { result, token, pending } = await gradeOnServer({
        unitId,
        blockRef,
        questionKey: questionID,
        answer: {
          inputMethod: imagePath ? "image" : "drawing",
          imageBase64,
          ...(imagePath ? { imagePath } : {}),
        },
      });

      record(pending ? undefined : result, { token, pending });
      setFeedback((prev) => ({ ...prev, [questionID]: result }));
      workbookApi?.setFeedback?.(nodeKey, {
        text: result.feedback,
        timestamp: Date.now(),
      });
    } catch (error) {
      console.error("[CustomAIComponent] Drawing grading error:", error);
      record({ error: (error as Error)?.message || String(error) });
      setFeedback((prev) => ({
        ...prev,
        [questionID]: {
          correct: false,
          score: 0,
          feedback: t("customAIComponent.gradingError"),
        },
      }));
    } finally {
      setGrading((prev) => ({ ...prev, [questionID]: false }));
    }
  };

  const totalQuestions = questionIDs?.length || 0;
  const answeredCount = Object.keys(feedback).length;
  const correctCount = Object.values(feedback).filter(
    (result) => result?.correct === true,
  ).length;
  const percentComplete =
    totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0;
  const accuracy = answeredCount > 0 ? (correctCount / answeredCount) * 100 : 0;
  const graded = totalQuestions > 0 && answeredCount >= totalQuestions;

  const blockGradeData = grade?.data?.[blockDataKey];
  const nailedIt = blockGradeData?.nailedIt === true;

  const MODE_LABELS: Record<CustomAIInputMode, string> = {
    text: t("customAIComponent.modeText"),
    audio: t("customAIComponent.modeAudio"),
    drawing: t("customAIComponent.modeDrawing"),
    image: t("customAIComponent.modeImage"),
  };

  return (
    <WorkbookBlockEnhancements blockId={nodeKey} nailedIt={nailedIt}>
      <div className={className?.base}>
        <ExerciseBlockCard
          // eslint-disable-next-line i18next/no-literal-string -- block type identifier
          blockType="custom-ai"
          accuracy={accuracy}
          graded={graded}
          sx={{ my: 2 }}
        >
          <ExerciseProgressMeters
            percentComplete={percentComplete}
            accuracy={accuracy}
            hasAttempts={answeredCount > 0}
            progressDescription={t("customAIComponent.progressDescription")}
            accuracyDescription={t("customAIComponent.accuracyDescription")}
          />

          <ol style={{ margin: 0, paddingLeft: "1.25rem" }}>
            {questionIDs?.map((questionID) => {
              const question = questionBankMap[questionID] || {};
              const isCompleted = feedback[questionID] !== undefined;
              const isGrading = grading[questionID] === true;
              const displayPrompt =
                question.prompt ||
                question.question ||
                t("customAIComponent.questionFallback", { id: questionID });

              // eslint-disable-next-line i18next/no-literal-string -- CSS value
              let borderStyle = "1px solid #ccc";
              if (feedback[questionID]?.correct === true) {
                // eslint-disable-next-line i18next/no-literal-string -- CSS value
                borderStyle = "1px solid green";
              } else if (feedback[questionID]?.correct === false) {
                // eslint-disable-next-line i18next/no-literal-string -- CSS value
                borderStyle = "1px solid red";
              }

              return (
                <li key={questionID} style={{ marginBottom: "1.5rem" }}>
                  {/* Question prompt */}
                  <Typography
                    variant="body1"
                    sx={{ mb: 1, wordBreak: "normal", textWrap: "wrap" }}
                  >
                    <strong>{t("customAnswerComponent.question")}</strong>
                    &nbsp;{displayPrompt}
                  </Typography>

                  {/* Feedback area */}
                  {feedback[questionID] && (
                    <Box
                      sx={{
                        mb: 1.5,
                        p: 1.5,
                        border: 1,
                        borderColor: feedback[questionID].correct
                          ? "success.main"
                          : "error.main",
                        borderRadius: 1,
                        bgcolor: "action.hover",
                      }}
                    >
                      <Box
                        sx={{
                          display: "flex",
                          justifyContent: "space-between",
                          mb: 0.5,
                        }}
                      >
                        <Typography variant="body2" color="text.secondary">
                          {t("customAIComponent.score", {
                            score: feedback[questionID].score,
                          })}
                        </Typography>
                        <Typography
                          variant="body2"
                          color={
                            feedback[questionID].correct
                              ? "success.main"
                              : "error.main"
                          }
                        >
                          {feedback[questionID].correct
                            ? t("customAIComponent.correct")
                            : t("customAIComponent.needsImprovement")}
                        </Typography>
                      </Box>
                      <Typography variant="body2" color="text.primary">
                        {feedback[questionID].feedback}
                      </Typography>
                    </Box>
                  )}

                  {/* Grading spinner */}
                  {isGrading && (
                    <Box
                      sx={{
                        display: "flex",
                        alignItems: "center",
                        mb: 1,
                        gap: 1,
                      }}
                    >
                      <CircularProgress size={20} />
                      <Typography variant="body2" color="text.secondary">
                        {t("customAIComponent.grading")}
                      </Typography>
                    </Box>
                  )}

                  {/* Text input */}
                  {currentInputMethod === "text" && (
                    <Box sx={{ mb: 1 }}>
                      <PlainTextAnswerInput
                        value={answers[questionID] || ""}
                        onChange={(text: string) => {
                          setAnswers((prev) => ({
                            ...prev,
                            [questionID]: text,
                          }));
                        }}
                        onAutoSubmit={(text: string) =>
                          handleTextSubmit(questionID, text)
                        }
                        historyState={sharedHistoryState.current}
                        placeholder={t(
                          "customAnswerComponent.answerPlaceholder",
                        )}
                        ariaLabel={t("customAIComponent.yourAnswer")}
                        borderStyle={borderStyle}
                        textColor={
                          feedback[questionID]?.correct === true
                            ? "green"
                            : feedback[questionID]?.correct === false
                              ? "red"
                              : "inherit"
                        }
                        // eslint-disable-next-line i18next/no-literal-string -- test id
                        testId="custom-ai-input"
                        wordId={questionID}
                        questionId={questionID}
                        disabled={isCompleted}
                      />
                    </Box>
                  )}

                  {/* Audio input */}
                  {currentInputMethod === "audio" && (
                    <Box sx={{ mb: 1 }}>
                      <AudioAutoSubmitWrapper>
                        {({
                          wrapOnRecordingComplete,
                        }: {
                          wrapOnRecordingComplete: Function;
                        }) => (
                          <AudioWaveformPlayer
                            audioUrl=""
                            file={{}}
                            width={AUDIO_WAVEFORM_PLAYER_DEFAULTS.width}
                            height={AUDIO_WAVEFORM_PLAYER_DEFAULTS.height}
                            showDuration={true}
                            enableRecording={true}
                            gradeId={grade?.id || ""}
                            ensureGradeId={ensureGradeId}
                            nodeKey={`custom-ai-${questionID}`}
                            metadata={{}}
                            title={displayPrompt}
                            onRecordingComplete={wrapOnRecordingComplete(
                              async (audioFile: any) => {
                                const attemptId = createResponseAttemptId();
                                const currentGradeData = grade?.data || {};
                                const audioNodeKey = `custom-ai-${questionID}`;
                                // Only this key: saveGrade merges it into the
                                // latest grade, so other blocks are not rolled back.
                                const saveAudioGrade = (extra: Record<string, unknown> = {}) =>
                                  saveGrade({
                                    [audioNodeKey]: {
                                      ...currentGradeData[audioNodeKey],
                                      audioFilePath: audioFile?.path || null,
                                      audioFileId: audioFile?.id || null,
                                      // eslint-disable-next-line i18next/no-literal-string -- stored enum value
                                      inputMethod: "audio",
                                      ...extra,
                                    },
                                  });
                                saveAudioGrade();
                                if (!audioFile?.path) return;
                                // Keep the original recording with the answer
                                // before it is transcribed.
                                recordResponse(
                                  questionID,
                                  buildResponse({
                                    inputMethod: INPUT_METHOD.audio,
                                    prompt: displayPrompt,
                                    audioPath: audioFile.path,
                                    attemptId,
                                  }),
                                );

                                let transcript: string | undefined;
                                try {
                                  // Graded on the server, which transcribes
                                  // the recording and applies the block's
                                  // criteria from the unit.
                                  const audioUrl =
                                    typeof navigator !== "undefined" &&
                                    navigator.onLine === false
                                      ? undefined
                                      : await getCachedUrl(audioFile.path).catch(
                                          () => undefined,
                                        );
                                  const graded = await gradeAnswer({
                                    unitId,
                                    blockRef,
                                    questionKey: questionID,
                                    answer: {
                                      inputMethod: "audio",
                                      audioPath: audioFile.path,
                                      audioUrl,
                                    },
                                  });
                                  if (graded.error) throw new Error(graded.error);
                                  const r = graded.result || {};
                                  transcript = r.transcript;
                                  // Keep the transcript with the grade so the
                                  // instructor can see what was actually heard.
                                  if (transcript) saveAudioGrade({ transcript });
                                  const result: GradingResponse = {
                                    correct: (r.correct ?? r.answer) === true,
                                    score: typeof r.score === "number" ? r.score : 0,
                                    feedback: r.feedback ?? r.reason ?? "",
                                  };
                                  recordResponse(
                                    questionID,
                                    buildResponse({
                                      inputMethod: INPUT_METHOD.audio,
                                      prompt: displayPrompt,
                                      audioPath: audioFile.path,
                                      transcript,
                                      result: graded.pending ? undefined : result,
                                      attemptId,
                                    }),
                                    {
                                      sameAttempt: true,
                                      attemptId,
                                      token: graded.token,
                                      pending: graded.pending,
                                    },
                                  );
                                  if (graded.pending) return;
                                  setFeedback((prev) => ({
                                    ...prev,
                                    [questionID]: result,
                                  }));
                                  workbookApi?.setFeedback?.(nodeKey, {
                                    text: result.feedback,
                                    timestamp: Date.now(),
                                  });
                                } catch (err) {
                                  console.error(
                                    "[CustomAIComponent] Audio grading error:",
                                    err,
                                  );
                                  recordResponse(
                                    questionID,
                                    buildResponse({
                                      inputMethod: INPUT_METHOD.audio,
                                      prompt: displayPrompt,
                                      transcript,
                                      result: {
                                        error:
                                          (err as Error)?.message ||
                                          String(err),
                                      },
                                      attemptId,
                                    }),
                                    { sameAttempt: true, attemptId },
                                  );
                                }
                              },
                            )}
                          />
                        )}
                      </AudioAutoSubmitWrapper>
                    </Box>
                  )}

                  {/* Drawing input */}
                  {currentInputMethod === "drawing" && (
                    <Box sx={{ mb: 1 }}>
                      <Suspense
                        fallback={<div>{t("customAIComponent.loading")}</div>}
                      >
                        <SketchPad
                          excalidrawData={inProgress?.excalidrawData ?? {}}
                          questionID={questionID}
                          gradeDrawing={(imageBase64: string) =>
                            gradeAnswer({
                              unitId,
                              blockRef,
                              questionKey: questionID,
                              answer: { inputMethod: "drawing", imageBase64 },
                            })
                          }
                          onDrawingSaved={({
                            strokes,
                            result,
                            token,
                            pending,
                          }: {
                            strokes: unknown;
                            result: any;
                            token?: string;
                            pending?: SubmitAnswerRequest;
                          }) =>
                            recordResponse(
                              questionID,
                              buildResponse({
                                inputMethod: INPUT_METHOD.drawing,
                                prompt: displayPrompt,
                                strokes,
                                result: result?.pending ? undefined : result,
                              }),
                              { token, pending },
                            )
                          }
                          setFeedback={(data: any) => {
                            if (data?.imageBase64) {
                              handleDrawingSubmit(questionID, data.imageBase64);
                            } else if (!data?.pending) {
                              setFeedback((prev) => ({
                                ...prev,
                                [questionID]: {
                                  correct: (data?.correct ?? data?.answer) === true,
                                  score: data?.score ?? data?.accuracy ?? 0,
                                  feedback: data?.feedback ?? data?.reason ?? "",
                                },
                              }));
                            }
                            workbookApi?.setFeedback?.(nodeKey, {
                              text: data?.reason || "",
                              timestamp: Date.now(),
                            });
                          }}
                          feedback={feedback}
                        />
                      </Suspense>
                    </Box>
                  )}

                  {/* Image input */}
                  {currentInputMethod === "image" && (
                    <Box sx={{ mb: 1 }}>
                      <Typography variant="body2" color="text.secondary">
                        {t("customAIComponent.imageUploadHint")}
                      </Typography>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={isCompleted}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;

                          // Keep the original photo in the student's private
                          // folder before it goes to the grader.
                          const imagePathPromise = gradeId
                            ? uploadStudentSubmission({
                                file,
                                gradeId,
                                nodeKey: `custom-ai-${questionID}`,
                                fileType:
                                  file.name.split(".").pop()?.toLowerCase() ||
                                  file.type.split("/").pop() ||
                                  INPUT_METHOD.image,
                                metadata: { type: INPUT_METHOD.image },
                              })
                                .then((r: { path?: string }) => r?.path ?? null)
                                .catch((err: unknown) => {
                                  console.error(
                                    "[CustomAIComponent] Image upload failed:",
                                    err,
                                  );
                                  return null;
                                })
                            : Promise.resolve(null);

                          const reader = new FileReader();
                          reader.onload = async () => {
                            const base64 = (reader.result as string).split(
                              ",",
                            )[1];
                            if (base64) {
                              setAnswers((prev) => ({
                                ...prev,
                                [questionID]: `[Image: ${file.name}]`,
                              }));
                              await handleDrawingSubmit(
                                questionID,
                                base64,
                                await imagePathPromise,
                              );
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </Box>
                  )}
                </li>
              );
            })}
          </ol>

          {allowedInput?.length > 1 && (
            <Box
              sx={{
                display: "flex",
                justifyContent: "flex-end",
                mt: 1.5,
                pt: 1.5,
                borderTop: "1px solid",
                borderColor: "divider",
              }}
            >
              <ToggleButtonGroup
                exclusive
                value={currentInputMethod}
                onChange={handleInputChange}
                aria-label={t("customAIComponent.inputMethod")}
                size="small"
                sx={{
                  maxWidth: 360,
                  "& .MuiToggleButton-root": {
                    minHeight: 36,
                    px: 1.5,
                    textTransform: "none",
                    borderColor: "divider",
                    "&.Mui-selected": {
                      fontWeight: 700,
                      color: "secondary.main",
                      bgcolor: "action.selected",
                    },
                  },
                }}
              >
                {allowedInput.map((mode) => (
                  <ToggleButton key={mode} value={mode} aria-label={mode}>
                    {MODE_LABELS[mode] || mode}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Box>
          )}
        </ExerciseBlockCard>
      </div>
    </WorkbookBlockEnhancements>
  );
}
