/**
 * @module MeaningAssociationExercise
 * @category Components
 * @description MeaningAssociationExercise component
 *
 * MeaningAssociationExercise component for the app.
 *
 * This component is a game where the user has to match the words with their
 * meanings. The user can listen to the words by clicking on the play button.
 *
 *
 */

import * as React from "react";
import { useDrop } from "react-dnd";
import { useTranslations } from "next-intl";
import { alpha } from "@mui/material/styles";

import {
  Box,
  Tabs,
  Tab,
  LinearProgress,
  Typography,
  ListItem,
  ListItemText,
  IconButton,
  Button,
  Alert,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import { Easy } from "./Easy";
import { Hard } from "./Hard";
import { Learn } from "./Learn";
import { DndWrapper } from "./DndWrapper";
import UnitContext from "../../context/unitContext";
import DictionaryContext from "../../context/dictionaryContext";
import {
  blockRefs,
  meaningAssociationQuestionKey,
} from "../../utils/gradedBlocks";
import { gradeAnswer } from "../../utils/serverGrading";
import { useResponseRecorder } from "../../hooks/useResponseRecorder";
import { buildResponse, INPUT_METHOD } from "../../utils/studentResponses";
import getCachedUrl from "../../utils/getCachedUrl";
import { ExerciseBlockCard } from "../Editor3/components/ExerciseBlockCard";
import { ExerciseProgressMeters } from "../Editor3/components/ExerciseProgressMeters";
import { SEMANTIC_THEME } from "../../themes/semanticTheme";

function dropTargetSx(theme, { isActive, canDrop, isMatched = false }) {
  // theme.palette.mode is static under this app's CSS-variables theming, so
  // the dark/light split must come from theme.applyStyles (CSS selector),
  // not a JS ternary, to actually react to runtime scheme toggling.
  const primaryTintSx = {
    bgcolor: alpha(theme.palette.primary.main, 0.08),
    ...theme.applyStyles("dark", {
      bgcolor: alpha(theme.palette.primary.main, 0.18),
    }),
  };

  return {
    boxSizing: "border-box",
    borderWidth: 2,
    borderStyle: isMatched ? "solid" : "dashed",
    borderColor: isMatched
      ? "success.main"
      : isActive
        ? "primary.main"
        : canDrop
          ? alpha(theme.palette.primary.main, 0.65)
          : alpha(theme.palette.text.primary, 0.28),
    ...(isMatched
      ? { bgcolor: alpha(theme.palette.success.main, 0.12) }
      : isActive
        ? primaryTintSx
        : canDrop
          ? { bgcolor: alpha(theme.palette.primary.main, 0.04) }
          : { bgcolor: "action.hover" }),
    borderRadius: `${SEMANTIC_THEME.radius.card}px`,
    boxShadow: isActive
      ? `inset 0 0 0 2px ${alpha(theme.palette.primary.main, 0.22)}`
      : 0,
    transition: theme.transitions.create(
      ["border-color", "background-color", "box-shadow"],
      { duration: theme.transitions.duration.shorter },
    ),
    "@media (prefers-reduced-motion: reduce)": {
      transition: "none",
    },
  };
}

export function LinearProgressWithLabel(props) {
  return (
    <Box sx={{ display: "flex", alignItems: "center" }}>
      <Box flex={1}>
        <LinearProgress variant="determinate" {...props} />
      </Box>
      <Box width="fit-content" marginLeft={1}>
        <Typography variant="body2" color="textSecondary">{`${Math.round(
          props.value,
        )}%`}</Typography>
      </Box>
    </Box>
  );
}

/** Lightweight play button that signs an S3 audio path and plays it */
export const PlayAudioButton = ({ audioPaths, size = "small" }) => {
  const t = useTranslations("common");
  const audioRef = React.useRef(null);
  const [playing, setPlaying] = React.useState(false);

  const handlePlay = React.useCallback(
    async (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!audioPaths || audioPaths.length === 0) return;

      // Pick a random audio path from the array
      const path = audioPaths[Math.floor(Math.random() * audioPaths.length)];
      if (!path) return;

      try {
        const url = await getCachedUrl(path);
        if (!url) return;

        // Stop any existing playback
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }

        const audio = new Audio(url);
        audioRef.current = audio;
        setPlaying(true);
        audio.addEventListener("ended", () => setPlaying(false));
        audio.addEventListener("error", () => setPlaying(false));
        await audio.play();
      } catch (err) {
        console.error("PlayAudioButton error:", err);
        setPlaying(false);
      }
    },
    [audioPaths],
  );

  // Cleanup on unmount
  React.useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  if (!audioPaths || audioPaths.length === 0) return null;

  return (
    <IconButton
      size={size}
      onClick={handlePlay}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      aria-label={t("common.playAudio")}
      sx={{
        color: playing ? "primary.main" : "text.secondary",
        flexShrink: 0,
        p: 0.5,
      }}
    >
      <VolumeUpIcon fontSize={size} />
    </IconButton>
  );
};

