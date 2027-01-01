/**
 * @fileoverview usePracticeDrill — Core hook for managing a practice drill
 * session lifecycle: generation, state tracking, saving, and XP award.
 */

import { runGradeAction } from "../../utils/gradeActions";
import { settleGrading } from "../../utils/pendingGrading";
import { useState, useCallback, useRef } from "react";
import { getAmplifyClient } from "../../utils/amplifyClient";
import {
  calculateDrillXP,
  calculateAccuracyBonus,
} from "../../utils/practiceXPCalculator";
import {
  buildFeedbackData,
  buildFeedbackMarkdown,
} from "./buildPracticeDrillFeedback";
import { updateLearningMemory } from "../../../app/actions/gamification";
import { findLearnerSectionForUnit } from "../../utils/learnerSection";
import { generatePracticeDrill as generatePracticeDrillAction } from "../../../app/actions/drill";
import {
  trackPracticeDrillStarted,
  trackPracticeDrillCompleted,
} from "../../utils/analytics";
import type { DrillConfig } from "./PracticeDrillConfigPopup";
import type { DrillStats } from "./DrillGradeAdapter";

// ============================================================================
// Types
// ============================================================================

interface PracticeDrillBlock {
  type: string;
  instruction: string;
  sourceItemId: string;
  sourceType: string;
  expectedAnswer?: string;
  choices?: { choice: string; correct: boolean }[];
  pairs?: { term: string; definition: string }[];
  hint?: string;
  audio?: Record<string, any>;
  pronunciation?: {
    enabled: boolean;
    targetText: string;
    targetLanguage?: string;
    maxAttempts?: number;
  };
  documentRef?: { filename: string; page: number | string };
}

interface BlockAnswer {
  complete: boolean;
  accuracy: number;
  userAnswer?: string;
  pronunciation?: {
    bestScore: number;
    attempts: number;
    feedback: string;
    audioUrl?: string;
  };
}

interface SessionState {
  id: string | null;
  blocks: PracticeDrillBlock[];
  answers: Record<string, BlockAnswer>;
  accuracy: number;
  blocksCompleted: number;
  complete: boolean;
  xpAwarded: number;
  metadata?: Record<string, any>;
}

interface UsePracticeDrillReturn {
  /** Current session state */
  session: SessionState;
  /** Whether drill is being generated */
  generating: boolean;
  /** Whether drill is being saved */
  saving: boolean;
  /** Error message if any */
  error: string | null;
  /** Generate a new drill from the config */
  generateDrill: (unitId: string, config: DrillConfig) => Promise<void>;
  /** Resume an existing incomplete session by loading its saved state */
  resumeSession: (sessionId: string) => Promise<void>;
  /** Start a drill from a completed session template (clones blocks into new session) */
  replayTemplate: (templateSessionId: string, unitId: string) => Promise<void>;
  /** Submit an answer for a block */
  submitAnswer: (blockId: string, answer: BlockAnswer) => void;
  saveAnswers: (answers: Record<string, BlockAnswer>, stats: DrillStats) => void;
  /** Mark session as complete and award XP */
  completeDrill: () => Promise<void>;
  /** Start a focused retry using the blocks that were answered below 100%. */
  retryMissed: () => void;
  /** Reset session */
  reset: () => void;
}

// ============================================================================
// Initial state
// ============================================================================

const INITIAL_SESSION: SessionState = {
  id: null,
  blocks: [],
  answers: {},
  accuracy: 0,
  blocksCompleted: 0,
  complete: false,
  xpAwarded: 0,
};

// ============================================================================
// Hook
// ============================================================================

