/**
 * Offline queue entries for grading.
 *
 * Only the server decides grades, so nothing graded on the device is uploaded
 * as a score. Offline work is queued as two kinds of entries, replayed in
 * order when the device reconnects:
 *
 *   GradeAction  a gradeAction call (block display state, an answer without a
 *                verdict) to run as is;
 *   GradeAnswer  an answer graded only on this device: it is graded again by
 *                the submitAnswer Server Action and saved with the server's
 *                signed verdict.
 */

import { enqueue } from "./SyncQueue";
import { runGradeAction, type GradeActionName } from "../utils/gradeActions";
import { submitAnswer } from "../../app/actions/submitAnswer";
import type { SubmitAnswerRequest } from "../../app/actions/gradingSubmit";
import getCachedUrl from "../utils/getCachedUrl";

export const GRADE_ACTION_MODEL = "GradeAction";
export const GRADE_ANSWER_MODEL = "GradeAnswer";

/**
 * Window event fired when an answer queued offline has been graded at sync,
 * so an exercise still on screen can show the verdict. Detail:
 * { gradeId, blockKey, questionKey, result }, where result is the verdict
 * in the shape exercise components read.
 */
export const ANSWER_GRADED_EVENT = "homework:answer-graded";

export interface QueuedGradeAnswer {
  gradeId: string;
  blockKey: string;
  questionKey: string;
  /** The answer as saved with it (GradeResponse fields). */
  response: Record<string, unknown>;
  /** The submitAnswer request to grade it with. */
  request: SubmitAnswerRequest;
}

export async function enqueueGradeAction(
  action: GradeActionName,
  args: Record<string, unknown>,
): Promise<void> {
  await enqueue({
    model: GRADE_ACTION_MODEL,
    operation: "update",
    payload: JSON.stringify({ action, args }),
  });
}

export async function enqueueGradeAnswer(entry: QueuedGradeAnswer): Promise<void> {
  // A signed URL would expire in the queue; a fresh one is made at sync.
  const { audioUrl: _audioUrl, ...answer } = entry.request.answer;
  await enqueue({
    model: GRADE_ANSWER_MODEL,
    operation: "create",
    payload: JSON.stringify({ ...entry, request: { ...entry.request, answer } }),
  });
}

/** Replays one queued grading entry. Throws to keep it queued for a retry. */
export async function executeGradeSync(
  model: string,
  payload: Record<string, any>,
): Promise<boolean> {
  if (model === GRADE_ACTION_MODEL) {
    await runGradeAction(payload.action, payload.args ?? {});
    return true;
  }
  if (model !== GRADE_ANSWER_MODEL) return false;

  const entry = payload as QueuedGradeAnswer;
  const request: SubmitAnswerRequest = {
    ...entry.request,
    answer: { ...entry.request.answer },
  };
  if (request.answer.inputMethod === "audio" && request.answer.audioPath) {
    request.answer.audioUrl = await getCachedUrl(request.answer.audioPath);
  }
  const graded = await submitAnswer(request);
  if (!graded.ok) throw new Error(graded.error || "Grading failed");
  await runGradeAction("saveResponse", {
    gradeId: entry.gradeId,
    blockKey: entry.blockKey,
    questionKey: entry.questionKey,
    response: entry.response,
    token: graded.token,
  });
  if (typeof window !== "undefined" && typeof CustomEvent === "function") {
    window.dispatchEvent(
      new CustomEvent(ANSWER_GRADED_EVENT, {
        detail: {
          gradeId: entry.gradeId,
          blockKey: entry.blockKey,
          questionKey: entry.questionKey,
          result: graded.result,
        },
      }),
    );
  }
  return true;
}
