// check if the answer is correct by calling the chatgpt api with the prompt and answer and ask to confirm if the answer is correct.
// provide the answer to the question to the user
// record answer for this question in a ref.
// update the progress bar with the number of correct answers.
// silently record incorrect answers for review, but allow the user to continue and try to answer the question again.

import React, { Suspense } from "react";
import { useTranslations } from "next-intl";
import { gradeAnswer } from "../../../utils/serverGrading";
import { asksForDefinition } from "../../../utils/gradedBlocks";
import { ANSWER_GRADED_EVENT } from "../../../offline/gradeSync";

import { useEffect, useState, useRef } from "react";

import {
  Box,
  Typography,
  ToggleButtonGroup,
  ToggleButton,
} from "@mui/material";

import { createEmptyHistoryState } from "@lexical/react/LexicalHistoryPlugin";
import PlainTextAnswerInput from "./PlainTextAnswerInput";
import AudioAutoSubmitWrapper from "./AudioAutoSubmitWrapper";

import UnitContext from "../../../context/unitContext";

import dynamic from "next/dynamic";

import { WorkbookBlockEnhancements } from "./WorkbookBlockEnhancements";
import { ExerciseBlockCard } from "./ExerciseBlockCard";
import { ExerciseProgressMeters } from "./ExerciseProgressMeters";
import { PromptAudio } from "./StaticQuestionReview";
import { useVerifyContext } from "../../../hooks/useVerifyContext";

const SketchPad = dynamic(async () => (await import("./SketchPad")).default, {
  ssr: false,
});

import AudioWaveformPlayer from "./AudioWaveformPlayer";
import { LEARNER_EXERCISE_WAVEFORM_PRESET } from "../../../utils/waveformDefaults";
import getCachedUrl from "../../../utils/getCachedUrl";
import {
  buildResponse,
  createResponseAttemptId,
  INPUT_METHOD,
  listBlockResponses,
} from "../../../utils/studentResponses";
import { useResponseRecorder } from "../../../hooks/useResponseRecorder";

const ANSWER_BLOCK_TYPE = "answer";
const ANSWER_INPUT_TEST_ID = "answer-input";
const COMMON_ERROR_KEY = "status.error";

/**
 * What to show for a grading result. Offline, typed answers are only
 * estimated on the device (keyword heuristic or a small model), and that
 * guess often disagrees with the real grader, so it isn't shown as a verdict:
 * the answer shows as saved, waiting for the server's grade at sync.
 */
function shownResult(result) {
  return result?.provisional && result?.estimate && !result?.serverError
    ? { pending: true, provisional: true }
    : result;
}

/** Results still waiting for the server's grade don't count as answered yet. */
const isSettled = (result) => !!result && result.pending !== true;

/**
 * Grade a recorded answer. The original recording is stored with the answer
 * first, then transcribed and graded; the transcript and verdict are added to
 * the same attempt.
 */
async function gradeSpokenAnswer({
  audioFile,
  uploadResult,
  prompt,
  questionKey,
  nodeKey,
  recordResponse,
  setFeedback,
  workbook,
  grading,
}) {
  const audioPath = audioFile?.path || uploadResult?.path;
  if (!audioPath) return;
  const attemptId = createResponseAttemptId();
  recordResponse(
    questionKey,
    buildResponse({
      inputMethod: INPUT_METHOD.audio,
      prompt,
      audioPath,
      attemptId,
    }),
  );
  try {
    // The server downloads the recording over HTTPS, so it needs a signed
    // URL as well as the storage path; it compares what was said with the
    // word in the unit itself. Offline, the recording waits to be graded.
    const audioUrl =
      typeof navigator !== "undefined" && navigator.onLine === false
        ? undefined
        : await getCachedUrl(audioPath);
    const graded = await gradeAnswer({
      unitId: grading?.unitId,
      blockRef: grading?.blockRef,
      questionKey: String(questionKey),
      answer: { inputMethod: INPUT_METHOD.audio, audioPath, audioUrl },
    });
    const feedbackData = graded.result;
    if (!feedbackData) return;
    recordResponse(
      questionKey,
      buildResponse({
        inputMethod: INPUT_METHOD.audio,
        prompt,
        audioPath,
        transcript: feedbackData.transcript,
        result: feedbackData.pending ? undefined : feedbackData,
        attemptId,
      }),
      { sameAttempt: true, attemptId, token: graded.token, pending: graded.pending },
    );
    setFeedback((prev) => ({ ...prev, [questionKey]: feedbackData }));
    // Broadcast to collaborators via Yjs
    workbook?.setFeedback?.(nodeKey, {
      text: feedbackData?.reason || "",
      timestamp: Date.now(),
    });
  } catch (err) {
    console.error("[AnswerComponent] Audio verification error:", err);
    recordResponse(
      questionKey,
      buildResponse({
        inputMethod: INPUT_METHOD.audio,
        prompt,
        result: { error: err?.message || String(err) },
        attemptId,
      }),
      { sameAttempt: true, attemptId },
    );
  }
}