/** Static card shown in completed state for Easy/Hard — shows the word with a check or X */
export const ResultCard = ({
  phrase,
  passed,
  audioPaths,
  cardWidth = 140,
  showAudio = true,
}) => {
  return (
    <Box
      data-testid="result-card"
      data-passed={passed}
      sx={{
        fontSize: "1.2rem",
        margin: ".3rem",
        padding: ".8rem",
        display: "inline-flex",
        alignItems: "center",
        gap: "0.5rem",
        borderRadius: "8px",
        border: passed
          ? "2px solid var(--mui-palette-success-main, #4caf50)"
          : "2px solid var(--mui-palette-error-main, #f44336)",
        backgroundColor: passed
          ? "var(--mui-palette-success-light, #e8f5e9)"
          : "var(--mui-palette-error-light, #ffebee)",
        color: passed
          ? "var(--mui-palette-success-dark, #2e7d32)"
          : "var(--mui-palette-error-dark, #c62828)",
        fontWeight: 500,
        width: `${cardWidth}px`,
        minWidth: `${cardWidth}px`,
        maxWidth: `${cardWidth}px`,
        boxSizing: "border-box",
        flexShrink: 0,
        justifyContent: "center",
        textAlign: "center",
        whiteSpace: "normal",
        wordBreak: "break-word",
      }}
    >
      {passed ? (
        <CheckCircleIcon sx={{ fontSize: "1rem", flexShrink: 0 }} />
      ) : (
        <CancelIcon sx={{ fontSize: "1rem", flexShrink: 0 }} />
      )}
      {phrase}
      {showAudio && <PlayAudioButton audioPaths={audioPaths} />}
    </Box>
  );
};

/** Static drop target shown in Learn completed state — shows matched word with pass/fail icon */
export const ResultDropLearn = ({
  pronunciation,
  definition,
  matchedWord,
  passed,
  audioPaths,
  definitionAudioPaths,
  showAudio = true,
  showPronunciation = true,
}) => {
  const borderColor = passed
    ? "var(--mui-palette-success-main, #4caf50)"
    : "var(--mui-palette-error-main, #f44336)";
  const backgroundColor = passed
    ? "var(--mui-palette-success-light, #e8f5e9)"
    : "var(--mui-palette-error-light, #ffebee)";

  return (
    <ListItem
      data-testid="result-drop-learn"
      data-passed={passed}
      sx={{
        margin: "0.25rem 0",
        padding: "0.75rem",
        border: `1px solid ${borderColor}`,
        backgroundColor: backgroundColor,
        borderRadius: "8px",
        boxSizing: "border-box",
        width: "100%",
        flexShrink: 0,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          gap: 1,
          width: "100%",
        }}
      >
        {passed ? (
          <CheckCircleIcon
            sx={{
              fontSize: "1.2rem",
              color: "var(--mui-palette-success-main, #4caf50)",
              mt: "2px",
              flexShrink: 0,
            }}
          />
        ) : (
          <CancelIcon
            sx={{
              fontSize: "1.2rem",
              color: "var(--mui-palette-error-main, #f44336)",
              mt: "2px",
              flexShrink: 0,
            }}
          />
        )}
        <ListItemText
          primaryTypographyProps={{ component: "div" }}
          secondaryTypographyProps={{ component: "div" }}
          primary={
            <Box>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 0.5,
                  marginBottom: "0.25rem",
                }}
              >
                <Typography
                  component="span"
                  style={{ fontWeight: "bold", fontSize: "1.1rem" }}
                >
                  {matchedWord?.phrase}
                </Typography>
                {showAudio && <PlayAudioButton audioPaths={audioPaths} />}
              </Box>
              <Typography
                component="span"
                style={{
                  display: "block",
                  fontStyle: "italic",
                  color: "var(--mui-palette-text-disabled)",
                  marginBottom: "0.25rem",
                }}
              >
                {showPronunciation && pronunciation}
              </Typography>
            </Box>
          }
          secondary={
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <Typography
                component="span"
                variant="body2"
                color="textSecondary"
              >
                {definition}
              </Typography>
              {showAudio && (
                <PlayAudioButton audioPaths={definitionAudioPaths} />
              )}
            </Box>
          }
        />
      </Box>
    </ListItem>
  );
};

