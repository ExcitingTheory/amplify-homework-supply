"use server";

/**
 * Server-side grading Server Action. The answer is graded by the shared rules
 * (src/utils/grading/core.ts) against the published unit, and the verdict
 * comes back signed for the gradeAction backend to store.
 */

import { checkAiRateLimit } from "../api/_shared/rateLimit";
import type { SubmitAnswerRequest, SubmitAnswerResult } from "./gradingSubmit";

/** Answers a student may have graded per minute, across all blocks. */
const SUBMISSIONS_PER_MINUTE = 120;

export async function submitAnswer(
  request: SubmitAnswerRequest,
): Promise<SubmitAnswerResult> {
  // Server-only dependencies load here, not when a component imports this.
  const [{ gradeSubmission }, { createGradingDeps, getGradingCaller }] = await Promise.all([
    import("./gradingSubmit"),
    import("./gradingDeps"),
  ]);
  const caller = await getGradingCaller();
  if (!caller) return { ok: false, error: "Not signed in" };
  const limit = checkAiRateLimit(`grading:${caller.sub}`, SUBMISSIONS_PER_MINUTE);
  if (!limit.allowed) {
    return { ok: false, error: "Too many answers at once. Try again in a minute." };
  }
  return gradeSubmission(createGradingDeps(), caller, request);
}