// Component to handle signed URL for word audio
function SignedAudioPlayer({ audioKey, identityId, width, height, title }) {
  const t = useTranslations("workbook");
  const [signedUrl, setSignedUrl] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const signUrl = async () => {
      if (audioKey) {
        try {
          const url = await getCachedUrl(audioKey);
          setSignedUrl(url);
        } catch (error) {
          console.error("Error signing audio URL:", error);
        }
      }
      setLoading(false);
    };
    signUrl();
  }, [audioKey, identityId]);

  if (loading) {
    return (
      <Typography variant="body2" sx={{ opacity: 0.6 }}>
        {t("answerComponent.loadingAudio")}
      </Typography>
    );
  }

  if (!signedUrl) {
    return (
      <Typography variant="body2" sx={{ opacity: 0.6, fontStyle: "italic" }}>
        {t("answerComponent.audioNotAvailable")}
      </Typography>
    );
  }

  return (
    <AudioWaveformPlayer
      audioUrl={signedUrl}
      width={width}
      height={height}
      title={title}
    />
  );
}

export function AnswerView({
  className,
  nodeKey,
  wordIDs,
  requestDefinition,
  customPrompt,
  allowedInput,
  promptMethod,
  dictionary,
  grade,
  saveGrade,
  workbook,
  responseBlockId,
  createGrade,
  unitId,
}) {
  const t = useTranslations("workbook");

  /**
   * Answer Schema
   *
   * ```json
   * {
   *    id: '1',
   *    answer: 'Paris',
   *    grade: 1,
   *    completed: true,
   *    reason: 'Paris is the capital of France.'
   *    model: 'gpt-3',
   * }
   * ```
   *
   * Flow:
   *   check if the answer is correct by calling the chatgpt api with the prompt and answer and ask to confirm if the answer is correct.
   *   provide the answer to the question to the user
   *   record answer for this question in a ref.
   *   update the progress bar with the number of correct answers.
   *   silently record incorrect answers for review, but allow the user to continue and try to answer the question again.
   */

  const [answers, setAnswers] = useState({});
  const [feedback, setFeedback] = useState({});
  const blockDataKey = responseBlockId || nodeKey;
  // Saves what the student actually submitted (typed text, recording,
  // drawing strokes) as GradeResponse items, keyed like `feedback`, so
  // teachers can review it later.
  const recordResponse = useResponseRecorder({
    grade,
    blockKey: blockDataKey,
    createGrade,
  });
  const sharedHistoryState = useRef(createEmptyHistoryState());

  const [currentInputMethod, setCurrentInputMethod] = useState(
    allowedInput?.[0] || "text",
  );
  const [allowedInputMethods, setAllowedInputMethods] = useState(
    allowedInput?.length > 0 ? allowedInput : ["text", "audio", "writing"],
  );
  const [currentPromptMethod, setCurrentPromptMethod] = useState(
    promptMethod?.[0] || "text",
  );

  const handleInputChange = (event, newInputMethod) => {
    if (newInputMethod !== null) {
      setCurrentInputMethod(newInputMethod);
    }
  };

  const allowedInputKey = JSON.stringify(allowedInput);
  React.useEffect(() => {
    const methods = allowedInputKey ? JSON.parse(allowedInputKey) : undefined;
    if (methods?.length > 0) {
      setAllowedInputMethods(methods);
      setCurrentInputMethod(methods[0]);
    }
  }, [allowedInputKey]);

  const promptMethodKey = JSON.stringify(promptMethod);
  React.useEffect(() => {
    const methods = promptMethodKey ? JSON.parse(promptMethodKey) : undefined;
    if (methods?.length > 0) {
      setCurrentPromptMethod(methods[0]);
    }
  }, [promptMethodKey]);

  // Show the attempt's saved verdicts when it loads (a reload, or the review
  // page) and when another attempt is selected; clear them for a new attempt.
  const gradeIdRef = useRef(undefined);
  const restoredFeedbackRef = useRef(null);
  React.useEffect(() => {
    if (!grade?.id || grade.id === gradeIdRef.current) return;
    const firstGrade = gradeIdRef.current === undefined;
    gradeIdRef.current = grade.id;
    const block = grade.data?.[blockDataKey];
    if (!block) {
      if (!firstGrade) {
        setAnswers({});
        setFeedback({});
      }
      return;
    }
    // The attempt was just created by an answer that is already on screen
    if (firstGrade && Object.keys(feedback).length > 0) return;
    const saved = { ...(block.feedback || {}) };
    restoredFeedbackRef.current = saved;
    setAnswers({});
    setFeedback(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per attempt
  }, [grade?.id, grade?.data, blockDataKey]);

  // Shows each word and asks for its definition, or shows each definition and
  // asks for the word. Grading reads the saved flag the same way.
  const definitionMode = asksForDefinition(requestDefinition);

  let thisPrompt = customPrompt
    ? customPrompt
    : t("answerComponent.defaultPromptByDefinition");

  thisPrompt = definitionMode
    ? t("answerComponent.defaultPromptByWord")
    : thisPrompt;

  // An answer saved offline is graded when the device syncs; show its verdict
  // if this exercise is still on screen.
  React.useEffect(() => {
    if (typeof window === "undefined" || !blockDataKey) return undefined;
    const onAnswerGraded = (event) => {
      const { blockKey, questionKey, result } = event.detail || {};
      if (blockKey !== blockDataKey || questionKey == null || !result) return;
      setFeedback((prev) => ({ ...prev, [questionKey]: result }));
    };
    window.addEventListener(ANSWER_GRADED_EVENT, onAnswerGraded);
    return () => window.removeEventListener(ANSWER_GRADED_EVENT, onAnswerGraded);
  }, [blockDataKey]);

  // Track completion and save grade
  React.useEffect(() => {
    if (!wordIDs || !feedback || !saveGrade || !blockDataKey) return;
    // Loaded from the grade, so there is nothing new to save
    if (feedback === restoredFeedbackRef.current) return;

    // Check if all words have been answered correctly. Answers still waiting
    // for the server's grade (offline) count once they are graded.
    const answeredWords = Object.keys(feedback).filter((wordId) =>
      isSettled(feedback[wordId]),
    );
    const correctAnswers = answeredWords.filter(
      (wordId) => feedback[wordId]?.answer === true,
    );

    const totalWords = wordIDs.length;
    const answeredCount = answeredWords.length;
    const correctCount = correctAnswers.length;

    // Consider complete if all words have been attempted
    const isComplete = answeredCount >= totalWords;
    const accuracy =
      totalWords > 0 ? Math.floor((correctCount / totalWords) * 100) : 0;

    // Save grade data on every answer (partial and complete)
    if (answeredCount > 0) {
      // Only this block: saveGrade merges it into the latest grade, so a
      // render-behind copy of other blocks cannot roll them back.
      const updatedGradeData = {
        [blockDataKey]: {
          complete: isComplete,
          accuracy,
          totalWords,
          correctCount,
          answeredCount,
          feedback: Object.fromEntries(
            answeredWords.map((wordId) => [wordId, feedback[wordId]]),
          ),
        },
      };

      saveGrade(updatedGradeData);
    }
  }, [feedback, wordIDs, saveGrade, blockDataKey]);

  const totalWords = wordIDs?.length || 0;
  const answeredCount = Object.values(feedback).filter(isSettled).length;
  const correctCount = Object.values(feedback).filter(
    (result) => result?.answer === true,
  ).length;
  const percentComplete =
    totalWords > 0 ? (answeredCount / totalWords) * 100 : 0;
  const accuracy = answeredCount > 0 ? (correctCount / answeredCount) * 100 : 0;
  const graded = totalWords > 0 && answeredCount >= totalWords;

  return (
    <div className={className}>
      <ExerciseBlockCard
        blockType={ANSWER_BLOCK_TYPE}
        accuracy={accuracy}
        graded={graded}
        sx={{ my: 2 }}
      >
        <ExerciseProgressMeters
          percentComplete={percentComplete}
          accuracy={accuracy}
          hasAttempts={answeredCount > 0}
          progressDescription={t("answerComponent.progressDescription")}
          accuracyDescription={t("answerComponent.accuracyDescription")}
        />

        <Typography
          variant="subtitle1"
          component="p"
          sx={{ mt: 1, mb: 1.5, fontWeight: 700, color: "text.primary" }}
        >
          {thisPrompt}
        </Typography>

        {!definitionMode &&
          ByDefinitionWordList(
            wordIDs,
            dictionary,
            feedback,
            setAnswers,
            answers,
            setFeedback,
            currentInputMethod,
            currentPromptMethod,
            grade,
            nodeKey,
            t,
            sharedHistoryState.current,
            recordResponse,
            workbook,
            { unitId: unitId, blockRef: responseBlockId },
          )}
        {definitionMode &&
          ByWordList(
            wordIDs,
            feedback,
            dictionary,
            answers,
            setAnswers,
            setFeedback,
            currentInputMethod,
            currentPromptMethod,
            grade,
            nodeKey,
            t,
            saveGrade,
            sharedHistoryState.current,
            recordResponse,
            workbook,
            { unitId: unitId, blockRef: responseBlockId },
          )}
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
            aria-label={t("answerComponent.inputMethodSelector")}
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
            <ToggleButton
              disabled={!allowedInputMethods.includes("text")}
              value="text"
              aria-label={t("answerComponent.inputMethods.text")}
            >
              {t("answerComponent.inputMethodLabels.text")}
            </ToggleButton>
            <ToggleButton
              disabled={!allowedInputMethods.includes("audio")}
              value="audio"
              aria-label={t("answerComponent.inputMethods.audio")}
            >
              {t("answerComponent.inputMethodLabels.audio")}
            </ToggleButton>
            <ToggleButton
              disabled={!allowedInputMethods.includes("writing")}
              value="writing"
              aria-label={t("answerComponent.inputMethods.writing")}
            >
              {t("answerComponent.inputMethodLabels.writing")}
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      </ExerciseBlockCard>
    </div>
  );
}

function StaticAnswerReview({
  className,
  nodeKey,
  wordIDs = [],
  requestDefinition,
  customPrompt,
  promptMethod,
  responseBlockId,
}) {
  const t = useTranslations("workbook");
  const tCommon = useTranslations("common");
  const { dictionary, grade } = React.useContext(UnitContext);
  const parsed = React.useMemo(() => {
    try {
      const data = typeof grade?.data === "string" ? JSON.parse(grade.data) : grade?.data;
      if (data != null && (typeof data !== "object" || Array.isArray(data))) {
        throw new Error("Grade data must be an object");
      }
      return { data, error: false };
    } catch (error) {
      console.error("[StaticAnswerReview] Invalid saved grade data:", error);
      return { data: null, error: true };
    }
  }, [grade?.data]);
  const definitionMode = asksForDefinition(requestDefinition);
  const block = parsed.data?.[responseBlockId || nodeKey];
  const responses = listBlockResponses(block);
  const heading = definitionMode
    ? t("answerComponent.defaultPromptByWord")
    : customPrompt || t("answerComponent.defaultPromptByDefinition");

  if (parsed.error) {
    return <Typography role="alert" color="error">{tCommon(COMMON_ERROR_KEY)}</Typography>;
  }
  if (!dictionary) {
    return <Typography role="alert" color="error">{t("answerComponent.noDictionaryAvailable")}</Typography>;
  }

  return (
    <div className={className}>
      <ExerciseBlockCard blockType={ANSWER_BLOCK_TYPE} sx={{ my: 2 }}>
        <Typography variant="subtitle1" component="p">{heading}</Typography>
        <ol>
          {wordIDs.map((wordId, index) => {
            const word = dictionary?.[wordId];
            const prompt = definitionMode ? word?.phrase : word?.definition;
            const audio = definitionMode ? word?.audio?.[0] : word?.definitionAudio?.[0];
            const response = responses.find((entry) => entry.key === String(index))?.record;
            return (
              <li key={`${wordId}-${index}`}>
                {promptMethod?.[0] === "audio" ? (
                  typeof audio === "string" && audio
                    ? <PromptAudio key={audio} path={audio} />
                    : <Typography role="alert" color="error">{t("answerComponent.audioNotAvailableParens")}</Typography>
                ) : (
                  <Typography>{prompt || t("customAIComponent.questionFallback", { id: wordId })}</Typography>
                )}
                {(response?.text || response?.transcript) && (
                  <Typography>{t("customAIComponent.yourAnswer")}: {response.text || response.transcript}</Typography>
                )}
                {response?.reason && <Typography>{response.reason}</Typography>}
              </li>
            );
          })}
        </ol>
      </ExerciseBlockCard>
    </div>
  );
}

export default function AnswerComponent(props) {
  const { readOnly } = React.useContext(UnitContext);
  return readOnly ? <StaticAnswerReview {...props} /> : <InteractiveAnswer {...props} />;
}

function InteractiveAnswer({
  className,
  format,
  nodeKey,
  wordIDs,
  requestDefinition,
  customPrompt,
  allowedInput,
  promptMethod,
  responseBlockId,
}) {
  const { dictionary, grade, saveGrade, workbook, createGrade, unit } =
    React.useContext(UnitContext);
  // Keep verify-context hook for parity (memory/personalization side effects).
  useVerifyContext();
  const blockDataKey = responseBlockId || nodeKey;
  const nailedIt = grade?.data?.[blockDataKey]?.nailedIt === true;
  return (
    <WorkbookBlockEnhancements blockId={nodeKey} nailedIt={nailedIt}>
        <AnswerView
          workbook={workbook}
          className={className}
          nodeKey={nodeKey}
          responseBlockId={responseBlockId}
          wordIDs={wordIDs}
          requestDefinition={requestDefinition}
          customPrompt={customPrompt}
          allowedInput={allowedInput}
          promptMethod={promptMethod}
          dictionary={dictionary}
          grade={grade}
          saveGrade={saveGrade}
          createGrade={createGrade}
          unitId={unit?.id}
        />
    </WorkbookBlockEnhancements>
  );
}

function ByWordList(
  wordIDs,
  feedback,
  dictionary,
  answers,
  setAnswers,
  setFeedback,
  currentInputMethod,
  currentPromptMethod,
  grade,
  nodeKey,
  t,
  saveGrade,
  historyState,
  recordResponse,
  workbook,
  grading,
) {
  // Add defensive check for dictionary
  if (!dictionary) {
    return (
      <Typography variant="body2" color="error">
        {t("answerComponent.noDictionaryAvailable")}
      </Typography>
    );
  }

  return (
    <Box
      component="ol"
      sx={{
        m: 0,
        pl: 3,
        display: "flex",
        flexDirection: "column",
        gap: 1.5,
        "& > li": {
          pl: 1,
          pr: 1,
          py: 1,
        },
      }}
    >
      {currentInputMethod === "text" &&
        wordIDs.map((wordId, key) => {
          const isCorrect = feedback[key]?.answer;

          // Skip if word not in dictionary
          if (!dictionary[wordId]) {
            console.warn(`Word ${wordId} not found in dictionary`);
            return null;
          }

          return (
            <li key={`${wordId}-${key}`}>
              <Typography
                variant="subtitle1"
                component="h3"
                sx={{ fontWeight: 700, mb: 1 }}
              >
                {dictionary[wordId]?.phrase}
              </Typography>
              {/* Prompt display */}
              {currentPromptMethod === "text" && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ flexGrow: 1 }}
                >
                  {dictionary[wordId]?.phrase}
                </Typography>
              )}
              {currentPromptMethod === "audio" &&
                (dictionary[wordId]?.audio ? (
                  <SignedAudioPlayer
                    audioKey={dictionary[wordId].audio[0]}
                    identityId={dictionary[wordId].identityId}
                    width={400}
                    height={60}
                    title={dictionary[wordId].phrase}
                  />
                ) : (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{
                      flexGrow: 1,
                      fontStyle: "italic",
                      color: "text.disabled",
                    }}
                  >
                    {dictionary[wordId]?.phrase}{" "}
                    {t("answerComponent.audioNotAvailableParens")}
                  </Typography>
                ))}

              {/* Feedback display */}
              {feedback[key]?.pending && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                  data-testid="answer-pending"
                >
                  {t("answerComponent.gradedWhenOnline")}
                </Typography>
              )}
              {isCorrect !== undefined && (
                <Box
                  sx={{
                    border: 1,
                    borderColor: isCorrect ? "success.main" : "error.main",
                    borderRadius: 1,
                    p: 1,
                    my: 1,
                    bgcolor: isCorrect ? "success.light" : "error.light",
                    opacity: 0.9,
                  }}
                >
                  <Typography variant="body2">
                    {feedback[key]?.reason || ""}
                  </Typography>
                </Box>
              )}

              {/* Text input */}
              <PlainTextAnswerInput
                value={answers[key] || ""}
                onChange={(text) => {
                  setAnswers({
                    ...answers,
                    [key]: text,
                  });
                }}
                onAutoSubmit={async (text) => {
                  const graded = await gradeAnswer(
                    {
                      unitId: grading?.unitId,
                      blockRef: grading?.blockRef,
                      questionKey: String(key),
                      answer: { inputMethod: INPUT_METHOD.text, text },
                    },
                    // The browser's result shows at once; the server's
                    // verdict replaces it when it arrives.
                    (result) => setFeedback((prev) => ({ ...prev, [key]: shownResult(result) })),
                  );
                  const data = graded.result;

                  recordResponse(
                    key,
                    buildResponse({
                      inputMethod: INPUT_METHOD.text,
                      prompt: dictionary[wordId]?.phrase,
                      text,
                      result: data.pending ? undefined : data,
                    }),
                    { token: graded.token, pending: graded.pending },
                  );
                  setFeedback((prev) => ({
                    ...prev,
                    [key]: shownResult(data),
                  }));
                }}
                historyState={historyState}
                placeholder={t("answerComponent.placeholder")}
                ariaLabel={t("customAnswerComponent.yourAnswer", {
                  ns: "editor",
                })}
                testId={ANSWER_INPUT_TEST_ID}
                wordId={wordId}
                disabled={isCorrect !== undefined || feedback[key]?.pending === true}
              />
            </li>
          );
        })}

      {currentInputMethod === "audio" &&
        wordIDs.map((wordId, key) => {
          const isCorrect = feedback[key]?.answer;

          // Skip if word not in dictionary
          if (!dictionary[wordId]) {
            console.warn(`Word ${wordId} not found in dictionary`);
            return null;
          }

          return (
            <li key={`${wordId}-${key}`}>
              {/* Prompt display */}
              {currentPromptMethod === "text" && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ flexGrow: 1 }}
                >
                  {dictionary[wordId]?.phrase}
                </Typography>
              )}
              {currentPromptMethod === "audio" &&
                (dictionary[wordId]?.audio ? (
                  <SignedAudioPlayer
                    audioKey={dictionary[wordId].audio[0]}
                    identityId={dictionary[wordId].identityId}
                    width={400}
                    height={60}
                    title={dictionary[wordId].phrase}
                  />
                ) : (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{
                      flexGrow: 1,
                      fontStyle: "italic",
                      color: "text.disabled",
                    }}
                  >
                    {t("answerComponent.audioNotAvailable", {
                      text: dictionary[wordId]?.phrase,
                    })}
                  </Typography>
                ))}

              {/* Feedback display */}
              {feedback[key]?.pending && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                  data-testid="answer-pending"
                >
                  {t("answerComponent.gradedWhenOnline")}
                </Typography>
              )}
              {isCorrect !== undefined && (
                <Box
                  sx={{
                    border: 1,
                    borderColor: isCorrect ? "success.main" : "error.main",
                    borderRadius: 1,
                    p: 1,
                    my: 1,
                    bgcolor: isCorrect ? "success.light" : "error.light",
                    opacity: 0.9,
                  }}
                >
                  <Typography variant="body2">
                    {feedback[key]?.reason || ""}
                  </Typography>
                </Box>
              )}

              <Box sx={{ width: "100%", maxWidth: 560 }}>
                <Typography
                  variant="subtitle2"
                  color="text.secondary"
                  sx={{ mb: 1 }}
                >
                  {t("answerComponent.recordYourAnswer")}
                </Typography>
                <AudioAutoSubmitWrapper>
                  {({ wrapOnRecordingComplete }) => (
                    <AudioWaveformPlayer
                      width={LEARNER_EXERCISE_WAVEFORM_PRESET.width}
                      height={LEARNER_EXERCISE_WAVEFORM_PRESET.height}
                      compact
                      enableRecording={true}
                      gradeId={grade?.id}
                      nodeKey={`${nodeKey}-${wordId}`}
                      title={dictionary[wordId]?.phrase}
                      onRecordingComplete={wrapOnRecordingComplete(
                        (audioFile, uploadResult) =>
                          gradeSpokenAnswer({
                            audioFile,
                            uploadResult,
                            grading,
                            prompt: dictionary[wordId]?.phrase,
                            questionKey: key,
                            nodeKey,
                            recordResponse,
                            setFeedback,
                            workbook,
                          }),
                      )}
                    />
                  )}
                </AudioAutoSubmitWrapper>
              </Box>
            </li>
          );
        })}

      {/* sketchPad for drawing */}
      {currentInputMethod === "writing" &&
        wordIDs.map((wordId, key) => {
          const isCorrect = feedback[key]?.answer;

          // Skip if word not in dictionary
          if (!dictionary[wordId]) {
            console.warn(`Word ${wordId} not found in dictionary`);
            return null;
          }

          return (
            <li key={`${wordId}-${key}`}>
              {/* Prompt display */}
              {currentPromptMethod === "text" && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ flexGrow: 1 }}
                >
                  {dictionary[wordId]?.phrase}
                </Typography>
              )}

              {currentPromptMethod === "audio" &&
                (dictionary[wordId]?.audio ? (
                  <SignedAudioPlayer
                    audioKey={dictionary[wordId].audio[0]}
                    identityId={dictionary[wordId].identityId}
                    width={400}
                    height={60}
                    title={dictionary[wordId].phrase}
                  />
                ) : (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{
                      flexGrow: 1,
                      fontStyle: "italic",
                      color: "text.disabled",
                    }}
                  >
                    {t("answerComponent.audioNotAvailable", {
                      text: dictionary[wordId]?.phrase,
                    })}
                  </Typography>
                ))}

              {/* Feedback display */}
              {feedback[key]?.pending && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                  data-testid="answer-pending"
                >
                  {t("answerComponent.gradedWhenOnline")}
                </Typography>
              )}
              {isCorrect !== undefined && (
                <Box
                  sx={{
                    border: 1,
                    borderColor: isCorrect ? "success.main" : "error.main",
                    borderRadius: 1,
                    p: 1,
                    my: 1,
                    bgcolor: isCorrect ? "success.light" : "error.light",
                    opacity: 0.9,
                  }}
                >
                  <Typography variant="body2">
                    {feedback[key]?.reason || ""}
                  </Typography>
                </Box>
              )}

              <Suspense
                fallback={<Typography variant="body2">Loading...</Typography>}
              >
                <SketchPad
                  excalidrawData={{}}
                  setFeedback={(data) => {
                    setFeedback((prev) => ({
                      ...prev,
                      [key]: data,
                    }));
                    // Broadcast to collaborators via Yjs
                    workbook?.setFeedback?.(nodeKey, {
                      text: data?.reason || "",
                      timestamp: Date.now(),
                    });
                  }}
                  gradeDrawing={(imageBase64) =>
                    gradeAnswer({
                      unitId: grading?.unitId,
                      blockRef: grading?.blockRef,
                      questionKey: String(key),
                      answer: { inputMethod: INPUT_METHOD.drawing, imageBase64 },
                    })
                  }
                  onDrawingSaved={({ result, token, pending, ...drawing }) =>
                    recordResponse(
                      key,
                      buildResponse({
                        inputMethod: INPUT_METHOD.drawing,
                        prompt: dictionary[wordId]?.phrase,
                        ...drawing,
                        result: result?.pending ? undefined : result,
                      }),
                      { token, pending },
                    )
                  }
                  feedback={feedback}
                  questionID={`${nodeKey}-${wordId}`}
                />
              </Suspense>
            </li>
          );
        })}
    </Box>
  );
}