export function usePracticeDrill(
  unitName: string = "",
  options: {
    /**
     * Section the drill is practiced in, when the caller knows it (e.g. the
     * chat sidebar inside a unit). Otherwise it is looked up from the unit's
     * assignments and the learner's section groups.
     */
    sectionId?: string;
  } = {},
): UsePracticeDrillReturn {
  const knownSectionId = options.sectionId;
  const [session, setSession] = useState<SessionState>(INITIAL_SESSION);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const answerSnapshotRef = useRef<{
    sessionId: string;
    answers: Record<string, BlockAnswer>;
    stats: DrillStats;
  } | null>(null);
  const answerSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  /** The drill's section: the caller's, else looked up for this learner. */
  const resolveSectionId = useCallback(
    async (client: any, unitId: string): Promise<string | undefined> => {
      if (knownSectionId) return knownSectionId;
      try {
        return await findLearnerSectionForUnit(client, unitId);
      } catch (err) {
        console.warn("[usePracticeDrill] Section lookup failed:", err);
        return undefined;
      }
    },
    [knownSectionId],
  );

  const generateDrill = useCallback(
    async (unitId: string, config: DrillConfig) => {
      setGenerating(true);
      setError(null);

      try {
        const client = getAmplifyClient();
        // Look up the section while the drill is generated.
        const sectionLookup = resolveSectionId(client, unitId);

        const result = await generatePracticeDrillAction({
          unitId,
          drillType: config.drillType.toUpperCase(),
          count: config.count,
          sourcesEnabled: {
            ...config.sources,
            ...(config.documentIds?.length
              ? { documentIds: config.documentIds }
              : {}),
          },
        });

        const blocks: PracticeDrillBlock[] = result.blocks || [];
        const sectionId = await sectionLookup;

        // Create PracticeSession record
        const { data: sessionRecord, errors: sessionErrors } =
          await client.models.PracticeSession.create({
            unitID: unitId,
            ...(sectionId ? { sectionID: sectionId } : {}),
            drillType: config.drillType.toUpperCase() as
              "MIXED" | "VOCABULARY" | "COMPREHENSION" | "REVIEW",
            blockCount: blocks.length,
            blocksCompleted: 0,
            complete: false,
            xpAwarded: 0,
            generatedContent: JSON.stringify(blocks),
            // The server's signature of these blocks: only signed drills are
            // graded on the server.
            ...(result.contentToken ? { contentToken: result.contentToken } : {}),
            sourcesEnabled: config.sources as any,
            data: JSON.stringify({}),
          });

        if (sessionErrors && sessionErrors.length > 0) {
          console.error(
            "[usePracticeDrill] Failed to create session record:",
            sessionErrors,
          );
        }

        const sessionId = sessionRecord?.id || `local-${Date.now()}`;
        sessionIdRef.current = sessionId;

        setSession({
          id: sessionId,
          blocks,
          answers: {},
          accuracy: 0,
          blocksCompleted: 0,
          complete: false,
          xpAwarded: 0,
          metadata: {
            unitId,
            sectionId,
            drillType: config.drillType,
            sourcesEnabled: config.sources,
            ...(config.documentIds?.length
              ? { documentIds: config.documentIds }
              : {}),
            ...(result as any)?.metadata,
          },
        });

        trackPracticeDrillStarted(unitId, {
          sessionId,
          drillType: config.drillType,
          blockCount: blocks.length,
        });
      } catch (err: any) {
        console.error("[usePracticeDrill] Generation error:", err);
        setError(err.message || "Failed to generate drill");
      } finally {
        setGenerating(false);
      }
    },
    [resolveSectionId],
  );

  const resumeSession = useCallback(async (sessionId: string) => {
    setGenerating(true);
    setError(null);
    try {
      const client = getAmplifyClient();
      const { data: record, errors } = await client.models.PracticeSession.get({
        id: sessionId,
      });
      if (errors?.length) throw new Error(errors[0].message);
      if (!record) throw new Error("Session not found");

      const blocks: PracticeDrillBlock[] = record.generatedContent
        ? typeof record.generatedContent === "string"
          ? JSON.parse(record.generatedContent)
          : record.generatedContent
        : [];
      if (!Array.isArray(blocks) || blocks.length === 0) {
        throw new Error("This drill session has no saved blocks");
      }
      const answers: Record<string, BlockAnswer> = record.data
        ? typeof record.data === "string"
          ? JSON.parse(record.data)
          : record.data
        : {};

      const completed = Object.values(answers).filter(
        (a: any) => a?.complete,
      ).length;
      const accuracies = Object.values(answers)
        .filter((a: any) => a?.complete && typeof a?.accuracy === "number")
        .map((a: any) => a.accuracy);
      const avgAccuracy =
        accuracies.length > 0
          ? Math.round(
              accuracies.reduce((s, v) => s + v, 0) / accuracies.length,
            )
          : 0;

      sessionIdRef.current = sessionId;
      setSession({
        id: sessionId,
        blocks,
        answers,
        accuracy: avgAccuracy,
        blocksCompleted: completed,
        complete: record.complete || false,
        xpAwarded: record.xpAwarded || 0,
        metadata: {
          unitId: record.unitID,
          sectionId: record.sectionID || undefined,
          drillType: record.drillType,
        },
      });

      trackPracticeDrillStarted(record.unitID || "", {
        sessionId,
        drillType: record.drillType || undefined,
        blockCount: blocks.length,
        isResume: true,
      });
    } catch (err: any) {
      console.error("[usePracticeDrill] Resume error:", err);
      setError(err.message || "Failed to resume session");
    } finally {
      setGenerating(false);
    }
  }, []);

  const replayTemplate = useCallback(
    async (templateSessionId: string, unitId: string) => {
      setGenerating(true);
      setError(null);
      try {
        const client = getAmplifyClient();

        // Load template blocks
        const { data: template } = await client.models.PracticeSession.get({
          id: templateSessionId,
        });
        if (!template) throw new Error("Template session not found");

        const blocks: PracticeDrillBlock[] = template.generatedContent
          ? typeof template.generatedContent === "string"
            ? JSON.parse(template.generatedContent)
            : template.generatedContent
          : [];

        if (blocks.length === 0) throw new Error("Template has no blocks");
        const sectionId = await resolveSectionId(client, unitId);

        // Create a new session record with cloned blocks
        const { data: newRecord, errors: sessionErrors } =
          await client.models.PracticeSession.create({
            unitID: unitId,
            ...(sectionId ? { sectionID: sectionId } : {}),
            drillType: template.drillType || "MIXED",
            blockCount: blocks.length,
            blocksCompleted: 0,
            complete: false,
            xpAwarded: 0,
            generatedContent:
              typeof template.generatedContent === "string"
                ? template.generatedContent
                : JSON.stringify(blocks),
            ...(template.contentToken ? { contentToken: template.contentToken } : {}),
            sourcesEnabled: template.sourcesEnabled as any,
            data: JSON.stringify({}),
          });

        if (sessionErrors?.length) {
          console.error(
            "[usePracticeDrill] Failed to create replay session:",
            sessionErrors,
          );
        }

        const sessionId = newRecord?.id || `local-${Date.now()}`;
        sessionIdRef.current = sessionId;

        setSession({
          id: sessionId,
          blocks,
          answers: {},
          accuracy: 0,
          blocksCompleted: 0,
          complete: false,
          xpAwarded: 0,
          metadata: {
            unitId,
            sectionId,
            drillType: template.drillType,
            templateSessionId,
          },
        });
      } catch (err: any) {
        console.error("[usePracticeDrill] Replay error:", err);
        setError(err.message || "Failed to start from template");
      } finally {
        setGenerating(false);
      }
    },
    [resolveSectionId],
  );

  const submitAnswer = useCallback(
    (blockId: string, answer: BlockAnswer) => {
      setSession((prev) => {
        const newAnswers = { ...prev.answers, [blockId]: answer };
        const completed = Object.values(newAnswers).filter(
          (a) => a.complete,
        ).length;
        const accuracies = Object.values(newAnswers)
          .filter((a) => a.complete)
          .map((a) => a.accuracy);
        const avgAccuracy =
          accuracies.length > 0
            ? Math.round(
                accuracies.reduce((s, v) => s + v, 0) / accuracies.length,
              )
            : 0;

        return {
          ...prev,
          answers: newAnswers,
          blocksCompleted: completed,
          accuracy: avgAccuracy,
        };
      });

      // Persist to DynamoDB (fire and forget)
      if (sessionIdRef.current) {
        const client = getAmplifyClient();
        client.models.PracticeSession.update({
          id: sessionIdRef.current,
          data: JSON.stringify({ ...session.answers, [blockId]: answer }),
          blocksCompleted:
            Object.values(session.answers).filter((a) => a.complete).length + 1,
        }).catch((err: any) =>
          console.error("[usePracticeDrill] Save error:", err),
        );
      }
    },
    [session.answers],
  );

  const saveAnswers = useCallback(
    (answers: Record<string, BlockAnswer>, stats: DrillStats) => {
      const sessionId = sessionIdRef.current;
      if (!sessionId) {
        const message = "Cannot save drill answers without a session";
        console.error("[usePracticeDrill]", message);
        setError(message);
        return;
      }
      answerSnapshotRef.current = { sessionId, answers, stats };
      setSession((prev) => ({
        ...prev,
        answers,
        accuracy: stats.accuracy,
        blocksCompleted: stats.blocksCompleted,
      }));

      const save = answerSaveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          const { errors } = await getAmplifyClient().models.PracticeSession.update({
            id: sessionId,
            data: JSON.stringify(answers),
            accuracy: stats.accuracy,
            blocksCompleted: stats.blocksCompleted,
          });
          if (errors?.length) throw new Error(errors[0].message);
        });
      answerSaveQueueRef.current = save;
      void save.catch((err: Error) => {
        console.error("[usePracticeDrill] Save error:", err);
        if (sessionIdRef.current === sessionId) {
          setError(err.message || "Failed to save drill answers");
        }
      });
    },
    [],
  );

  const completeDrill = useCallback(async () => {
    setSaving(true);
    try {
      const client = getAmplifyClient();
      await answerSaveQueueRef.current;
      // Answers graded a moment ago may still be on their way to the
      // attempt's grade, which finishing makes final.
      await settleGrading();
      const snapshot = answerSnapshotRef.current;
      const browserSession =
        snapshot && snapshot.sessionId === sessionIdRef.current
          ? {
              ...session,
              answers: snapshot.answers,
              accuracy: snapshot.stats.accuracy,
              blocksCompleted: snapshot.stats.blocksCompleted,
            }
          : session;

      // The attempt's grade, finished by the backend from the answers it
      // verified. Its accuracy is the one recorded; this device's estimate
      // is only a fallback for display.
      const unitId = session.metadata?.unitId || "";
      let recordedAccuracy: number | null = null;
      if (sessionIdRef.current) {
        const { grade } = await runGradeAction("recordPracticeGrade", {
          practiceSessionId: sessionIdRef.current,
        });
        const accuracy = Number(grade?.accuracy);
        if (grade?.complete && Number.isFinite(accuracy)) recordedAccuracy = accuracy;
      }
      const currentSession = {
        ...browserSession,
        accuracy: recordedAccuracy ?? browserSession.accuracy,
      };

      // Calculate XP (we'd need sessionsCompletedToday from server, approximate with 0 for now)
      const drillXP = calculateDrillXP(0);
      const accuracyBonus = calculateAccuracyBonus(currentSession.accuracy);
      const totalXP = drillXP + accuracyBonus;

      // The section recorded on the session when it was created.
      const sectionID: string | undefined = session.metadata?.sectionId;

      // Update PracticeSession
      if (sessionIdRef.current) {
        const { errors } = await client.models.PracticeSession.update({
          id: sessionIdRef.current,
          complete: true,
          accuracy: currentSession.accuracy,
          blocksCompleted: currentSession.blocksCompleted,
          xpAwarded: totalXP,
          data: JSON.stringify(currentSession.answers),
        });
        if (errors?.length) throw new Error(errors[0].message);
      }

      // Build and send student memory feedback
      const feedbackData = buildFeedbackData(
        currentSession.answers as any,
        session.blocks as any,
        unitName,
        session.metadata?.drillType || "mixed",
        session.metadata?.sourcesEnabled || {},
      );
      const feedbackMarkdown = buildFeedbackMarkdown(feedbackData);

      // Write insight fields directly onto PracticeSession (InstructorInsight model removed)
      try {
        if (sessionIdRef.current) {
          await client.models.PracticeSession.update({
            id: sessionIdRef.current,
            insightStudentId: "", // filled by owner auth
            weakAreas: feedbackData.weakAreas || [],
            strongAreas: feedbackData.strongAreas || [],
            sourcesUsedList: feedbackData.sourcesUsed || [],
            blockBreakdown: feedbackData.blockBreakdown || {},
            insightTimestamp: new Date().toISOString(),
          });
        }
      } catch (err) {
        console.error(
          "[usePracticeDrill] PracticeSession insight update error:",
          err,
        );
      }

      // Update per-unit learning memory, the central profile and the
      // section memory for the drill's section (fire-and-forget)
      if (unitId) {
        updateLearningMemory(
          "", // studentId filled server-side via owner auth
          unitId,
          currentSession.accuracy,
          feedbackData.weakAreas,
          feedbackData.strongAreas,
          {
            accuracyBySource: feedbackData.blockBreakdown,
            sourceType: session.metadata?.drillType || "practice",
            sectionID,
          },
        ).catch((err: any) =>
          console.error("[usePracticeDrill] updateLearningMemory error:", err),
        );
      }

      setSession((prev) => ({
        ...prev,
        complete: true,
        accuracy: currentSession.accuracy,
        xpAwarded: totalXP,
      }));

      trackPracticeDrillCompleted(
        unitId,
        { accuracy: currentSession.accuracy, xpAwarded: totalXP },
        sessionIdRef.current || undefined,
      );
    } catch (err: any) {
      console.error("[usePracticeDrill] Completion error:", err);
      setError(err.message || "Failed to complete drill");
    } finally {
      setSaving(false);
    }
  }, [session, unitName]);

  const retryMissed = useCallback(() => {
    answerSnapshotRef.current = null;
    setSession((prev) => {
      const answers = Object.values(prev.answers);
      const missedIndexes = new Set(
        answers.reduce<number[]>((indexes, answer, index) => {
          if (answer?.complete && Number(answer.accuracy || 0) < 100) {
            indexes.push(index);
          }
          return indexes;
        }, []),
      );

      return {
        ...prev,
        blocks: prev.blocks.filter((_, index) => missedIndexes.has(index)),
        answers: {},
        accuracy: 0,
        blocksCompleted: 0,
        complete: false,
        xpAwarded: 0,
      };
    });
  }, []);

  const reset = useCallback(() => {
    setSession(INITIAL_SESSION);
    sessionIdRef.current = null;
    answerSnapshotRef.current = null;
    answerSaveQueueRef.current = Promise.resolve();
    setError(null);
  }, []);

  return {
    session,
    generating,
    saving,
    error,
    generateDrill,
    resumeSession,
    replayTemplate,
    submitAnswer,
    saveAnswers,
    completeDrill,
    retryMissed,
    reset,
  };
}