export const AnswerDropLearn = ({
  correctAnswer,
  pronunciation,
  definition,
  id,
  phrase,
  matchedWord,
  isMatched,
  audioPaths,
  definitionAudioPaths,
  promptFor = "definition",
  showAudio = true,
  showPronunciation = true,
}) => {
  const [{ canDrop, isOver }, drop] = useDrop({
    accept: "box",
    drop: () => ({ correctAnswer: correctAnswer, targetWordID: id }),
    collect: (monitor) => ({
      isOver: monitor.isOver(),
      canDrop: monitor.canDrop(),
    }),
  });

  const isActive = canDrop && isOver;

  return (
    <ListItem
      ref={drop}
      key={id}
      data-testid="drop-target-learn"
      data-word-id={id}
      data-is-matched={isMatched}
      sx={(theme) => ({
        margin: "0.25rem 0",
        padding: "0.75rem",
        ...dropTargetSx(theme, { isActive, canDrop, isMatched }),
        boxSizing: "border-box",
        width: { xs: "220px", sm: "100%" },
        minWidth: { xs: "220px", sm: "auto" },
        maxWidth: { xs: "220px", sm: "100%" },
        flexShrink: 0,
      })}
    >
      {isMatched && matchedWord ? (
        // Show complete information when matched
        <ListItemText
          primaryTypographyProps={{ component: "div" }}
          secondaryTypographyProps={{ component: "div" }}
          primary={
            <Box>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 0.5,
                  marginBottom: "0.25rem",
                }}
              >
                <Typography
                  component="span"
                  style={{ fontWeight: "bold", fontSize: "1.1rem" }}
                >
                  {matchedWord.phrase}
                </Typography>
                {showAudio && <PlayAudioButton audioPaths={audioPaths} />}
              </Box>
              <Typography
                component="span"
                style={{
                  display: "block",
                  fontStyle: "italic",
                  color: "var(--mui-palette-text-disabled)",
                  marginBottom: "0.25rem",
                }}
              >
                {showPronunciation && pronunciation}
              </Typography>
            </Box>
          }
          secondary={
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <Typography
                component="span"
                variant="body2"
                color="textSecondary"
              >
                {definition}
              </Typography>
              {showAudio && (
                <PlayAudioButton audioPaths={definitionAudioPaths} />
              )}
            </Box>
          }
        />
      ) : (
        // Show only pronunciation/definition when not matched
        <ListItemText
          secondaryTypographyProps={{ component: "div" }}
          primary={
            promptFor === "word"
              ? phrase
              : showPronunciation
                ? pronunciation
                : null
          }
          secondary={
            promptFor === "word" ? (
              showPronunciation ? (
                pronunciation
              ) : null
            ) : (
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <Typography
                  component="span"
                  variant="body2"
                  color="textSecondary"
                >
                  {definition}
                </Typography>
                {showAudio && (
                  <PlayAudioButton audioPaths={definitionAudioPaths} />
                )}
              </Box>
            )
          }
        />
      )}
    </ListItem>
  );
};

