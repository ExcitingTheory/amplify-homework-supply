import * as React from "react";
import { useState, useRef, useReducer, createContext } from "react";
import { useRouter } from "next/navigation";
import { moderateContent } from "../utils/moderateContent";
import { getAmplifyClient } from "../utils/amplifyClient";
import { collectAll } from "../utils/importBatch";
import { saveDraftContent, loadContent } from "../utils/unitContentStorage";
import { saveGradeOfflineAware } from "../offline/saveGradeOffline";
import {
  recordGradeCompletion,
  updateLearningMemory,
} from "../../app/actions/gamification";
import AuthContext from "../context/authContext";
import { pickLearnerAssignment } from "../utils/learnerSection";
import { useWorkbookCollaboration } from "../yjs/workbookHooks";
import { trackWorkbookStarted, trackGradeSubmitted } from "../utils/analytics";
import { getAssignmentWindowState } from "../utils/assignmentTiming";
import { resolveRetryEnabled } from "../utils/retrySettings";
import { useRecycleBin } from "../hooks/useRecycleBin";
import { observeQueryWithPolling } from "../utils/observeQueryWithPolling";
import { runGradeAction, parseServerGrade } from "../utils/gradeActions";
import { isQuizWithoutAnswer } from "../utils/gradedBlocks";
import { registerUnitGradingData } from "../utils/grading/browser";
import { summarizeGradeForSave } from "../../app/actions/feedback";
import {
  blockAccuracyFraction,
  computeUnitAccuracy,
} from "../utils/unitAccuracy";
import {
  rankRecentGrades,
  unitReducer,
  initialState as unitInitialState,
  actionTypes,
} from "./reducers/unitReducer";
import { getSharedUnit } from "../../app/actions/collaborator";

/**
 * Unit mutation responses can come back with unselected or redacted fields as
 * null (name and description among them). Merging those over the unit we hold
 * would erase values the user just saved, and publishing then fails with
 * "Please add a name and description". Keep only the fields that came back.
 */
// Fields the collaboration compactor changes when it writes the editor's
// document back to the unit's draft (every few seconds while someone edits).
const PROJECTION_FIELDS = new Set([
  "contentVersion",
  "draftContentHash",
  "updatedAt",
  "_version",
  "_lastChangedAt",
  "data",
]);

/** True when a unit update only records a new draft projection. */
function isProjectionOnlyChange(previous, next) {
  if (!previous || !next || previous.id !== next.id) return false;
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    if (PROJECTION_FIELDS.has(key)) continue;
    const before = previous[key];
    const after = next[key];
    if (typeof before === "function" || typeof after === "function") continue;
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) return false;
  }
  return true;
}

function withoutNulls(record) {
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== null && value !== undefined),
  );
}

// Provider and Consumer are connected through their "parent" context
/** @type {import('react').Context<Record<string, any>>} */
const UnitContext = createContext({});

export const gradedBlockTypes = [
  "quiz",
  "meaning-association",
  "answer",
  "custom-answer",
  "custom-ai",
  "call-response",
];

// Accuracy helpers live in utils/unitAccuracy (shared with the backend that
// decides stored grades); re-exported for existing importers.
export { blockAccuracyFraction, computeUnitAccuracy };

function gradedBlockKeys(nodes = [], parentPath = "root") {
  return nodes.flatMap((node, index) => {
    const path = `${parentPath}.${index}`;
    return [
      ...(gradedBlockTypes.includes(node.type) && !isQuizWithoutAnswer(node)
        ? [node.key ?? path]
        : []),
      ...gradedBlockKeys(node.children, path),
    ];
  });
}

