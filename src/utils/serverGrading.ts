/**
 * Grades one answer for an exercise component: first in the browser, then
 * on the server, online or not.
 *
 * Both sides run the same rules (utils/grading/core.ts) against the same
 * published unit.
 *
 * 1. The browser grades the answer straight away from the unit it has loaded
 *    (exact checks for word recall, quizzes, matching; the on-device model or
 *    heuristic for free text). An exact check shows at once. A free-text
 *    estimate shows at once only offline: online the server's verdict follows
 *    in seconds, and a weaker guess shown first makes right answers flash
 *    wrong. Browser results are provisional and never stored as verdicts.
 * 2. The server grades it again. Online, the submitAnswer Server Action
 *    returns its verdict with a signed token, which the component saves with
 *    the answer (useResponseRecorder); its result replaces the browser's.
 *    Offline, the answer is queued and graded on the server at sync.
 *
 * Recordings and drawings cannot be graded in the browser; they show as
 * pending until the server answers.
 */

import { submitAnswer } from "../../app/actions/submitAnswer";
import type { GradingRequest } from "./grading/core";
import { gradeOnDevice } from "./grading/browser";
import { trackGrading } from "./pendingGrading";

export type SubmitAnswerRequest = GradingRequest;

export interface AnswerGrading {
  /** The verdict in the shape exercise components read ({ answer, reason, ... }). */
  result: Record<string, any>;
  /** Present when the server graded the answer. */
  token?: string;
  /** Only the browser has graded it; the server grades it once back online. */
  provisional?: boolean;
  /** The request to grade on the server once back online. */
  pending?: SubmitAnswerRequest;
  error?: string;
}

const isOffline = () =>
  typeof navigator !== "undefined" && navigator.onLine === false;

/** The browser's grade, or null when the browser cannot grade this answer. */
export async function gradeInBrowser(
  request: SubmitAnswerRequest,
): Promise<Record<string, any> | null> {
  const graded = await gradeOnDevice(request);
  return graded ? { ...graded, provisional: true } : null;
}

/** The server's grade (online), or the request queued for it (offline). */
export function gradeOnServer(request: SubmitAnswerRequest): Promise<AnswerGrading> {
  return trackGrading(gradeOnServerNow(request));
}

async function gradeOnServerNow(request: SubmitAnswerRequest): Promise<AnswerGrading> {
  const queued: AnswerGrading = {
    result: { pending: true, provisional: true },
    provisional: true,
    pending: request,
  };
  if (isOffline()) return queued;
  try {
    const graded = await submitAnswer(request);
    if (graded.ok) return { result: graded.result, token: graded.token };
    return { result: { error: graded.error }, error: graded.error };
  } catch (error) {
    // A Server Action that cannot be reached behaves like being offline.
    if (isOffline() || error instanceof TypeError) return queued;
    const message = error instanceof Error ? error.message : String(error);
    return { result: { error: message }, error: message };
  }
}

/**
 * Grades in the browser, then on the server.
 *
 * `onResult` is called with the browser's result as soon as there is one,
 * then with the server's verdict when it arrives. The returned grading is
 * what to save with the answer: the server's verdict and token, or (offline)
 * the browser's result with the request to grade on sync. When the server
 * fails, the browser's result stays on screen but nothing is stored as a
 * verdict.
 */
export function gradeAnswer(
  request: SubmitAnswerRequest,
  onResult?: (result: Record<string, any>) => void,
): Promise<AnswerGrading> {
  return trackGrading(gradeBothWays(request, onResult));
}

async function gradeBothWays(
  request: SubmitAnswerRequest,
  onResult?: (result: Record<string, any>) => void,
): Promise<AnswerGrading> {
  const browser = await gradeInBrowser(request);
  const shownEarly = !!browser && (!browser.estimate || isOffline());
  if (browser && shownEarly) onResult?.(browser);
  const server = await gradeOnServer(request);
  if (server.token) {
    onResult?.(server.result);
    return server;
  }
  if (server.pending) {
    if (browser && !shownEarly) onResult?.(browser);
    return browser ? { ...server, result: browser } : server;
  }
  // Server error: show the browser's result, store no verdict.
  if (!browser) onResult?.(server.result);
  else if (!shownEarly) onResult?.({ ...browser, serverError: server.error });
  return browser ? { ...server, result: { ...browser, serverError: server.error } } : server;
}