export const AnswerDrop = ({
  correctAnswer,
  promptFor = "definition",
  showAudio = true,
  showPronunciation = true,
}) => {
  // console.log('AnswerDrop correctAnswer', correctAnswer)

  const [{ canDrop, isOver }, drop] = useDrop({
    accept: "box",
    drop: () => ({
      correctAnswer: correctAnswer,
      targetWordID: correctAnswer.id,
    }),
    collect: (monitor) => ({
      isOver: monitor.isOver(),
      canDrop: monitor.canDrop(),
    }),
  });

  const isActive = canDrop && isOver;
  return (
    <>
      <Box
        ref={drop}
        data-testid="drop-target"
        data-word-id={correctAnswer?.id}
        sx={(theme) => ({
          ...dropTargetSx(theme, { isActive, canDrop }),
          width: "100%",
          maxWidth: "100%",
          minWidth: "0",
          height: "100%",
          maxHeight: "100%",
          overflow: "hidden",
          alignContent: "center",
          justifyContent: "center",
          display: "flex",
          flexDirection: "column",
          padding: "1rem",
        })}
      >
        <div
          style={{
            width: "100%",
            alignItems: "center",
            display: "flex",
            flexDirection: "column",
            textAlign: "center",
            wordWrap: "break-word",
            overflowWrap: "break-word",
            gap: "0.5rem",
          }}
        >
          {promptFor === "word"
            ? correctAnswer?.phrase
            : correctAnswer?.definition}
          {showPronunciation &&
            promptFor !== "word" &&
            correctAnswer?.pronunciation}
          {showAudio && (
            <PlayAudioButton
              audioPaths={
                promptFor === "word"
                  ? correctAnswer?.audio
                  : correctAnswer?.definitionAudio || correctAnswer?.audio
              }
            />
          )}
        </div>
      </Box>
      {/* <Paper
        style={{
          margin: '1rem',
          padding: '1rem'
        }}>
        {correctAnswer?.definition}
      </Paper> */}
    </>
  );
};

function TabPanel(props) {
  const { children, value, index, ...other } = props;
  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`scrollable-auto-tabpanel-${index}`}
      aria-labelledby={`scrollable-auto-tab-${index}`}
      style={{
        width: "100%",
        maxWidth: "100vw",
        overflow: "hidden",
        boxSizing: "border-box",
        flex: value === index ? "1 1 auto" : undefined,
        minHeight: 0,
        display: value === index ? "flex" : "none",
        flexDirection: "column",
      }}
      {...other}
    >
      {children}
    </div>
  );
}

function a11yProps(index) {
  return {
    id: `scrollable-auto-tab-${index}`,
    "aria-controls": `scrollable-auto-tabpanel-${index}`,
  };
}

export const MEANING_MODE_ORDER = ["learn", "easy", "hard"];

export function getAvailableMeaningModes(enabledModes) {
  const modes = MEANING_MODE_ORDER.filter((mode) =>
    enabledModes.includes(mode),
  );
  return modes.length > 0 ? modes : ["learn"];
}

export function resolveMeaningMode(savedValue, availableModes) {
  const legacyMode =
    typeof savedValue === "number"
      ? MEANING_MODE_ORDER[savedValue]
      : savedValue;
  return availableModes.includes(legacyMode) ? legacyMode : availableModes[0];
}

export function getNextMeaningMode(mode, availableModes) {
  const nextIndex = availableModes.indexOf(mode) + 1;
  return nextIndex > 0 && nextIndex < availableModes.length
    ? availableModes[nextIndex]
    : null;
}

// Resolved lazily: Easy/Hard/Learn import from this module, so their bindings
// may not be initialized yet when this module body first evaluates.
function getModeComponent(mode) {
  return { learn: Learn, easy: Easy, hard: Hard }[mode];
}
const MEANING_ASSOCIATION_BLOCK_TYPE = "meaning-association";