function ByDefinitionWordList(
  wordIDs,
  dictionary,
  feedback,
  setAnswers,
  answers,
  setFeedback,
  currentInputMethod,
  currentPromptMethod,
  grade,
  nodeKey,
  t,
  historyState,
  recordResponse,
  workbook,
  grading,
) {
  // Add defensive check for dictionary
  if (!dictionary) {
    return (
      <Typography variant="body2" color="error">
        {t("answerComponent.noDictionaryAvailable")}
      </Typography>
    );
  }

  return (
    <Box
      component="ol"
      sx={{
        m: 0,
        pl: 3,
        display: "flex",
        flexDirection: "column",
        gap: 1.5,
        "& > li": {
          pl: 1,
          pr: 1,
          py: 1,
        },
      }}
    >
      {currentInputMethod === "text" &&
        wordIDs.map((wordId, key) => {
          const isCorrect = feedback[key]?.answer;

          // Skip if word not in dictionary
          if (!dictionary[wordId]) {
            console.warn(`Word ${wordId} not found in dictionary`);
            return null;
          }

          return (
            <li key={`${wordId}-${key}`}>
              {/* Prompt display — the word (phrase) is the answer here, never shown before grading */}
              {currentPromptMethod === "text" && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ flexGrow: 1 }}
                >
                  {dictionary[wordId]?.definition}
                </Typography>
              )}

              {currentPromptMethod === "audio" &&
                (dictionary[wordId]?.definitionAudio ? (
                  <SignedAudioPlayer
                    audioKey={dictionary[wordId].definitionAudio[0]}
                    identityId={dictionary[wordId].identityId}
                    width={400}
                    height={60}
                    title={dictionary[wordId].definition}
                  />
                ) : (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{
                      flexGrow: 1,
                      fontStyle: "italic",
                      color: "text.disabled",
                    }}
                  >
                    {t("answerComponent.audioNotAvailable", {
                      text: dictionary[wordId]?.definition,
                    })}
                  </Typography>
                ))}

              {/* Feedback display */}
              {feedback[key]?.pending && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                  data-testid="answer-pending"
                >
                  {t("answerComponent.gradedWhenOnline")}
                </Typography>
              )}
              {isCorrect !== undefined && (
                <Box
                  sx={{
                    border: 1,
                    borderColor: isCorrect ? "success.main" : "error.main",
                    borderRadius: 1,
                    p: 1,
                    my: 1,
                    bgcolor: isCorrect ? "success.light" : "error.light",
                    opacity: 0.9,
                  }}
                >
                  <Typography variant="body2">
                    {feedback[key]?.reason || ""}
                  </Typography>
                </Box>
              )}

              {/* Text input */}
              <PlainTextAnswerInput
                value={answers[key] || ""}
                onChange={(text) => {
                  setAnswers({
                    ...answers,
                    [key]: text,
                  });
                }}
                onAutoSubmit={async (text) => {
                  // Word recall: exact vocabulary word only; misspellings get 0 points and a spelling note.
                  const graded = await gradeAnswer(
                    {
                      unitId: grading?.unitId,
                      blockRef: grading?.blockRef,
                      questionKey: String(key),
                      answer: { inputMethod: INPUT_METHOD.text, text },
                    },
                    // The browser's result shows at once; the server's
                    // verdict replaces it when it arrives.
                    (result) => setFeedback((prev) => ({ ...prev, [key]: shownResult(result) })),
                  );
                  const data = graded.result;

                  recordResponse(
                    key,
                    buildResponse({
                      inputMethod: INPUT_METHOD.text,
                      prompt: dictionary[wordId]?.definition,
                      text,
                      result: data.pending ? undefined : data,
                    }),
                    { token: graded.token, pending: graded.pending },
                  );
                  setFeedback((prev) => ({
                    ...prev,
                    [key]: shownResult(data),
                  }));
                }}
                historyState={historyState}
                placeholder={t("answerComponent.placeholder")}
                ariaLabel={t("customAnswerComponent.yourAnswer", {
                  ns: "editor",
                })}
                testId={ANSWER_INPUT_TEST_ID}
                wordId={wordId}
                disabled={isCorrect !== undefined || feedback[key]?.pending === true}
              />
            </li>
          );
        })}

      {currentInputMethod === "audio" &&
        wordIDs.map((wordId, key) => {
          const isCorrect = feedback[key]?.answer;

          // Skip if word not in dictionary
          if (!dictionary[wordId]) {
            console.warn(`Word ${wordId} not found in dictionary`);
            return null;
          }

          return (
            <li key={`${wordId}-${key}`}>
              {/* Display prompt based on currentPromptMethod */}
              {currentPromptMethod === "text" && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ flexGrow: 1 }}
                >
                  {dictionary[wordId]?.definition}
                </Typography>
              )}

              {currentPromptMethod === "audio" &&
                (dictionary[wordId]?.definitionAudio ? (
                  <SignedAudioPlayer
                    audioKey={dictionary[wordId].definitionAudio[0]}
                    identityId={dictionary[wordId].identityId}
                    width={400}
                    height={60}
                    title={dictionary[wordId].definition}
                  />
                ) : (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{
                      flexGrow: 1,
                      fontStyle: "italic",
                      color: "text.disabled",
                    }}
                  >
                    {t("answerComponent.audioNotAvailable", {
                      text: dictionary[wordId]?.definition,
                    })}
                  </Typography>
                ))}

              {/* Feedback display */}
              {feedback[key]?.pending && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                  data-testid="answer-pending"
                >
                  {t("answerComponent.gradedWhenOnline")}
                </Typography>
              )}
              {isCorrect !== undefined && (
                <Box
                  sx={{
                    border: 1,
                    borderColor: isCorrect ? "success.main" : "error.main",
                    borderRadius: 1,
                    p: 1,
                    my: 1,
                    bgcolor: isCorrect ? "success.light" : "error.light",
                    opacity: 0.9,
                  }}
                >
                  <Typography variant="body2">
                    {feedback[key]?.reason || ""}
                  </Typography>
                </Box>
              )}

              <Box sx={{ width: "100%", maxWidth: 560 }}>
                <Typography
                  variant="subtitle2"
                  color="text.secondary"
                  sx={{ mb: 1 }}
                >
                  {t("answerComponent.recordYourAnswer")}
                </Typography>
                <AudioAutoSubmitWrapper>
                  {({ wrapOnRecordingComplete }) => (
                    <AudioWaveformPlayer
                      width={LEARNER_EXERCISE_WAVEFORM_PRESET.width}
                      height={LEARNER_EXERCISE_WAVEFORM_PRESET.height}
                      compact
                      enableRecording={true}
                      gradeId={grade?.id}
                      nodeKey={`${nodeKey}-${wordId}`}
                      title={dictionary[wordId]?.definition}
                      onRecordingComplete={wrapOnRecordingComplete(
                        (audioFile, uploadResult) =>
                          gradeSpokenAnswer({
                            audioFile,
                            uploadResult,
                            grading,
                            prompt: dictionary[wordId]?.definition,
                            questionKey: key,
                            nodeKey,
                            recordResponse,
                            setFeedback,
                          }),
                      )}
                    />
                  )}
                </AudioAutoSubmitWrapper>
              </Box>
            </li>
          );
        })}

      {currentInputMethod === "writing" &&
        wordIDs.map((wordId, key) => {
          const isCorrect = feedback[key]?.answer;

          // Skip if word not in dictionary
          if (!dictionary[wordId]) {
            console.warn(`Word ${wordId} not found in dictionary`);
            return null;
          }

          return (
            <li key={`${wordId}-${key}`}>
              {/* Prompt display */}
              {currentPromptMethod === "text" && (
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ flexGrow: 1 }}
                >
                  {dictionary[wordId]?.definition}
                </Typography>
              )}

              {currentPromptMethod === "audio" &&
                (dictionary[wordId]?.definitionAudio ? (
                  <SignedAudioPlayer
                    audioKey={dictionary[wordId].definitionAudio[0]}
                    identityId={dictionary[wordId].identityId}
                    width={400}
                    height={60}
                    title={dictionary[wordId].definition}
                  />
                ) : (
                  <Typography
                    variant="body2"
                    component="div"
                    sx={{
                      flexGrow: 1,
                      fontStyle: "italic",
                      color: "text.disabled",
                    }}
                  >
                    {t("answerComponent.audioNotAvailable", {
                      text: dictionary[wordId]?.definition,
                    })}
                  </Typography>
                ))}

              {/* Feedback display */}
              {feedback[key]?.pending && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ my: 1 }}
                  data-testid="answer-pending"
                >
                  {t("answerComponent.gradedWhenOnline")}
                </Typography>
              )}
              {isCorrect !== undefined && (
                <Box
                  sx={{
                    border: 1,
                    borderColor: isCorrect ? "success.main" : "error.main",
                    borderRadius: 1,
                    p: 1,
                    my: 1,
                    bgcolor: isCorrect ? "success.light" : "error.light",
                    opacity: 0.9,
                  }}
                >
                  <Typography variant="body2">
                    {feedback[key]?.reason || ""}
                  </Typography>
                </Box>
              )}

              <Suspense
                fallback={<Typography variant="body2">Loading...</Typography>}
              >
                <SketchPad
                  // Word recall: the student writes the word itself, so grade
                  // the drawing against the word, not its definition.
                  excalidrawData={{}}
                  requestDefinition={true}
                  setFeedback={(data) => {
                    setFeedback((prev) => ({
                      ...prev,
                      [key]: data,
                    }));
                  }}
                  gradeDrawing={(imageBase64) =>
                    gradeAnswer({
                      unitId: grading?.unitId,
                      blockRef: grading?.blockRef,
                      questionKey: String(key),
                      answer: { inputMethod: INPUT_METHOD.drawing, imageBase64 },
                    })
                  }
                  onDrawingSaved={({ result, token, pending, ...drawing }) =>
                    recordResponse(
                      key,
                      buildResponse({
                        inputMethod: INPUT_METHOD.drawing,
                        prompt: dictionary[wordId]?.definition,
                        ...drawing,
                        result: result?.pending ? undefined : result,
                      }),
                      { token, pending },
                    )
                  }
                  feedback={feedback}
                  questionID={`${nodeKey}-${wordId}`}
                />
              </Suspense>
            </li>
          );
        })}
    </Box>
  );
}