const UnitProvider = ({ children, id, selectedGradeId = undefined }) => {
  // Get auth state from centralized context
  const {
    user,
    session: authSession,
    isLoading: authLoading,
  } = React.useContext(AuthContext);

  const [state, dispatch] = useReducer(unitReducer, unitInitialState);
  const [unitLoadError, setUnitLoadError] = useState(null);
  const [sectionId, setSectionId] = React.useState(undefined);
  const [assignmentRecord, setAssignmentRecord] = React.useState(undefined);
  const [sectionRecord, setSectionRecord] = React.useState(undefined);
  const [assignmentWindowReady, setAssignmentWindowReady] =
    React.useState(false);
  const savingCountRef = useRef(0);

  const versionRef = useRef(0); // Store _version to detect changes and prevent rerenders
  const practiceSessionVersionMapRef = useRef({});
  const gradeVersionMapRef = useRef({});
  const gradeStateRef = useRef(unitInitialState.grade);
  const gradeCreationRef = useRef(null);
  // The learner's existing grades load page by page (observeQuery). Until
  // the last page is in, "no grade" may only mean "not loaded yet", so a new
  // attempt waits for it (see waitForGradesLoaded). True while nothing is
  // loading.
  const gradesLoadedRef = useRef(true);
  const gradesLoadedWaitersRef = useRef([]);
  // Set below to noteGradeProgress, which runs the completion rewards when a
  // grade seen incomplete in this session comes back complete from the server.
  const noteGradeProgressRef = useRef(null);
  const pendingGradeIdRef = useRef(null);
  const gradeSaveQueueRef = useRef(Promise.resolve());
  const editorStateRef = useRef();
  const editorSelectionRef = useRef();
  const editorRef = useRef(null);
  const unitRef = useRef({});
  const usernameRef = useRef(null);
  const workbookCollaborationRef = useRef(null); // Ref to access workbook collaboration from saveGrade

  React.useEffect(() => {
    gradeStateRef.current = state.grade;
  }, [state.grade]);

  // Memoize derived values to prevent recalculation on every render
  const name = React.useMemo(() => state.unit?.name, [state.unit?.name]);
  const description = React.useMemo(
    () => state.unit?.description,
    [state.unit?.description],
  );
  const timeLimitSeconds = React.useMemo(
    () => state.unit?.timeLimitSeconds,
    [state.unit?.timeLimitSeconds],
  );

  const router = useRouter();
  const { softDelete } = useRecycleBin();

  // const [featuredImageUrl, setFeaturedImageUrl] = React.useState(null);

  // Memoize derived values to prevent recalculation on every render
  const rubricLength = React.useMemo(
    () => state.rubric.length || 0,
    [state.rubric.length],
  );
  const unitVersion = React.useMemo(
    () => state.unit?._version || 0,
    [state.unit?._version],
  );
  const unitOwner = React.useMemo(
    () => state.unit?.owner || "",
    [state.unit?.owner],
  );

  /**
   * Check if the current user has permission to EDIT the unit (strict check)
   * Returns true if:
   * - User is the owner of the unit
   * - User is in Instructors, Moderators, or Admins group
   * - Unit status is PUBLISHED (public access for viewing)
   */
  const checkUnitEditPermission = React.useCallback(
    (unit, currentUser, userGroups) => {
      if (!unit || !unit.id) {
        return { hasAccess: false, reason: null }; // Unit not loaded yet
      }

      // If unit is published, anyone can view it (learners can read published units)
      if (unit.status === "PUBLISHED") {
        return { hasAccess: true, reason: null };
      }

      // Check if user is authenticated
      if (!currentUser) {
        return {
          hasAccess: false,
          reason: "You must be signed in to access this content.",
        };
      }

      const userId = currentUser?.attributes?.sub;
      const groups = userGroups || [];

      // Check if user is owner
      if (unit.owner === userId) {
        return { hasAccess: true, reason: null };
      }

      // Check if user is in privileged groups
      const hasInstructorAccess = groups.some((group) =>
        ["Instructors", "Moderators", "Admins"].includes(group),
      );

      if (hasInstructorAccess) {
        return { hasAccess: true, reason: null };
      }

      // No access to edit
      return {
        hasAccess: false,
        reason:
          "You do not have permission to edit this unit. Only the owner or instructors can edit unpublished units.",
      };
    },
    [],
  );

  /**
   * Check if the current user has permission to VIEW the unit in workbook (permissive check)
   * Workbook is for completing assignments, so it's more accessible than the editor.
   * Returns true if:
   * - User is authenticated (learners can work on any published or assigned units)
   * - Unit is published (anyone can access)
   * - User is owner or instructor (can access any unit)
   */
  const checkUnitViewPermission = React.useCallback(
    (unit, currentUser, userGroups) => {
      if (!unit || !unit.id) {
        return { hasAccess: false, reason: null }; // Unit not loaded yet
      }

      // If unit is published, anyone can view it
      if (unit.status === "PUBLISHED") {
        return { hasAccess: true, reason: null };
      }

      // Check if user is authenticated
      if (!currentUser) {
        return {
          hasAccess: false,
          reason: "You must be signed in to access this content.",
        };
      }

      const userId = currentUser?.attributes?.sub;
      const groups = userGroups || [];

      // Check if user is owner
      if (unit.owner === userId) {
        return { hasAccess: true, reason: null };
      }

      // Check if user is in privileged groups (instructors can view all units)
      const hasInstructorAccess = groups.some((group) =>
        ["Instructors", "Moderators", "Admins"].includes(group),
      );

      if (hasInstructorAccess) {
        return { hasAccess: true, reason: null };
      }

      // For workbook/viewing: Allow authenticated learners to access
      // The backend (Grade creation, Assignment checks) will enforce actual access control
      // This allows students to view units they have assignments for
      return { hasAccess: true, reason: null };
    },
    [],
  );

  // NOTE: Authentication is now handled by centralized AuthContext
  // Update usernameRef when user changes
  React.useEffect(() => {
    if (user?.attributes?.sub) {
      usernameRef.current = user.attributes.sub;
    } else {
      usernameRef.current = null;
    }
  }, [user]);

  // Derive sectionId + assignment availability window from the Assignment
  // record (server-authoritative, not URL).
  React.useEffect(() => {
    if (!id || authLoading || !user) return;

    let cancelled = false;
    const client = getAmplifyClient();
    setAssignmentWindowReady(false);

    async function lookupAssignment() {
      try {
        const { data: assignments } = await client.models.Assignment.list({
          filter: { unitID: { eq: id } },
        });
        if (cancelled) return;
        // Assignments are per section and learners can read every one, so
        // prefer the assignment for a section this learner is in (their
        // section-{id}-learners group). Fall back to any assignment with a
        // sectionID (instructor preview), then any assignment.
        const valid = (assignments || []).filter((a) => a != null);
        const matched =
          pickLearnerAssignment(valid, authSession?.groups) ||
          valid.find((a) => a.sectionID) ||
          valid[0] ||
          null;
        setAssignmentRecord(matched);
        if (matched?.sectionID) {
          setSectionId(matched.sectionID);
        }
      } catch (err) {
        if (!cancelled) {
          setAssignmentRecord(null);
          console.warn(
            "[UnitContext] Failed to look up Assignment for sectionId:",
            err,
          );
        }
      } finally {
        if (!cancelled) setAssignmentWindowReady(true);
      }
    }

    lookupAssignment();
    return () => {
      cancelled = true;
    };
    // Groups key, not the array, so a re-render doesn't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user, authLoading, (authSession?.groups || []).join(",")]);

  // Fetch the Section's late-work policy (section-wide default + per-unit
  // overrides) once sectionId is known — needed to resolve late-submission
  // handling in saveGrade without a per-save network round-trip.
  React.useEffect(() => {
    if (!sectionId) {
      setSectionRecord(undefined);
      return;
    }
    let cancelled = false;
    setSectionRecord(undefined);
    const client = getAmplifyClient();

    async function lookupSection() {
      try {
        const { data } = await client.models.Section.get({ id: sectionId });
        if (!cancelled) setSectionRecord(data || null);
      } catch (err) {
        if (!cancelled) {
          setSectionRecord(null);
          console.warn(
            "[UnitContext] Failed to look up Section for late policy:",
            err,
          );
        }
      }
    }

    lookupSection();
    return () => {
      cancelled = true;
    };
  }, [sectionId]);

  // Exercises grade in the browser first by the same rules as the server
  // (utils/grading); this is the unit they grade against.
  React.useEffect(() => {
    if (!id || !state.unit?.data) return undefined;
    return registerUnitGradingData(id, {
      contents: [state.unit.data],
      words: state.dictionary || {},
      questions: state.questionBank || {},
      files: state.files || {},
    });
  }, [id, state.unit?.data, state.dictionary, state.questionBank, state.files]);

  const verifyAccuracy = React.useCallback(
    (data) => computeUnitAccuracy(data),
    [],
  );

  /** Resolves once the existing grades have loaded, or after `timeoutMs`. */
  const waitForGradesLoaded = React.useCallback((timeoutMs = 15000) => {
    if (gradesLoadedRef.current) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        gradesLoadedWaitersRef.current = gradesLoadedWaitersRef.current.filter((w) => w !== done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      gradesLoadedWaitersRef.current.push(done);
    });
  }, []);

  // Callers may still pass the old (accuracy, complete, ...) arguments; the
  // backend decides those now, so they are ignored.
  const createGrade = React.useCallback(
    async () => {
      if (gradeCreationRef.current) return gradeCreationRef.current;
      const create = async () => {
        // An answer given while the learner's grades are still loading must
        // go to their unfinished attempt, not start a second one.
        await waitForGradesLoaded();
        const existing = gradeStateRef.current;
        if (existing?.id && !existing.complete) {
          return existing;
        }
        // Ensure we have authentication before creating grade
        // Check both the ref (for production) and direct user (for tests where useEffect may not have run)
        const currentUsername = usernameRef.current || user?.attributes?.sub;
        if (!currentUsername) {
          throw new Error("User not authenticated - cannot create grade");
        }

        // The backend sets the owner, section, instructor group and unit
        // version; scores start empty and are decided from verified answers.
        const { grade: newGrade } = await runGradeAction("startGrade", {
          unitId: id,
          sectionId: sectionId || undefined,
          // getStudentSubmissionUrl(s) only signs files under
          // private/{identityId}/, so the grade has to record it.
          identityId: authSession?.identityId || undefined,
        });
        if (!newGrade?.id) {
          throw new Error("Failed to create grade");
        }
        gradeStateRef.current = newGrade;
        pendingGradeIdRef.current = newGrade.id;
        dispatch({ type: actionTypes.SET_GRADE, payload: newGrade });
        // A new attempt starts from zero, not from the last one's count.
        dispatch({ type: actionTypes.SET_FINISHED_QUESTIONS, payload: 0 });
        noteGradeProgressRef.current?.(newGrade);

        trackWorkbookStarted(id, sectionId || undefined);

        // Submission XP is paid when the server marks the grade complete
        // (runCompletionEffects), so the late policy applies to it.
        return newGrade;
      };
      const pending = create();
      gradeCreationRef.current = pending;
      try {
        return await pending;
      } finally {
        if (gradeCreationRef.current === pending)
          gradeCreationRef.current = null;
      }
    },
    [id, sectionId, user, authSession?.identityId, waitForGradesLoaded],
  );

  /**
   * Has the server summarize the completed grade (GPT-4o-mini) from what it
   * stored, then saves the signed summary as Grade.feedback.
   */
  const summarizeGradeFeedback = React.useCallback(async (_gradeData, gradeId) => {
    let summary;
    try {
      summary = await summarizeGradeForSave({ gradeId });
    } catch (err) {
      console.error("[unitContext] summarizeFeedback failed:", err?.message);
      return;
    }
    if (!summary) {
      console.error("[unitContext] summarizeFeedback returned empty");
      return;
    }
    await runGradeAction("saveSummary", {
      gradeId,
      feedback: summary.feedback,
      token: summary.token,
    });
  }, []);

  /**
   * Shows a grade gradeAction returned (or a subscription delivered) unless a
   * newer version of the same grade is already showing.
   */
  const applyServerGrade = React.useCallback((incoming) => {
    const grade = parseServerGrade(incoming);
    if (!grade) return;
    const current = gradeStateRef.current;
    if (
      current?.id === grade.id &&
      current?._version != null &&
      grade._version != null &&
      grade._version < current._version
    ) {
      return;
    }
    gradeStateRef.current = grade;
    if (pendingGradeIdRef.current === grade.id) pendingGradeIdRef.current = null;
    dispatch({ type: actionTypes.SET_GRADE, payload: grade });
    noteGradeProgressRef.current?.(grade);
  }, []);

  /**
   * Saves block display state. Scores are not saved from here: the backend
   * decides accuracy and completion from verified answers and returns the
   * grade, which replaces the provisional one shown meanwhile.
   */
  const saveGradeData = React.useCallback(
    async (changes) => {
      const currentGrade = gradeStateRef.current;
      const data = { ...(currentGrade?.data || {}), ...changes };

      // Provisional view (this device's own estimate) until the server answers.
      let _finishedQuestions = 0;
      Object.values(data).forEach((block) => {
        if (block?.complete === true) _finishedQuestions++;
      });
      const provisionalComplete =
        rubricLength > 0 && _finishedQuestions === rubricLength;
      if (currentGrade?.id) {
        const optimisticGrade = {
          ...currentGrade,
          data,
          accuracy: provisionalComplete ? verifyAccuracy(data) : currentGrade.accuracy,
          provisional: true,
        };
        gradeStateRef.current = optimisticGrade;
        dispatch({ type: actionTypes.SET_GRADE, payload: optimisticGrade });
      }

      dispatch({
        type: actionTypes.SET_FINISHED_QUESTIONS,
        payload: _finishedQuestions,
      });

      // Sync block-level updates to Yjs for real-time collaboration with tutors
      if (changes && workbookCollaborationRef.current?.provider) {
        Object.entries(changes).forEach(([blockId, blockData]) => {
          workbookCollaborationRef.current.updateBlock(blockId, blockData);
        });
      }

      try {
        let gradeId = currentGrade?.id;
        if (!gradeId) {
          const newGrade = await createGrade();
          gradeId = newGrade?.id;
          if (!gradeId) return;
          // createGrade may return the attempt that was still loading; keep
          // the answers it already has.
          gradeStateRef.current = {
            ...newGrade,
            data: { ...(newGrade.data || {}), ...changes },
            provisional: true,
          };
          dispatch({ type: actionTypes.SET_GRADE, payload: gradeStateRef.current });
        }

        await saveGradeOfflineAware(
          {
            gradeId,
            unitId: state.unit?.id || "",
            sectionId,
            data: changes,
            complete: provisionalComplete,
            version: gradeStateRef.current?._version,
          },
          async (params) => {
            const result = await runGradeAction("saveBlockState", {
              gradeId: params.gradeId,
              state: params.data,
            });
            if (result.grade) applyServerGrade(result.grade);
          },
        );

        // Moderate async — backend fetches _version and writes to Grade.moderation
        moderateContent(data, {
          modelName: "Grade",
          recordId: gradeId,
          sectionId,
          ownerId: user?.attributes?.sub,
        }).then((result) => {
          if (result.flagged) {
            console.warn(
              "[UnitContext] Student submission flagged by moderation, saving for instructor review",
              {
                categories: result.categories,
                username: user?.attributes?.sub,
              },
            );
          }
        });
      } catch (error) {
        console.error("Error saving grade:", error);

        // If it's an authentication error, try to refresh auth
        if (
          error.message?.includes("auth") ||
          error.message?.includes("Auth")
        ) {
          try {
            await fetchCurrentUsername();
          } catch (authError) {
            console.error("Failed to refresh authentication:", authError);
          }
        }

        // Re-throw to let calling code handle it
        throw error;
      }
    },
    [
      sectionId,
      user?.attributes?.sub,
      state.unit?.id,
      rubricLength,
      createGrade,
      verifyAccuracy,
      applyServerGrade,
    ],
  );

  /**
   * Rewards and follow-ups for a grade the server just marked complete
   * (XP, badges, streak, personal best, AI summary, skills, learning memory).
   * The server reads the grade's own accuracy and late policy for rewards.
   */
  const completedGradeIdsRef = useRef(new Set());
  const incompleteGradeIdsRef = useRef(new Set());
  const runCompletionEffects = React.useCallback(
    (completedGrade) => {
      const gradeId = completedGrade?.id;
      if (!gradeId || completedGradeIdsRef.current.has(gradeId)) return;
      completedGradeIdsRef.current.add(gradeId);
      const data = completedGrade.data || {};
      const unitAccuracy = completedGrade.accuracy ?? 0;

      trackGradeSubmitted(id, gradeId, unitAccuracy, {
        sectionId: sectionId || undefined,
      });
      const currentUsername = usernameRef.current || user?.attributes?.sub;
      if (!currentUsername) {
        if (!timeLimitSeconds) {
          dispatch({ type: actionTypes.SET_SHOW_UNIT_COMPLETE, payload: true });
        }
        return;
      }

      // Submission XP (with the late policy), badges, streak and personal
      // best. Timed units get these too, without the completion screen.
      (async () => {
        try {
          const result = await recordGradeCompletion(
            currentUsername,
            id,
            unitAccuracy,
            gradeId,
            undefined,
            sectionId || undefined,
          );
          if (result?.personalBest?.isNewBest) {
            dispatch({
              type: actionTypes.SET_PERSONAL_BEST_RESULT,
              payload: result.personalBest,
            });
          }
        } catch (err) {
          console.error(
            "[unitContext] recordGradeCompletion failed:",
            err?.message,
          );
        }
      })();
      if (timeLimitSeconds) return;

      dispatch({ type: actionTypes.SET_SHOW_UNIT_COMPLETE, payload: true });
      summarizeGradeFeedback(data, gradeId).catch((err) =>
        console.error("[unitContext] summarizeGradeFeedback error:", err),
      );

      const client = getAmplifyClient();
      client.mutations
        .evaluateSkillsForUnit({
          studentId: currentUsername,
          unitId: id,
          sectionID: sectionId || undefined,
        })
        .catch((err) => console.warn("[unitContext] Skill evaluation:", err));

      const weakAreas = [];
      const strongAreas = [];
      Object.entries(data).forEach(([blockKey, blockData]) => {
        if (blockData?.complete && blockData?.accuracy != null) {
          // Compared as a percentage, so the fraction blocks record
          // has to be converted first.
          const acc = blockAccuracyFraction(blockData.accuracy) * 100;
          const label = blockKey.slice(0, 60);
          if (acc < 70) weakAreas.push(label);
          else if (acc >= 90) strongAreas.push(label);
        }
      });
      updateLearningMemory(
        currentUsername,
        id,
        unitAccuracy,
        weakAreas,
        strongAreas,
        // sectionID also updates the student's section memory, which
        // the section's instructors see on the student page.
        { sourceType: "workbook", sectionID: sectionId || undefined },
      ).catch((err) =>
        console.error("[unitContext] updateLearningMemory error:", err),
      );
    },
    [id, sectionId, timeLimitSeconds, user?.attributes?.sub, summarizeGradeFeedback],
  );

  // A grade counts as newly completed when a server-decided record seen
  // incomplete in this session (created here, saved, or delivered by the
  // subscription) comes back complete. Provisional copies never count.
  const noteGradeProgress = React.useCallback(
    (grade) => {
      if (!grade?.id || grade.provisional) return;
      if (grade.complete === true) {
        if (incompleteGradeIdsRef.current.delete(grade.id)) runCompletionEffects(grade);
      } else {
        incompleteGradeIdsRef.current.add(grade.id);
      }
    },
    [runCompletionEffects],
  );
  noteGradeProgressRef.current = noteGradeProgress;

  React.useEffect(() => {
    noteGradeProgress(state.grade);
  }, [state.grade, noteGradeProgress]);

  const saveGrade = React.useCallback(
    (data) => {
      // Serialize block saves so a slower write cannot overwrite newer answers.
      const save = () => saveGradeData(data);
      const pending = gradeSaveQueueRef.current.then(save, save);
      gradeSaveQueueRef.current = pending;
      return pending;
    },
    [saveGradeData],
  );

  React.useEffect(() => {
    // Wait for auth to be ready
    if (authLoading || !user) {
      return;
    }

    // Validate required fields before subscribing
    if (!id) {
      return;
    }

    const username = user.attributes.sub;

    // Validate username
    if (!username) {
      console.warn(
        "[UnitContext] No username available, skipping Grade subscription",
      );
      return;
    }

    const client = getAmplifyClient();
    let cancelled = false;
    gradesLoadedRef.current = false;
    gradeVersionMapRef.current = {};

    function processGrades(validItems) {
      // Filter client-side
      const byNewest = (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      const incompleteGrades = validItems
        .filter((grade) => !grade.complete)
        .sort(byNewest);
      const completedGrades = validItems.filter((grade) => grade.complete);

      // Keep completed answers mounted. Clearing the grade here makes exercise
      // effects treat the same feedback as a new submission.
      const previousGrade = gradeStateRef.current;
      const observedGrade = validItems.find(
        (grade) => grade.id === previousGrade?.id,
      );
      if (validItems.some((grade) => grade.id === pendingGradeIdRef.current)) {
        pendingGradeIdRef.current = null;
      }
      let currentGrade = selectedGradeId
        ? validItems.find((grade) => grade.id === selectedGradeId)
        : (pendingGradeIdRef.current === previousGrade?.id
            ? previousGrade
            : null) ||
          observedGrade ||
          incompleteGrades[0] ||
          [...completedGrades].sort(byNewest)[0];

      // Parse grade.data from JSON string to object so all consumers get an object
      if (currentGrade?.data && typeof currentGrade.data === "string") {
        try {
          currentGrade = {
            ...currentGrade,
            data: JSON.parse(currentGrade.data),
          };
        } catch (e) {
          console.error("[UnitContext] Failed to parse grade.data:", e);
          currentGrade.data = {};
        }
      }

      const previousVersion =
        previousGrade?.id === currentGrade?.id ? previousGrade?._version : null;
      const incomingVersion = currentGrade?._version;
      if (
        previousVersion != null &&
        incomingVersion != null &&
        incomingVersion <= previousVersion
      ) {
        currentGrade = previousGrade;
      }
      if (
        previousGrade?.id === currentGrade?.id &&
        previousGrade?.complete &&
        !currentGrade?.complete
      ) {
        currentGrade = previousGrade;
      }
      gradeStateRef.current = currentGrade;

      // If there are completed grades but no current incomplete grade,
      // show the completion screen (persists across navigation)
      const showComplete = !selectedGradeId && currentGrade?.complete === true;

      // Calculate finished questions from the current grade data
      let _finishedQuestions = 0;
      if (currentGrade?.data) {
        const gradeData = currentGrade.data;
        Object.entries(gradeData).forEach(([key, value]) => {
          if (value?.complete === true) {
            _finishedQuestions++;
          }
        });
      }

      // Handle recent grades (top 5 completed, sorted by accuracy then date)
      const sortedCompletedGrades = rankRecentGrades(completedGrades);

      dispatch({
        type: actionTypes.GRADE_SUBSCRIPTION_UPDATE,
        payload: {
          grade: currentGrade,
          username,
          showUnitComplete: showComplete,
          finishedQuestions: _finishedQuestions,
          recentGrades: sortedCompletedGrades,
        },
      });
    }

    function handleGradeError(label, error) {
      const errorMessage =
        error?.error?.errors?.[0]?.message || error?.message || "";
      if (errorMessage.includes("DuplicatedOperationError")) {
        console.warn(
          `[UnitContext] ${label}: transient DuplicatedOperationError (safe to ignore)`,
        );
        return;
      }
      if (
        errorMessage.includes("exceeds maximum value limit") ||
        errorMessage.includes("operator `in`")
      ) {
        console.warn(
          "[UnitContext] Subscription filter limit exceeded, using client-side filtering only",
        );
        return;
      }
      console.error(`[UnitContext] ${label} error:`, error);
    }

    // Single observeQuery replaces list() + 3 manual subscriptions
    // observeQuery handles create/update/delete internally with built-in dedup.
    // For a learner in 5 or more groups AppSync refuses Grade's live updates
    // (too many filter combinations); the grades are then re-listed instead.
    const gradeQuery = { filter: { unitID: { eq: id } } };
    const subscription = observeQueryWithPolling(client.models.Grade, gradeQuery, {
      next: (items, { isSynced }) => {
        if (cancelled) return;
        const validItems = (items || []).filter(
          (item) => item != null && item.id != null,
        );
        if (
          selectedGradeId &&
          isSynced === false &&
          !validItems.some((item) => item.id === selectedGradeId)
        ) {
          return;
        }
        const markLoaded = () => {
          // Mocks may leave isSynced out; only false means more is coming.
          if (isSynced === false || gradesLoadedRef.current) return;
          gradesLoadedRef.current = true;
          gradesLoadedWaitersRef.current.slice().forEach((resolve) => resolve());
        };

        // Version map guard: skip dispatch if no item has a newer _version
        const hasChanges = validItems.some((item) => {
          const tracked = gradeVersionMapRef.current[item.id];
          return tracked == null || item._version > tracked;
        });

        if (
          !hasChanges &&
          validItems.length ===
            Object.keys(gradeVersionMapRef.current).length &&
          validItems.length > 0
        ) {
          markLoaded();
          return;
        }

        // Update version map
        gradeVersionMapRef.current = {};
        validItems.forEach((item) => {
          gradeVersionMapRef.current[item.id] = item._version;
        });

        processGrades(validItems);
        markLoaded();
      },
      error: (error) => {
        handleGradeError("Grade observeQuery", error);
        if (selectedGradeId) {
          dispatch({ type: actionTypes.SET_GRADE, payload: null });
        }
        // Nothing more is coming; don't hold up a new attempt.
        gradesLoadedRef.current = true;
        gradesLoadedWaitersRef.current.slice().forEach((resolve) => resolve());
      },
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      gradesLoadedRef.current = true;
      gradesLoadedWaitersRef.current.slice().forEach((resolve) => resolve());
    };
  }, [id, user, authLoading, selectedGradeId]);

  // ============================================================================
  // Practice Sessions subscription + CRUD
  // ============================================================================

  React.useEffect(() => {
    if (authLoading || !user || !id) return;

    const client = getAmplifyClient();
    let cancelled = false;

    function handleError(label, error) {
      const msg =
        error?.message || error?.error?.errors?.[0]?.message || String(error);
      if (msg.includes("DuplicatedOperationError")) {
        console.warn(
          `[UnitContext] ${label}: transient DuplicatedOperationError (safe to ignore)`,
        );
        return;
      }
      if (msg.includes("exceeds maximum value limit")) {
        console.warn(
          "[UnitContext] PracticeSession subscription filter limit — using client filtering",
        );
        return;
      }
      console.error(`[UnitContext] ${label} error:`, msg);
    }

    // Single observeQuery replaces list() + 3 manual subscriptions
    // Exclude heavy fields: generatedContent, data (loaded on-demand)
    const subscription = client.models.PracticeSession.observeQuery({
      filter: { unitID: { eq: id } },
      selectionSet: [
        "id",
        "unitID",
        "drillType",
        "accuracy",
        "blockCount",
        "blocksCompleted",
        "complete",
        "xpAwarded",
        "sourcesEnabled.*",
        "coverageSnapshot.*",
        "collaborative",
        "roomCode",
        "maxParticipants",
        "insightStudentId",
        "weakAreas.*",
        "strongAreas.*",
        "sourcesUsedList.*",
        "blockBreakdown.*",
        "insightTimestamp",
        "_version",
        "_lastChangedAt",
        "_deleted",
        "createdAt",
        "updatedAt",
      ],
    }).subscribe({
      next: ({ items }) => {
        if (cancelled) return;
        const validItems = (items || []).filter(
          (s) => s != null && s.id != null,
        );

        // Version map guard: skip if no item has a newer _version
        const hasChanges = validItems.some((item) => {
          const tracked = practiceSessionVersionMapRef.current[item.id];
          return tracked == null || item._version > tracked;
        });

        if (
          !hasChanges &&
          Object.keys(practiceSessionVersionMapRef.current).length > 0
        ) {
          return;
        }

        // Update version map
        practiceSessionVersionMapRef.current = {};
        validItems.forEach((item) => {
          practiceSessionVersionMapRef.current[item.id] = item._version;
        });

        dispatch({
          type: actionTypes.SET_PRACTICE_SESSIONS,
          payload: validItems,
        });
      },
      error: (error) => handleError("PracticeSession observeQuery", error),
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [id, user, authLoading]);

  const createPracticeSession = React.useCallback(
    async (data) => {
      const client = getAmplifyClient();
      const { data: record, errors } =
        await client.models.PracticeSession.create({
          unitID: id,
          // The learner's section for this unit, when known.
          ...(sectionId ? { sectionID: sectionId } : {}),
          ...data,
        });
      if (errors?.length)
        console.error("[UnitContext] createPracticeSession errors:", errors);
      return record;
    },
    [id, sectionId],
  );

  const updatePracticeSession = React.useCallback(
    async (sessionId, updates) => {
      const client = getAmplifyClient();
      const { data: record, errors } =
        await client.models.PracticeSession.update({
          id: sessionId,
          ...updates,
        });
      if (errors?.length)
        console.error("[UnitContext] updatePracticeSession errors:", errors);
      return record;
    },
    [],
  );

  // Read inside the unit subscription effect without re-subscribing when groups refresh.
  const loadsDraftContentRef = React.useRef(false);
  loadsDraftContentRef.current =
    !!authSession?.groups?.includes("Instructors") ||
    !!authSession?.groups?.includes("Admins");

  React.useEffect(() => {
    console.log("[UnitContext] useEffect triggered", {
      id,
      authLoading,
      hasUser: !!user,
      userSub: user?.attributes?.sub,
    });
    // Wait for auth to be ready before fetching unit data
    if (authLoading || !user) {
      console.log("[UnitContext] Waiting for auth...", {
        authLoading,
        hasUser: !!user,
      });
      return;
    }

    if (!id) {
      console.log("[UnitContext] No unit id provided");
      return;
    }

    // ── Offline fallback: load from IndexedDB if offline ──────────────
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      console.log("[UnitContext] Offline — loading unit from IndexedDB cache");
      (async () => {
        try {
          const {
            getCachedUnit,
            getCachedWordsForUnit,
            getCachedQuestionsForUnit,
            getCachedFilesForUnit,
            getCachedGrade,
          } = await import("../offline/OfflineDataStore");
          const cachedUnit = await getCachedUnit(id);
          if (cachedUnit) {
            const unitData =
              typeof cachedUnit.data === "string"
                ? JSON.parse(cachedUnit.data)
                : cachedUnit.data;
            const blocks = unitData?.root?.children || [];
            const _rubric = gradedBlockKeys(blocks);
            const cachedWords = await getCachedWordsForUnit(id);
            const cachedQuestions = await getCachedQuestionsForUnit(id);
            const cachedFiles = await getCachedFilesForUnit(id);
            const _dictionary = {};
            cachedWords.forEach((w) => {
              _dictionary[w.id] = w;
            });
            const _questionBank = {};
            cachedQuestions.forEach((q) => {
              _questionBank[q.id] = q;
            });
            const _files = {};
            cachedFiles.forEach((f) => {
              _files[f.id] = f;
            });
            unitRef.current = {
              ...cachedUnit,
              data: unitData,
              _version: cachedUnit.version,
            };
            dispatch({
              type: actionTypes.UNIT_LOADED,
              payload: {
                unit: unitRef.current,
                dictionary: _dictionary,
                questionBank: _questionBank,
                files: _files,
                rubric: _rubric,
              },
            });
            editorStateRef.current = unitData;
            versionRef.current = cachedUnit.version;
            console.log("[UnitContext] Loaded unit from offline cache");
          }
        } catch (err) {
          console.warn("[UnitContext] Offline cache load failed:", err);
        }
      })();
      // When we come back online, re-subscribe
      const handleOnline = () => {
        console.log(
          "[UnitContext] Back online — will re-run subscription effect",
        );
      };
      window.addEventListener("online", handleOnline, { once: true });
      return () => window.removeEventListener("online", handleOnline);
    }
    // ── End offline fallback ──────────────────────────────────────────

    console.log("[UnitContext] Fetching unit data for id:", id);
    setUnitLoadError(null);
    const client = getAmplifyClient();
    const subscriptions = [];
    let cancelled = false;
    let loadSequence = 0;
    let refreshSequence = 0;

    // Helper to load a unit record and all its relations
    async function loadUnit(unitRecord) {
      const sequence = ++loadSequence;
      if (!unitRecord || (selectedGradeId && unitRecord.id !== id)) {
        setUnitLoadError(new Error("Unit is unavailable"));
        dispatch({ type: actionTypes.SET_UNIT, payload: {} });
        dispatch({ type: actionTypes.SET_PERMISSION_ERROR, payload: null });
        return;
      }

      // Permission checking is handled by individual pages (editor vs workbook)
      dispatch({ type: actionTypes.SET_PERMISSION_ERROR, payload: null });

      // Only process if incoming version is greater than what we're tracking
      if (
        unitRecord?._version != null &&
        !(unitRecord._version > versionRef.current)
      ) {
        return;
      }

      let contentLoaded = unitRecord.data != null;
      // Detect contentVersion change — fetch content from S3
      const prevContentVersion = unitRef.current?.contentVersion || 0;
      if (
        unitRecord.identityId &&
        (unitRecord.contentVersion || 0) > prevContentVersion
      ) {
        const variant = loadsDraftContentRef.current ? "draft" : "published";
        const s3Content = await loadContent(
          unitRecord.identityId,
          unitRecord.id,
          variant,
        );
        if (s3Content) {
          unitRecord = { ...unitRecord, data: s3Content };
          contentLoaded = true;
        }
      }
      if (!contentLoaded && unitRef.current?.id === unitRecord.id) {
        unitRecord = { ...unitRecord, data: unitRef.current.data };
      }

      const _files = {};
      const _dictionary = {};
      const _questionBank = {};
      const _playlistUrls = {};

      const linkFilter = {
        unitID: { eq: id },
        deletedAt: { attributeExists: false },
      };
      // Filtered list pages can be empty while still carrying a nextToken.
      const [_unitWords, _unitFiles, _unitQuestions] = await Promise.all([
        collectAll(
          (nextToken) => client.models.UnitWord.list({
            filter: linkFilter, nextToken, selectionSet: ["wordID"],
          }),
          "load unit words",
        ),
        collectAll(
          (nextToken) => client.models.UnitFile.list({
            filter: linkFilter, nextToken, selectionSet: ["fileID"],
          }),
          "load unit files",
        ),
        collectAll(
          (nextToken) => client.models.QuestionUnit.list({
            filter: linkFilter, nextToken, selectionSet: ["questionID"],
          }),
          "load unit questions",
        ),
      ]);

      // Fetch full Word objects
      const _unitWordsWork = (_unitWords || [])
        .map(async (uw) => {
          if (uw.wordID) {
            const { data } = await client.models.Word.get({ id: uw.wordID });
            return data;
          }
          return null;
        });

      // Fetch full File objects
      const _unitFilesWork = (_unitFiles || [])
        .map(async (uf) => {
          if (uf.fileID) {
            const { data } = await client.models.File.get({ id: uf.fileID });
            return data;
          }
          return null;
        });

      // Fetch full Question objects
      const _unitQuestionsWork = (_unitQuestions || [])
        .map(async (uq) => {
          if (uq.questionID) {
            const { data } = await client.models.Question.get({
              id: uq.questionID,
            });
            return data;
          }
          return null;
        });

      const _words = await Promise.allSettled(_unitWordsWork);
      const _unitsFiles = await Promise.allSettled(_unitFilesWork);
      const _questions = await Promise.allSettled(_unitQuestionsWork);

      _words.forEach((w) => {
        if (w.status === "fulfilled" && w.value) {
          const _w = w.value;
          _dictionary[_w.id] = _w;
        }
      });

      _unitsFiles.forEach((f) => {
        if (f.status === "fulfilled" && f.value) {
          const _f = f.value;
          _files[_f.id] = _f;
        }
      });

      _questions.forEach((q) => {
        if (q.status === "fulfilled" && q.value) {
          const _q = q.value;
          _questionBank[_q.id] = _q;
        }
      });

      // Parse unit data (Gen2 stores JSON as string)
      const unitData =
        typeof unitRecord?.data === "string"
          ? JSON.parse(unitRecord.data)
          : unitRecord?.data;

      const blocks = unitData?.root?.children || [];
      const _rubric = gradedBlockKeys(blocks);

      if (cancelled || sequence !== loadSequence) return;

      // Update all state - _version check ensures data has changed
      setUnitLoadError(null);
      unitRef.current = unitRecord;
      dispatch({
        type: actionTypes.UNIT_LOADED,
        payload: {
          unit: unitRecord,
          dictionary: _dictionary,
          files: _files,
          playlistUrls: _playlistUrls,
          questionBank: _questionBank,
          rubric: _rubric,
        },
      });

      if (contentLoaded) editorStateRef.current = unitData;
      versionRef.current = unitRecord?._version;
    }

    function handleSubscriptionError(label, error) {
      const msg =
        error?.message ||
        error?.error?.errors?.[0]?.message ||
        JSON.stringify(error);
      if (msg.includes("DuplicatedOperationError")) {
        console.warn(
          `[UnitContext] ${label}: transient DuplicatedOperationError (safe to ignore)`,
        );
        return;
      }
      console.error(`[UnitContext] ${label} error:`, error);
    }

    // Initial fetch: single get() instead of observeQuery() table scan
    async function fetchUnit() {
      try {
        const { data: fetchedUnit, errors } = await client.models.Unit.get({
          id,
        });
        if (cancelled) return;
        let unitRecord = fetchedUnit;
        // Another teacher's unit comes back with only its owner field
        // readable and "Not Authorized" errors for the rest.
        const unreadable =
          !unitRecord ||
          (errors || []).some((error) =>
            /not authorized/i.test(error?.message || ""),
          );
        if (unreadable) {
          // Co-authors can't read the owner's unit directly; ask the server,
          // which checks their grant.
          const shared = await getSharedUnit(id).catch(() => null);
          if (cancelled) return;
          if (shared?.success && shared.data) {
            unitRecord = shared.data;
          } else if (errors?.length) {
            console.error("[UnitContext] Unit.get errors:", errors);
          }
        }
        await loadUnit(unitRecord);
      } catch (error) {
        console.error("[UnitContext] Unit.get error:", error);
        if (!cancelled) setUnitLoadError(error);
      }

      if (cancelled) return;

      // Subscribe to updates for this specific unit
      const updateSub = client.models.Unit.onUpdate({
        filter: { id: { eq: id } },
      }).subscribe({
        next: async (response) => {
          if (!response?.id || cancelled) return;
          // Skip if unit was soft-deleted
          if (response.deletedAt != null) return;
          console.log(
            "[UnitContext] Unit updated via subscription, _version:",
            response._version,
          );
          // Backend mutations may select only their changed fields.
          const refresh = ++refreshSequence;
          try {
            const { data: updatedUnit, errors } = await client.models.Unit.get({ id });
            if (errors?.length) {
              handleSubscriptionError("Unit refresh", { errors });
              return;
            }
            if (!updatedUnit) {
              handleSubscriptionError("Unit refresh", new Error(`Unit ${id} was not found during refresh`));
              return;
            }
            if (!cancelled && refresh === refreshSequence && updatedUnit.deletedAt == null) {
              // In the editor the live document already is the draft: a
              // projection-only update would reload it from S3 and re-render
              // every block (the view jumped to the top) for nothing.
              if (
                loadsDraftContentRef.current &&
                isProjectionOnlyChange(unitRef.current, updatedUnit)
              ) {
                unitRef.current = {
                  ...unitRef.current,
                  contentVersion: updatedUnit.contentVersion,
                  draftContentHash: updatedUnit.draftContentHash,
                  updatedAt: updatedUnit.updatedAt,
                };
                return;
              }
              await loadUnit(updatedUnit);
            }
          } catch (error) {
            handleSubscriptionError("Unit refresh", error);
          }
        },
        error: (error) => handleSubscriptionError("Unit onUpdate", error),
      });
      subscriptions.push(updateSub);
    }

    fetchUnit();

    return () => {
      cancelled = true;
      subscriptions.forEach((sub) => sub?.unsubscribe());
    };
  }, [id, user, authLoading, selectedGradeId]);

  // Helpers to track concurrent saves and show spinner only while at least one is in-flight
  const beginSaving = React.useCallback(() => {
    savingCountRef.current += 1;
    dispatch({ type: actionTypes.SET_IS_SAVING, payload: true });
  }, []);
  const endSaving = React.useCallback(() => {
    savingCountRef.current = Math.max(0, savingCountRef.current - 1);
    if (savingCountRef.current === 0)
      dispatch({ type: actionTypes.SET_IS_SAVING, payload: false });
  }, []);

  const saveEditorContent = React.useCallback(
    async (editorContent) => {
      const currentUnit = unitRef.current;

      // Guard: Don't save if unit is not loaded or is invalid
      if (!currentUnit || !currentUnit.id) {
        console.warn("[saveEditorContent] Cannot save - unit not loaded yet");
        return;
      }

      let _editorContent = editorContent
        ? editorContent
        : editorRef.current?.getEditorState().toJSON() ?? editorStateRef.current;

      // Guard: Don't save null/undefined content — prevents storing "null" string in DB
      if (_editorContent == null) {
        console.warn(
          "[saveEditorContent] Cannot save - no editor content available",
        );
        return;
      }

      const newContent =
        typeof _editorContent === "string"
          ? _editorContent
          : JSON.stringify(_editorContent);

      beginSaving();
      // Optimistic version bump — blocks subscription echo from re-rendering
      const predictedNextVersion = currentUnit._version + 1;
      versionRef.current = predictedNextVersion;

      try {
        // 1. Upload content to S3 (private — owner only)
        await saveDraftContent(
          currentUnit.identityId,
          currentUnit.id,
          newContent,
        );

        // 2. Bump contentVersion in DynamoDB (no content payload)
        const nextContentVersion = (currentUnit.contentVersion || 0) + 1;
        const client = getAmplifyClient();
        const { data: savedUnit, errors } = await client.models.Unit.update({
          id: currentUnit.id,
          contentVersion: nextContentVersion,
          _version: currentUnit._version,
        });
        if (errors?.length) {
          console.error("[saveEditorContent] Save returned errors:", errors);
          // Rollback optimistic version on error
          versionRef.current = currentUnit._version;
        } else if (savedUnit) {
          // Confirm with actual version from server
          unitRef.current = {
            ...unitRef.current,
            data: _editorContent,
            _version: savedUnit._version,
            contentVersion: nextContentVersion,
          };
          editorStateRef.current = typeof _editorContent === "string"
            ? JSON.parse(_editorContent) : _editorContent;
          versionRef.current = savedUnit._version;
        }

        // Moderate async — backend fetches _version and writes to Unit.moderation
        moderateContent(newContent, {
          modelName: "Unit",
          recordId: currentUnit.id,
          sectionId,
          ownerId: user?.attributes?.sub,
        }).then((result) => {
          if (result.flagged) {
            console.warn(
              "[UnitContext] Content flagged by moderation, saved for instructor review",
              {
                categories: result.categories,
              },
            );
          }
        });
      } catch (errors) {
        console.error("[saveEditorContent] Save failed:", errors);
        // Rollback optimistic version on exception
        versionRef.current = currentUnit._version;
      } finally {
        endSaving();
      }
    },
    [sectionId, user?.attributes?.sub, beginSaving, endSaving],
  );

  const handleDelete = React.useCallback(async () => {
    /**
     * Moves the unit to the Recycle Bin, where it can be restored.
     * It is called from the Editor component.
     * It is passed to the Editor component through the unit context, and
     * rejects if the unit could not be deleted.
     */
    await softDelete("Unit", unitRef.current.id);
    router.push(`/units`);
  }, [router, softDelete]);

  const saveDescription = React.useCallback(
    async (description) => {
      const currentUnit = unitRef.current;
      beginSaving();
      // Optimistic version bump
      const predictedNextVersion = currentUnit._version + 1;
      versionRef.current = predictedNextVersion;

      try {
        const client = getAmplifyClient();
        const { data: savedUnit, errors } = await client.models.Unit.update({
          id: currentUnit.id,
          description: description,
          _version: currentUnit._version,
        });
        if (errors?.length) {
          console.error("[saveDescription] Update returned errors:", errors);
          versionRef.current = currentUnit._version;
        } else if (savedUnit) {
          unitRef.current = {
            ...unitRef.current,
            description,
            _version: savedUnit._version,
          };
          versionRef.current = savedUnit._version;
          dispatch({ type: actionTypes.SET_UNIT, payload: unitRef.current });
        }
      } catch (errors) {
        console.error(errors);
        versionRef.current = currentUnit._version;
      } finally {
        endSaving();
      }
    },
    [beginSaving, endSaving],
  );

  const saveName = React.useCallback(
    async (name) => {
      const currentUnit = unitRef.current;
      beginSaving();
      // Optimistic version bump
      const predictedNextVersion = currentUnit._version + 1;
      versionRef.current = predictedNextVersion;

      try {
        const client = getAmplifyClient();
        const { data: savedUnit, errors } = await client.models.Unit.update({
          id: currentUnit.id,
          name: name,
          _version: currentUnit._version,
        });
        if (errors?.length) {
          console.error("[saveName] Update returned errors:", errors);
          versionRef.current = currentUnit._version;
        } else if (savedUnit) {
          unitRef.current = {
            ...unitRef.current,
            name,
            _version: savedUnit._version,
          };
          versionRef.current = savedUnit._version;
          dispatch({ type: actionTypes.SET_UNIT, payload: unitRef.current });
        }
      } catch (errors) {
        console.error(errors);
        versionRef.current = currentUnit._version;
      } finally {
        endSaving();
      }
    },
    [beginSaving, endSaving],
  );

  const handleBeforeUnload = React.useCallback(
    async (event) => {
      // If content is different then save it
      const currentUnit = unitRef.current;
      const content = JSON.stringify(editorStateRef.current);
      const unitData = JSON.stringify(currentUnit?.data);

      console.log("unitData", unitData);
      if (content === unitData) {
        event.returnValue = null;
        console.log("content === unitData", content);
        console.log("!!!+=======", unitData);
      } else {
        console.log("content !== unitContent", content);
        console.log("!!!+=======", unitData);
        event.preventDefault();
        await saveEditorContent();
      }
    },
    [saveEditorContent],
  );

  const handleStatusChange = React.useCallback(async (status) => {
    const currentUnit = unitRef.current;
    const currentName = currentUnit?.name;
    const currentDescription = currentUnit?.description;

    if (status === "PUBLISHED") {
      // check if the unit has a name and description
      if (!currentName || !currentDescription) {
        alert(
          "Please add a name and description to your unit before publishing.",
        );
        return false;
      }
    }

    // Capture editor thumbnail before any state changes (must happen while editor is mounted)
    let thumbnailBlob = null;
    if (status === "PUBLISHED") {
      try {
        const { captureEditorThumbnail } =
          await import("@/utils/generateThumbnail");
        thumbnailBlob = await captureEditorThumbnail();
      } catch (err) {
        console.warn("[handleStatusChange] Thumbnail capture failed:", err);
      }
    }

    beginSaving();
    // Optimistic version bump
    const predictedNextVersion = currentUnit._version + 1;
    versionRef.current = predictedNextVersion;

    let client;
    try {
      client = getAmplifyClient();
      let unitForStatusUpdate = currentUnit;

      if (status === "PUBLISHED") {
        const { data: publishData, errors: publishErrors } =
          await client.mutations.publishUnit({ unitId: currentUnit.id });
        // publishUnit returns a.json(), which arrives as a JSON string.
        const publishResult =
          typeof publishData === "string" ? JSON.parse(publishData) : publishData;
        if (publishErrors?.length || !publishResult?.success) {
          throw new Error(
            publishErrors?.map((error) => error.message).join("; ") ||
              "The publish operation did not complete successfully",
          );
        }

        const { data: publishedUnit, errors: getErrors } =
          await client.models.Unit.get({ id: currentUnit.id });
        if (getErrors?.length || !publishedUnit) {
          throw new Error(
            getErrors?.map((error) => error.message).join("; ") ||
              "Could not reload the published unit",
          );
        }
        unitForStatusUpdate = publishedUnit;
        unitRef.current = { ...unitRef.current, ...withoutNulls(publishedUnit) };
        versionRef.current = publishedUnit._version;
      }

      const { data: savedUnit, errors } = await client.models.Unit.update({
        id: currentUnit.id,
        status,
        _version: unitForStatusUpdate._version,
      });
      if (errors?.length || !savedUnit) {
        throw new Error(
          errors?.map((error) => error.message).join("; ") ||
            "Could not update unit status",
        );
      }
      unitRef.current = { ...unitRef.current, ...withoutNulls(savedUnit) };
      versionRef.current = savedUnit._version;

      if (status === "PUBLISHED" && thumbnailBlob) {
        try {
          const { saveThumbnail } =
            await import("@/utils/unitContentStorage");
          const thumbnailKey = await saveThumbnail(
            currentUnit.id,
            thumbnailBlob,
          );
          const { data: freshUnit } = await client.models.Unit.get({
            id: currentUnit.id,
          });
          if (freshUnit) {
            await client.models.Unit.update({
              id: currentUnit.id,
              thumbnail: thumbnailKey,
              _version: freshUnit._version,
            });
            unitRef.current = {
              ...unitRef.current,
              thumbnail: thumbnailKey,
              _version: freshUnit._version + 1,
            };
            versionRef.current = freshUnit._version + 1;
          }
        } catch (err) {
          console.warn(
            "[handleStatusChange] Thumbnail upload failed:",
            err,
          );
        }
      }
      return true;
    } catch (error) {
      console.error("[handleStatusChange] Status change failed:", error);
      if (status === "PUBLISHED" && client) {
        try {
          const { data: freshUnit, errors } = await client.models.Unit.get({
            id: currentUnit.id,
          });
          if (errors?.length) {
            throw new Error(errors.map((item) => item.message).join("; "));
          }
          if (freshUnit) {
            unitRef.current = { ...unitRef.current, ...withoutNulls(freshUnit) };
            versionRef.current = freshUnit._version;
          } else {
            versionRef.current = currentUnit._version;
          }
        } catch (refreshError) {
          console.error(
            "[handleStatusChange] Failed to refresh unit after publish error:",
            refreshError,
          );
          versionRef.current = currentUnit._version;
        }
        alert(error instanceof Error ? error.message : String(error));
      } else {
        versionRef.current = currentUnit._version;
      }
      return false;
    } finally {
      endSaving();
    }
  }, [beginSaving, endSaving]);

  // Create session object for backward compatibility with components expecting session.username
  const session = React.useMemo(
    () => ({
      username: user?.attributes?.sub,
      identityId: authSession?.identityId,
      error: authSession?.error,
    }),
    [user?.attributes?.sub, authSession?.identityId, authSession?.error],
  );

  // Initialize collaborative workbook when feature is enabled and grade exists
  const workbookEnabled = true; // Always enabled - uses mocks in Storybook

  const workbookCollaborationConfig = React.useMemo(() => {
    if (!workbookEnabled || !state.grade?.id) return null;

    return {
      gradeId: state.grade.id,
      user: {
        username: user?.attributes?.sub || "",
        role:
          authSession?.groups?.includes("Instructors") ||
          authSession?.groups?.includes("Moderators") ||
          authSession?.groups?.includes("Admins")
            ? "instructor"
            : "student",
        displayName:
          user?.attributes?.name ||
          user?.attributes?.email?.split("@")[0] ||
          user?.attributes?.sub ||
          "Anonymous",
        color:
          authSession?.groups?.includes("Instructors") ||
          authSession?.groups?.includes("Moderators") ||
          authSession?.groups?.includes("Admins")
            ? "#f59e0b"
            : "#3b82f6",
      },
      initialData: state.grade.data,
      onTutorJoin: (tutor) => {
        console.log(`[UnitContext] Tutor ${tutor.displayName} joined to help!`);
      },
    };
  }, [
    workbookEnabled,
    state.grade,
    user?.attributes,
    authSession?.groups,
  ]);

  // Use the workbook collaboration hook
  const workbookCollaboration = useWorkbookCollaboration(
    workbookCollaborationConfig,
  );

  // Keep ref in sync so saveGrade can access the provider without being in its dependency array
  React.useEffect(() => {
    workbookCollaborationRef.current = workbookCollaboration;
  }, [workbookCollaboration]);

  // Calculate workbook stats from live Yjs workbook data
  const workbookStats = React.useMemo(() => {
    if (!workbookCollaboration?.provider) {
      return { completion: 0, accuracy: 0, totalBlocks: 0, completeBlocks: 0 };
    }
    const completion = workbookCollaboration.getCompletionPercentage?.() || 0;
    const accuracy = workbookCollaboration.getOverallAccuracy?.() || 0;
    const data = workbookCollaboration.getWorkbookData?.() || {};
    const blocks = Object.values(data);
    return {
      completion,
      accuracy,
      totalBlocks: blocks.length,
      completeBlocks: blocks.filter((b) => b.complete).length,
    };
  }, [workbookCollaboration]);

  // Stable dispatch-based setters for consumers
  const setShowUnitComplete = React.useCallback(
    (val) =>
      dispatch({ type: actionTypes.SET_SHOW_UNIT_COMPLETE, payload: val }),
    [],
  );
  const setFinishedQuestions = React.useCallback(
    (val) =>
      dispatch({ type: actionTypes.SET_FINISHED_QUESTIONS, payload: val }),
    [],
  );
  const setPersonalBestResult = React.useCallback(
    (val) =>
      dispatch({ type: actionTypes.SET_PERSONAL_BEST_RESULT, payload: val }),
    [],
  );

  // Assignment availability window for the workbook gate (open/locked/closed).
  const assignmentWindowState = React.useMemo(
    () => getAssignmentWindowState(assignmentRecord || {}),
    [assignmentRecord],
  );

  const retryEnabled =
    assignmentWindowReady && (!sectionId || sectionRecord !== undefined)
      ? resolveRetryEnabled(
          state.unit?.retryEnabled,
          sectionRecord?.retryEnabled,
        )
      : false;

  const contextValue = React.useMemo(
    () => ({
      unit: state.unit,
      unitLoadError,
      retryEnabled,
      name,
      rubric: state.rubric,
      grade: state.grade,
      recentGrades: state.recentGrades,
      dictionary: state.dictionary,
      files: state.files,
      questionBank: state.questionBank,
      assignmentWindowState,
      assignmentWindowReady,
      assignment: assignmentRecord,
      playlistUrls: state.playlistUrls,
      description,
      editorStateRef,
      editorSelectionRef,
      editorRef,
      versionRef,
      unitRef,
      unitVersion,
      finishedQuestions: state.finishedQuestions,
      showUnitComplete: state.showUnitComplete,
      personalBestResult: state.personalBestResult,
      setPersonalBestResult,
      permissionError: state.permissionError,
      handleBeforeUnload,
      setShowUnitComplete,
      setFinishedQuestions,
      saveName,
      saveDescription,
      handleDelete,
      handleStatusChange,
      saveEditorContent,
      saveGrade,
      applyServerGrade,
      checkUnitEditPermission,
      checkUnitViewPermission,
      createGrade,
      session,
      // Workbook collaboration features
      workbook: workbookCollaboration,
      workbookStats,
      workbookEnabled,
      // Practice drill features
      practiceSessions: state.practiceSessions,
      createPracticeSession,
      updatePracticeSession,
      // Save state
      isSaving: state.isSaving,
      beginSaving,
      endSaving,
      // Section context for chat
      sectionId,
    }),
    [
      state.unit,
      unitLoadError,
      name,
      state.rubric,
      state.grade,
      state.recentGrades,
      state.dictionary,
      state.files,
      state.questionBank,
      assignmentWindowState,
      assignmentWindowReady,
      assignmentRecord,
      retryEnabled,
      state.playlistUrls,
      description,
      unitVersion,
      state.finishedQuestions,
      setShowUnitComplete,
      setFinishedQuestions,
      checkUnitEditPermission,
      checkUnitViewPermission,
      state.showUnitComplete,
      state.personalBestResult,
      setPersonalBestResult,
      state.permissionError,
      session,
      handleBeforeUnload,
      saveName,
      saveDescription,
      handleDelete,
      handleStatusChange,
      saveEditorContent,
      saveGrade,
      applyServerGrade,
      createGrade,
      workbookCollaboration,
      workbookStats,
      workbookEnabled,
      state.practiceSessions,
      createPracticeSession,
      updatePracticeSession,
      state.isSaving,
      beginSaving,
      endSaving,
      sectionId,
    ],
  );

  return (
    <UnitContext.Provider value={contextValue}>{children}</UnitContext.Provider>
  );
};

export { UnitProvider };

export default UnitContext;