const MeaningAssociationTabs = ({
  nodeKey,
  wordIDs,
  enabledModes = ["learn", "easy", "hard"],
  promptFor = "definition",
  showAudio = true,
  showPronunciation = true,
}) => {
  const t = useTranslations("common");
  const tReview = useTranslations("components");
  const { wordMapId } = React.useContext(DictionaryContext);
  const {
    grade,
    saveGrade,
    unit,
    createGrade,
    retryEnabled: retrySetting,
    readOnly: displayOnly,
  } = React.useContext(UnitContext);
  // Grade data and answers are saved under the block's ref from the unit
  // content, which the server can match to this block.
  const gradeKey = React.useMemo(
    () => blockRefs.meaningAssociation({ wordIDs, enabledModes }),
    [wordIDs, enabledModes],
  );
  const recordResponse = useResponseRecorder({
    grade,
    blockKey: gradeKey,
    createGrade,
  });
  // Every drop is graded in the browser and on the server by the same rules;
  // only the server's verdict is stored.
  const recordAttempt = React.useCallback(
    async (mode, draggedWordId, targetWordId) => {
      if (displayOnly) return;
      const questionKey = meaningAssociationQuestionKey(mode, targetWordId);
      const graded = await gradeAnswer({
        unitId: unit?.id,
        blockRef: gradeKey,
        questionKey,
        mode,
        answer: { inputMethod: "choice", choice: draggedWordId },
      });
      return recordResponse(
        questionKey,
        buildResponse({
          inputMethod: INPUT_METHOD.choice,
          text: draggedWordId,
          result: graded.result,
        }),
        { token: graded.token, pending: graded.pending },
      );
    },
    [unit?.id, gradeKey, recordResponse, displayOnly],
  );
  const retryEnabled = retrySetting ?? (unit?.retryEnabled !== false);
  const [liveModeProgress, setLiveModeProgress] = React.useState({});
  const [resetVersion, setResetVersion] = React.useState(0);
  const [replayLocked, setReplayLocked] = React.useState(false);
  const [isResetting, setIsResetting] = React.useState(false);
  const [replayError, setReplayError] = React.useState(false);
  const gradeData = React.useMemo(() => {
    if (!grade?.data) return {};
    if (typeof grade.data === "string") {
      try {
        return JSON.parse(grade.data);
      } catch {
        return {};
      }
    }
    return grade.data;
  }, [grade?.data]);
  const inProgress = gradeData[gradeKey] || gradeData[nodeKey] || {};

  // A different grade (a retry, or saved progress arriving) starts the modes
  // over from what it holds. The grade a learner's first answer creates does
  // not: the exercise keeps the match just made instead of resetting under
  // the pointer.
  const [gradeGeneration, setGradeGeneration] = React.useState(0);
  const gradeIdRef = React.useRef(grade?.id);
  const liveModeProgressRef = React.useRef(liveModeProgress);
  liveModeProgressRef.current = liveModeProgress;
  // Once the learner picks a mode or answers in this session, their screen
  // decides the mode. Grades the server sends back can still carry the tab an
  // earlier answer saved (they arrive after the next answer's optimistic
  // update), and following them flipped the exercise back a mode while the
  // learner was dragging in the next one. A saved tab still applies when the
  // grade first loads, or when a different grade starts the modes over.
  const learnerDrivenRef = React.useRef(false);
  React.useEffect(() => {
    const previous = gradeIdRef.current;
    gradeIdRef.current = grade?.id;
    if (previous === grade?.id) return;
    if (!previous && Object.keys(liveModeProgressRef.current).length > 0) return;
    learnerDrivenRef.current = false;
    setLiveModeProgress({});
    setGradeGeneration((generation) => generation + 1);
  }, [grade?.id]);
  React.useEffect(() => {
    setLiveModeProgress({});
  }, [nodeKey]);

  const handleModeProgressChange = React.useCallback((mode, progress) => {
    learnerDrivenRef.current = true;
    setLiveModeProgress((current) => ({
      ...current,
      [mode]: progress,
    }));
  }, []);

  const availableModes = React.useMemo(() => {
    return getAvailableMeaningModes(enabledModes);
  }, [enabledModes]);

  const resolveSavedMode = React.useCallback(
    (savedValue) => {
      return resolveMeaningMode(savedValue, availableModes);
    },
    [availableModes],
  );

  const [activeMode, setActiveMode] = React.useState(() =>
    resolveSavedMode(inProgress?.tabIndex),
  );

  // Restore the saved tab when the grade arrives, until the learner takes
  // over (see learnerDrivenRef).
  React.useEffect(() => {
    if (learnerDrivenRef.current) return;
    if (inProgress?.tabIndex !== undefined) {
      setActiveMode(resolveSavedMode(inProgress.tabIndex));
    }
  }, [inProgress?.tabIndex, resolveSavedMode]);

  const chooseMode = React.useCallback((mode) => {
    learnerDrivenRef.current = true;
    setActiveMode(mode);
  }, []);

  React.useEffect(() => {
    setActiveMode((currentMode) =>
      availableModes.includes(currentMode) ? currentMode : availableModes[0],
    );
  }, [availableModes]);

  const handleTabChange = (event, newValue) => {
    if (availableModes.includes(newValue)) {
      chooseMode(newValue);
    }
  };

  const nextModeAfter = (mode) => {
    return getNextMeaningMode(mode, availableModes);
  };

  // Check completion status for each mode
  const modeComplete = Object.fromEntries(
    MEANING_MODE_ORDER.map((mode) => [
      mode,
      liveModeProgress[mode]?.complete ??
        inProgress?.[mode]?.complete ??
        false,
    ]),
  );
  const modeProgress = availableModes.map(
    (mode) => liveModeProgress[mode] || inProgress?.[mode] || {},
  );
  const overallProgress =
    (modeProgress.reduce(
      (total, mode) => total + (Number(mode.percentComplete) || 0),
      0,
    ) /
      availableModes.length) *
    100;
  const totalAttempts = modeProgress.reduce(
    (total, mode) => total + (Number(mode.attemptsCount) || 0),
    0,
  );
  const overallAccuracy =
    totalAttempts > 0
      ? (modeProgress.reduce(
          (total, mode) =>
            total +
            (Number(mode.accuracy) || 0) * (Number(mode.attemptsCount) || 0),
          0,
        ) /
          totalAttempts) *
        100
      : 0;
  const allEnabledModesComplete = availableModes.every(
    (mode) => modeComplete[mode],
  );
  const readOnly = displayOnly || allEnabledModesComplete || replayLocked;
  const canOfferReplay = allEnabledModesComplete || replayLocked;

  const handleReplay = async () => {
    if (displayOnly || !retryEnabled || isResetting) return;
    setReplayLocked(true);
    setIsResetting(true);
    setReplayError(false);
    try {
      await saveGrade({ [gradeKey]: { tabIndex: availableModes[0] } });
      setLiveModeProgress({});
      setActiveMode(availableModes[0]);
      setResetVersion((version) => version + 1);
      setReplayLocked(false);
    } catch (error) {
      console.error(
        "[MeaningAssociationExercise] Failed to reset completed exercise:",
        error,
      );
      setReplayError(true);
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <ExerciseBlockCard
      blockType={MEANING_ASSOCIATION_BLOCK_TYPE}
      accuracy={overallAccuracy}
      graded={allEnabledModesComplete}
      sx={{
        width: "100%",
        maxWidth: "100vw",
        display: "flex",
        flexDirection: "column",
        flex: "1 1 auto",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      <ExerciseProgressMeters
        percentComplete={overallProgress}
        accuracy={overallAccuracy}
        hasAttempts={totalAttempts > 0}
        progressDescription={t(
          "meaningAssociationExercise.progressDescription",
        )}
        accuracyDescription={t(
          "meaningAssociationExercise.accuracyDescription",
        )}
      />
      {canOfferReplay && retryEnabled && !displayOnly && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <Button
            variant="outlined"
            size="small"
            onClick={handleReplay}
            disabled={isResetting}
          >
            {isResetting
              ? t("meaningAssociationExercise.resetting", "Resetting...")
              : t("meaningAssociationExercise.replay", "Replay")}
          </Button>
          {replayError && (
            <Alert severity="error" sx={{ py: 0 }}>
              {t(
                "meaningAssociationExercise.resetFailed",
                "Could not reset this exercise. Try again.",
              )}
            </Alert>
          )}
        </Box>
      )}
      <Box
        sx={{
          mb: 1.5,
          border: "1px solid",
          borderColor: "divider",
          borderRadius: `${SEMANTIC_THEME.radius.control}px`,
          overflow: "hidden",
          bgcolor: "action.hover",
        }}
      >
        <Tabs
          value={activeMode}
          onChange={handleTabChange}
          indicatorColor="primary"
          textColor="primary"
          variant="scrollable"
          scrollButtons="auto"
          aria-label={t("common.filter")}
          sx={{
            minHeight: 40,
            "& .MuiTab-root": {
              minHeight: 40,
              py: 0.75,
            },
          }}
        >
          {availableModes.map((mode) => (
            <Tab
              key={mode}
              value={mode}
              label={
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  {t(`meaningAssociationExercise.modes.${mode}`)}
                  {modeComplete[mode] && (
                    <CheckCircleIcon
                      style={{
                        fontSize: "1rem",
                        color: "var(--mui-palette-success-main, #4caf50)",
                      }}
                    />
                  )}
                </Box>
              }
              {...a11yProps(mode)}
            />
          ))}
        </Tabs>
      </Box>
      {displayOnly ? (
        <Box component="ul" sx={{ pl: 2, m: 0 }}>
          {Object.entries(inProgress?.[activeMode]?.attemptedAnswers || {}).length === 0 ? (
            <Typography component="li" variant="body2">
              {tReview("studentResponses.noMatchingAttemptsAvailable")}
            </Typography>
          ) : (
            Object.entries(inProgress[activeMode].attemptedAnswers).map(
              ([targetId, answers]) => (
                <Typography component="li" variant="body2" key={targetId}>
                  {wordMapId?.[targetId]?.[
                    promptFor === "word" ? "phrase" : "definition"
                  ] || targetId}
                  {": "}
                  {Array.isArray(answers)
                    ? answers
                        .map(
                          (id) =>
                            wordMapId?.[id]?.[
                              promptFor === "word" ? "definition" : "phrase"
                            ] || id,
                        )
                        .join(", ")
                    : String(answers)}
                </Typography>
              ),
            )
          )}
        </Box>
      ) : (
        <DndWrapper>
          {availableModes.map((mode) => {
            const ModeComponent = getModeComponent(mode);
            const nextMode = nextModeAfter(mode);
            return (
              <TabPanel key={mode} value={activeMode} index={mode}>
                <ModeComponent
                  key={`${mode}-${gradeGeneration}-${resetVersion}`}
                  nodeKey={nodeKey}
                  gradeKey={gradeKey}
                  recordAttempt={recordAttempt}
                  setTabIndex={chooseMode}
                  tabIndex={activeMode}
                  wordIDs={wordIDs}
                  enabledModes={availableModes}
                  nextMode={nextMode}
                  nextModeLabel={t(
                    `meaningAssociationExercise.modes.${nextMode || mode}`,
                  )}
                  onProgressChange={handleModeProgressChange}
                  promptFor={promptFor}
                  showAudio={showAudio}
                  showPronunciation={showPronunciation}
                  readOnly={readOnly}
                />
              </TabPanel>
            );
          })}
        </DndWrapper>
      )}
    </ExerciseBlockCard>
  );
};

const MeaningAssociationExercise = ({
  nodeKey,
  wordIDs,
  enabledModes = ["learn", "easy", "hard"],
  promptFor = "definition",
  showAudio = true,
  showPronunciation = true,
}) => {
  return (
    <div
      style={{
        flexGrow: 1,
        width: "100%",
        maxWidth: "100vw",
        minHeight: "400px",
        margin: 0,
        padding: 0,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <MeaningAssociationTabs
        nodeKey={nodeKey}
        wordIDs={wordIDs}
        enabledModes={enabledModes}
        promptFor={promptFor}
        showAudio={showAudio}
        showPronunciation={showPronunciation}
      />
    </div>
  );
};

export default MeaningAssociationExercise;
