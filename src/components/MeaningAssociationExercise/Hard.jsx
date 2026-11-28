import * as React from "react";
import { useTranslations } from "next-intl";
import { useState, useEffect } from "react";
import UnitContext from "../../context/unitContext";
import DictionaryContext from "../../context/dictionaryContext";
import { shuffle, calcCardWidth } from "./utils";
import { DragBox } from "./DragBox";

import { Grid, Box, IconButton, Button, Typography } from "@mui/material";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { AnswerDrop, ResultCard } from ".";

export const Hard = ({
  nodeKey,
  // Grade data key: the block's ref from the unit content (gradedBlocks.ts).
  gradeKey = nodeKey,
  // (mode, draggedWordId, targetWordId) => graded on the server and saved.
  recordAttempt,
  tabIndex,
  setTabIndex,
  wordIDs,
  enabledModes = ["learn", "easy", "hard"],
  nextMode = null,
  nextModeLabel,
  onProgressChange,
  promptFor = "definition",
  showAudio = true,
  showPronunciation = true,
  readOnly = false,
}) => {
  const t = useTranslations("components");
  const resolvedNextModeLabel =
    nextModeLabel ||
    (nextMode ? t(`meaningAssociationExercise.modes.${nextMode}`) : "");
  let [assignment, setAssignment] = React.useState([]);
  const [answers, setAnswers] = React.useState([]);
  const [length, setLength] = React.useState();
  const [vocabulary, setVocabulary] = React.useState([]);

  const [filterHard, setFilterHard] = React.useState([]);
  const [startPositionHard, setStartPositionHard] = React.useState(0);
  const [verifiedAnswers, setVerifiedAnswers] = React.useState([]);
  const [showCompletion, setShowCompletion] = React.useState(false);
  const hasAutoShownCompletion = React.useRef(false);

  // Seed combines nodeKey with a per-mount random value so order
  // differs each visit but stays stable within the session
  const mountSeed = React.useRef(Math.floor(Math.random() * 2147483647));
  const shuffleSeed = React.useMemo(() => {
    let hash = mountSeed.current;
    const str = String(nodeKey) + "-hard";
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash = hash & hash;
    }
    return Math.abs(hash);
  }, [nodeKey]);

  const { wordMapId: dictionary } = React.useContext(DictionaryContext);

  useEffect(() => {
    // Use dictionary context instead of DataStore for Storybook compatibility
    const _vocabulary = wordIDs.map((id) => dictionary[id]).filter(Boolean);
    console.log("Hard._vocabulary", _vocabulary);
    setVocabulary(_vocabulary);
    setAssignment([..._vocabulary]);
    setAnswers([..._vocabulary]);
    setLength(_vocabulary.length);
  }, [wordIDs, dictionary]);

  const { grade, saveGrade } = React.useContext(UnitContext);

  // Parse grade.data if it's a string
  const gradeData = React.useMemo(() => {
    if (!grade?.data) return {};
    if (typeof grade.data === "string") {
      try {
        return JSON.parse(grade.data);
      } catch (e) {
        console.error("Failed to parse grade.data:", e);
        return {};
      }
    }
    return grade.data;
  }, [grade?.data]);

  const inProgress = React.useMemo(
    () => gradeData[gradeKey] || gradeData[nodeKey] || {},
    [gradeData, gradeKey, nodeKey],
  );

  // Show completion screen once when exercise completes — don't re-show after dismiss
  React.useEffect(() => {
    const isComplete = inProgress?.hard?.complete;
    if (isComplete && !hasAutoShownCompletion.current) {
      hasAutoShownCompletion.current = true;
      setShowCompletion(true);
    }
  }, [inProgress?.hard?.complete]);

  // Matches made here stay matched while the server catches up: block state
  // is saved before the answer is verified, so a grade the server returns in
  // between can lack the newest match.
  const localVerifiedRef = React.useRef([]);
  // Update progress state when grade data changes
  useEffect(() => {
    if (inProgress && Object.keys(inProgress).length > 0) {
      const verified = [
        ...new Set([
          ...(inProgress?.hard?.verifiedAnswers || []),
          ...localVerifiedRef.current,
        ]),
      ];

      setFilterHard(verified);
      setVerifiedAnswers(verified);
      setStartPositionHard(verified.length);
    }
  }, [inProgress]);

  // Stable shuffled orders — computed once when answers load, never reshuffled mid-exercise
  const shuffledWords = React.useMemo(() => {
    if (answers.length === 0) return [];
    return shuffle([...answers], shuffleSeed);
  }, [answers, shuffleSeed]);

  const shuffledDragOrder = React.useMemo(() => {
    if (answers.length === 0) return [];
    return shuffle([...answers], shuffleSeed + 1);
  }, [answers, shuffleSeed]);

  const shuffledDropOrder = React.useMemo(() => {
    if (answers.length === 0) return [];
    return shuffle([...answers], shuffleSeed + 2);
  }, [answers, shuffleSeed]);

  // Calculate drag card width based on longest unbroken word
  const cardWidth = React.useMemo(() => {
    const labels = answers
      .map((word) => (promptFor === "word" ? word?.definition : word?.phrase))
      .filter(Boolean);
    return calcCardWidth(labels);
  }, [answers, promptFor]);

  const cardPanelWidth = cardWidth + 16;

  // Hard mode shows ALL drag chips (matched ones stay visible), drop target changes
  const hardVocabList = shuffledDragOrder
    .filter((word) => word?.phrase)
    .map((word) => (
      <DragBox
        answer={promptFor === "word" ? word.definition : word.phrase}
        wordID={word.id}
        key={word.id}
        cardWidth={cardWidth}
      />
    ));

  // Find the first unmatched word in the stable shuffled order
  const correctAnswer = shuffledWords.find(
    (word) => !filterHard.includes(word?.id),
  );
  const currentQuestion = startPositionHard;
  const totalWords = shuffledWords.length;

  const attemptedAnswersRef = React.useRef({});

  React.useEffect(() => {
    attemptedAnswersRef.current = inProgress?.hard?.attemptedAnswers || {};
  }, [inProgress?.hard?.attemptedAnswers]);
  // const correctPhrase = correctAnswer?.phrase
  // If the type of correctAnswer is a string, then it is an Id and we need to look up the word
  let _correctAnswer = "";

  // console.log('Hard.correctAnswer', correctAnswer)
  // console.log('Hard.dictionary', dictionary)
  if (typeof correctAnswer === "string") {
    _correctAnswer = dictionary[correctAnswer];
  } else {
    _correctAnswer = correctAnswer;
  }

  // console.log('Hard.correctAnswer', _correctAnswer)
  const correctId = _correctAnswer?.id;
  const correctWord = _correctAnswer;

  console.log("Hard.attemptedAnswers", attemptedAnswersRef.current);

  // const [attemptedAnswers, setAttemptedAnswers] = useState(loadAttemptedAnswers);

  async function progressAssignment(draggedWordID, targetWordID) {
    if (readOnly) return;
    // Verify the match is correct
    if (draggedWordID !== targetWordID) {
      console.error(
        "Mismatch in Hard progressAssignment:",
        draggedWordID,
        targetWordID,
      );
      return;
    }

    let newTab = tabIndex;
    let allTabsComplete = false;
    let thisExerciseComplete = false;
    let _verified = [...new Set([...verifiedAnswers])];

    // Add to verified answers
    _verified.push(targetWordID);

    let _attemptedAnswers = JSON.parse(
      JSON.stringify(attemptedAnswersRef.current),
    );
    console.log("_attemptedAnswers", _attemptedAnswers);

    if (typeof _attemptedAnswers[targetWordID] === "undefined") {
      _attemptedAnswers[targetWordID] = [];
    }

    console.log("_attemptedAnswers", _attemptedAnswers);

    _attemptedAnswers[targetWordID].push(draggedWordID);
    attemptedAnswersRef.current = _attemptedAnswers;

    // for each array in attempted answers sum the lengths
    let attemptedAnswersLength = 0;
    Object.entries(_attemptedAnswers).forEach(([key, value]) => {
      attemptedAnswersLength += value.length;
    });

    const attempts = attemptedAnswersLength;

    console.log("Hard progress:", {
      verified: _verified.length,
      total: totalWords,
      attempts,
      attemptedAnswers: _attemptedAnswers,
    });

    // Check completion against the full word count
    if (_verified.length === totalWords) {
      thisExerciseComplete = true;
      allTabsComplete = enabledModes.every(
        (mode) => mode === "hard" || inProgress[mode]?.complete,
      );

      // Don't auto-advance, show completion screen instead
      // newTab = 0;
    }

    let savedGradeCopy = JSON.parse(JSON.stringify(gradeData));

    if (!savedGradeCopy[gradeKey]) {
      savedGradeCopy[gradeKey] = {
        hard: {},
      };
    }

    savedGradeCopy[gradeKey]["hard"] = {
      verifiedAnswers: _verified,
      attemptedAnswers: _attemptedAnswers,
      attemptsCount: attempts,
      accuracy: _verified.length / attempts,
      percentComplete: _verified.length / totalWords,
      complete: thisExerciseComplete,
    };

    if (allTabsComplete) {
      savedGradeCopy[gradeKey].complete = true;
    }

    savedGradeCopy[gradeKey].tabIndex = newTab; //Go back to beginning? TODO Follow up with a success page

    // Update local state immediately before saving to prevent reset
    localVerifiedRef.current = _verified;
    setFilterHard(_verified);
    setVerifiedAnswers(_verified);
    setStartPositionHard(_verified.length);
    onProgressChange?.("hard", savedGradeCopy[gradeKey]["hard"]);

    await saveGrade({ [gradeKey]: savedGradeCopy[gradeKey] });
    recordAttempt?.("hard", draggedWordID, targetWordID);

    // Show completion screen if exercise is complete
    if (thisExerciseComplete) {
      setShowCompletion(true);
    }
  }

  async function sendFail(draggedWordID, targetWordID) {
    if (readOnly) return;
    let _attemptedAnswers = JSON.parse(
      JSON.stringify(attemptedAnswersRef.current),
    );
    console.log("sendFail._attemptedAnswers", _attemptedAnswers);

    if (typeof _attemptedAnswers[targetWordID] === "undefined") {
      _attemptedAnswers[targetWordID] = [];
    }

    _attemptedAnswers[targetWordID].push(draggedWordID);
    attemptedAnswersRef.current = _attemptedAnswers;

    // for each array in attempted answers sum the lengths
    let attemptedAnswersLength = 0;
    Object.entries(_attemptedAnswers).forEach(([key, value]) => {
      attemptedAnswersLength += value.length;
    });

    const attempts = attemptedAnswersLength;
    let newTab = tabIndex;

    let savedGradeCopy = JSON.parse(JSON.stringify(gradeData));

    if (!savedGradeCopy[gradeKey]) {
      savedGradeCopy[gradeKey] = {
        hard: {},
      };
    }

    savedGradeCopy[gradeKey]["hard"] = {
      ...savedGradeCopy[gradeKey]["hard"],
      attemptedAnswers: _attemptedAnswers,
      attemptsCount: attempts,
      accuracy: verifiedAnswers.length / attempts,
      percentComplete: currentQuestion / totalWords,
      complete: false,
    };

    savedGradeCopy[gradeKey].tabIndex = newTab;

    onProgressChange?.("hard", savedGradeCopy[gradeKey]["hard"]);
    await saveGrade({ [gradeKey]: savedGradeCopy[gradeKey] });
    recordAttempt?.("hard", draggedWordID, targetWordID);
  }

  function sendPass() {
    // // console.log('sendPass')
  }

  const handleContinueFromCompletion = () => {
    setShowCompletion(false);
    if (nextMode) setTabIndex(nextMode);
  };

  const handleDismissCompletion = () => {
    setShowCompletion(false);
  };

  // Calculate min height for mobile
  const cardRows = Math.ceil(hardVocabList.length / 2);
  const dropZoneMinHeight = Math.max(300, cardRows * 56);

  // Build result cards for completed state
  const resultCards = shuffledDragOrder
    .filter((word) => word?.phrase)
    .map((word) => {
      const attempts = attemptedAnswersRef.current[word?.id] || [];
      const passed = attempts.length > 0 && attempts[0] === word?.id;
      return (
        <ResultCard
          key={word?.id}
          phrase={word?.phrase}
          passed={passed}
          audioPaths={word?.audio}
          cardWidth={cardWidth}
          showAudio={showAudio}
        />
      );
    });

  const accuracyPercent = Math.round(
    (verifiedAnswers.length / (inProgress?.hard?.attemptsCount || 1)) * 100,
  );

  return (
    <Box
      sx={{
        position: "relative",
        flex: "1 1 auto",
        minHeight: `${dropZoneMinHeight}px`,
        overflow: "auto",
        width: "100%",
        maxWidth: "100vw",
      }}
    >
      {showCompletion || readOnly ? (
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            height: "100%",
            width: "100%",
            maxWidth: "100%",
            gap: 1,
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              px: 1,
              flexWrap: "wrap",
              gap: 1,
            }}
          >
            <Typography variant="body2" color="textSecondary">
              {t("meaningAssociationExercise.hardModeComplete", {
                accuracy: accuracyPercent,
              })}
            </Typography>
            <Box sx={{ display: "flex", gap: 1 }}>
              {!readOnly && (
                <Button
                  variant="outlined"
                  size="small"
                  onClick={handleDismissCompletion}
                >
                  {t("meaningAssociationExercise.back")}
                </Button>
              )}
              {!nextMode ? (
                <Button
                  variant="contained"
                  color="success"
                  size="small"
                  onClick={handleContinueFromCompletion}
                >
                  {t("meaningAssociationExercise.finishExercise")}
                </Button>
              ) : (
                <Button
                  variant="contained"
                  size="small"
                  onClick={handleContinueFromCompletion}
                >
                  {t("meaningAssociationExercise.continueToMode", {
                    mode: resolvedNextModeLabel,
                  })}
                </Button>
              )}
            </Box>
          </Box>
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", sm: "row" },
              flex: "1 1 auto",
              minHeight: 0,
              width: "100%",
              maxWidth: "100%",
              gap: 1,
              overflow: "hidden",
            }}
          >
            {/* Blank drop zone */}
            <Box
              sx={{
                minWidth: 0,
                flex: { xs: "0 0 auto", sm: "1 1 0" },
                minHeight: { xs: `${dropZoneMinHeight}px` },
                aspectRatio: { sm: "1" },
                alignSelf: { sm: "flex-start" },
                maxWidth: { xs: "100%", sm: 360 },
              }}
            >
              <Box
                sx={{
                  height: "100%",
                  minHeight: { xs: `${dropZoneMinHeight}px`, sm: "unset" },
                  display: "flex",
                  borderRadius: "8px",
                  border: "2px solid",
                  borderColor: "success.main",
                  bgcolor: "action.selected",
                  color: "success.main",
                  boxSizing: "border-box",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                }}
              >
                <CheckCircleIcon
                  aria-label={t(
                    "meaningAssociationExercise.completedAriaLabel",
                  )}
                  sx={{
                    position: "absolute",
                    top: 12,
                    right: 12,
                    color: "success.main",
                    bgcolor: "background.paper",
                    borderRadius: "50%",
                  }}
                />
                <Typography variant="body2" color="inherit" fontWeight={600}>
                  {t("meaningAssociationExercise.complete")}
                </Typography>
              </Box>
            </Box>
            {/* Result cards with check/X */}
            <Box
              sx={{
                minWidth: 0,
                flex: { xs: "1 1 auto", sm: "0 0 auto" },
                width: { sm: `${cardPanelWidth}px` },
                maxWidth: { xs: "100%", sm: `${cardPanelWidth}px` },
              }}
            >
              <Box
                sx={{
                  display: "flex",
                  flexWrap: "nowrap",
                  flexDirection: "column",
                  gap: 0,
                  height: { xs: "auto", sm: "100%" },
                  overflowY: "auto",
                  overflowX: "hidden",
                  padding: 0.5,
                  alignContent: "flex-start",
                  justifyContent: "flex-start",
                  width: "100%",
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              >
                {resultCards}
              </Box>
            </Box>
          </Box>
        </Box>
      ) : (
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            height: "100%",
            width: "100%",
            maxWidth: "100%",
            gap: 1,
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", sm: "row" },
              flex: "1 1 auto",
              minHeight: 0,
              width: "100%",
              maxWidth: "100%",
              gap: 1,
              overflow: "hidden",
            }}
          >
            {/* Drop target */}
            <Box
              sx={{
                minWidth: 0,
                flex: { xs: "0 0 auto", sm: "1 1 0" },
                minHeight: { xs: `${dropZoneMinHeight}px` },
                aspectRatio: { sm: "1" },
                alignSelf: { sm: "flex-start" },
                maxWidth: { xs: "100%", sm: 360 },
              }}
            >
              <Box
                sx={{
                  height: "100%",
                  minHeight: { xs: `${dropZoneMinHeight}px`, sm: "unset" },
                  display: "flex",
                }}
              >
                <AnswerDrop
                  correctAnswer={{
                    ...correctWord,
                    progressAssignment,
                    sendFail,
                    sendPass,
                  }}
                  promptFor={promptFor}
                  showAudio={showAudio}
                  showPronunciation={showPronunciation}
                />
              </Box>
            </Box>
            {/* Drag cards */}
            <Box
              sx={{
                minWidth: 0,
                flex: { xs: "1 1 auto", sm: "0 0 auto" },
                width: { sm: `${cardPanelWidth}px` },
                maxWidth: { xs: "100%", sm: `${cardPanelWidth}px` },
              }}
            >
              <Box
                sx={{
                  display: "flex",
                  flexWrap: "nowrap",
                  flexDirection: "column",
                  gap: 0,
                  height: { xs: "auto", sm: "100%" },
                  maxHeight: { xs: "none", sm: "100%" },
                  overflowY: "auto",
                  overflowX: "hidden",
                  padding: 0.5,
                  alignContent: "flex-start",
                  justifyContent: { xs: "flex-start", sm: "flex-start" },
                  width: "100%",
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              >
                {hardVocabList}
              </Box>
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
};
