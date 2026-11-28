import { useCallback, useContext, useEffect, useRef } from "react";
import { getAmplifyClient } from "../utils/amplifyClient";
import { addResponse } from "../utils/studentResponses";
import {
  fromGradeResponse,
  gradeResponseId,
  loadGradeResponse,
  toGradeResponseInput,
} from "../utils/gradeResponses";
import { runGradeAction } from "../utils/gradeActions";
import { enqueueGradeAction, enqueueGradeAnswer } from "../offline/gradeSync";
import UnitContext from "../context/unitContext";
import { trackGrading } from "../utils/pendingGrading";

const isOffline = () =>
  typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * Saves what the student submitted for each question of one exercise block
 * as GradeResponse items (one typed item per question, see
 * amplify/data/resource.ts), separate from the grade's block data.
 *
 * Writes go through gradeAction, which stores a verdict only with the signed
 * token server-side grading returned (serverGrading.ts) and decides the grade
 * from it; the updated grade is passed to onServerGrade (by default the unit
 * context's applyServerGrade). Offline, the answer is queued: an answer that
 * still needs grading (options.pending) is graded on the server at sync.
 *
 * Returns recordResponse(questionKey, record, { sameAttempt, attemptId, token, pending }).
 * A matching attempt ID lets transcription update only its own recording.
 *
 * @param {{
 *   grade?: any,
 *   blockKey?: string,
 *   createGrade?: (...args: any[]) => Promise<any>,
 *   onServerGrade?: (grade: any) => void,
 * }} options
 */
export function useResponseRecorder({ grade, blockKey, createGrade, onServerGrade }) {
  const unitContext = useContext(UnitContext);
  const applyGrade = onServerGrade || unitContext?.applyServerGrade;
  const applyGradeRef = useRef(applyGrade);
  applyGradeRef.current = applyGrade;
  const gradeRef = useRef(grade);
  gradeRef.current = grade;
  const resolvedGradeRef = useRef(grade?.id ? grade : null);
  const previousGradeIdRef = useRef(grade?.id);
  const previousBlockKeyRef = useRef(blockKey);
  // questionKey -> response record loaded or saved in this session
  const savedRef = useRef(new Map());
  // questionKey -> promise of the last write, to keep writes in order
  const queueRef = useRef(new Map());

  const gradeId = grade?.id;
  useEffect(() => {
    if (gradeId && resolvedGradeRef.current?.id === gradeId) {
      resolvedGradeRef.current = grade;
    } else if (
      gradeId !== previousGradeIdRef.current ||
      blockKey !== previousBlockKeyRef.current
    ) {
      savedRef.current = new Map();
      queueRef.current = new Map();
      resolvedGradeRef.current = gradeId ? grade : null;
    }
    previousGradeIdRef.current = gradeId;
    previousBlockKeyRef.current = blockKey;
  }, [grade, gradeId, blockKey]);

  const ensureGrade = useCallback(async () => {
    const currentGrade = gradeRef.current;
    if (currentGrade?.id) {
      resolvedGradeRef.current = currentGrade;
      return currentGrade;
    }
    if (resolvedGradeRef.current?.id) return resolvedGradeRef.current;
    if (typeof createGrade !== "function") {
      throw new Error("Cannot save a student response before its grade exists");
    }
    const created = await createGrade(0, false, undefined, false);
    if (!created?.id) {
      throw new Error("Creating a grade for the student response failed");
    }
    resolvedGradeRef.current = created;
    return created;
  }, [createGrade]);

  return useCallback(
    (questionKey, record, options) => {
      if (!blockKey || questionKey == null || !record) {
        return Promise.resolve();
      }
      const key = String(questionKey);
      const saved = savedRef.current;
      const previous = queueRef.current.get(key) || Promise.resolve();

      const write = previous
        .catch(() => {})
        .then(async () => {
          const currentGrade = await ensureGrade();
          let entry = saved.get(key);
          if (!entry && !isOffline()) {
            const client = getAmplifyClient();
            const id = gradeResponseId(currentGrade.id, blockKey, key);
            const existing = await loadGradeResponse(client, id);
            entry = {
              record: existing ? fromGradeResponse(existing) : null,
            };
          }
          const merged = addResponse(
            entry?.record ? { [key]: entry.record } : {},
            key,
            record,
            options,
          )[key];
          const response = toGradeResponseInput(merged, {
            grade: currentGrade,
            blockKey,
            questionKey: key,
          });
          const args = {
            gradeId: currentGrade.id,
            blockKey,
            questionKey: key,
            response,
          };

          if (options?.pending) {
            // Graded on this device only: the server grades it on sync.
            await enqueueGradeAnswer({ ...args, request: options.pending });
            saved.set(key, { record: merged });
            return;
          }
          if (isOffline()) {
            await enqueueGradeAction("saveResponse", args);
            saved.set(key, { record: merged });
            return;
          }
          const result = await runGradeAction("saveResponse", {
            ...args,
            ...(options?.token ? { token: options.token } : {}),
          });
          saved.set(key, { record: merged });
          if (result.grade) applyGradeRef.current?.(result.grade);
        });

      queueRef.current.set(key, write);
      trackGrading(write);
      return write.catch((error) => {
        console.error("[useResponseRecorder] Saving the answer failed:", error);
      });
    },
    [blockKey, ensureGrade],
  );
}
