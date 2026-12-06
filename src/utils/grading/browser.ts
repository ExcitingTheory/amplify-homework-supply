/**
 * Browser side of the isomorphic grading rules (core.ts).
 *
 * The unit being worked on registers its content, words and questions here
 * (UnitContext and the practice drill adapter do), so any exercise can be
 * graded on the device by the same rules the server uses. Free text goes to
 * the on-device model, or the keyword heuristic when no model is loaded;
 * recordings and drawings cannot be graded here. Results are provisional:
 * only the server's verdict is stored.
 */

import {
  CannotGradeHere,
  gradeByRules,
  GradingRequestError,
  toGradedAnswer,
  type GradedAnswer,
  type Graders,
  type GradingRequest,
  type UnitGradingData,
} from "./core";

const units = new Map<string, UnitGradingData>();

/** Registers what the browser grades a unit by; returns an unregister function. */
export function registerUnitGradingData(unitId: string, data: UnitGradingData): () => void {
  units.set(unitId, data);
  return () => {
    if (units.get(unitId) === data) units.delete(unitId);
  };
}

export function getUnitGradingData(unitId: string): UnitGradingData | undefined {
  return units.get(unitId);
}

async function onDevice(
  studentAnswer: string,
  expectedAnswer: string,
  prompt: string,
  type: "definition" | "shortAnswer" | "word",
) {
  const { aiRouter } = await import("../../offline/AIRouter");
  const r = await aiRouter.gradeAnswer({ studentAnswer, expectedAnswer, prompt, type });
  return { answer: r.accurate === true, reason: r.feedback ?? "", score: r.score ?? 0 };
}

export const browserGraders: Graders = {
  definition: ({ word, definition, expectedDefinition }) =>
    onDevice(definition, expectedDefinition, word, "definition"),
  shortAnswer: ({ question, answer, expectedAnswer }) => {
    if (!expectedAnswer) throw new CannotGradeHere("Short answer grading");
    return onDevice(answer, expectedAnswer, question, "shortAnswer");
  },
  customAI: async ({ question, answer, inputMode, expected }) => {
    // Criteria need the cloud model; a question with an answer can still be
    // compared on the device.
    if (inputMode !== "text" || !expected) throw new CannotGradeHere("Custom AI grading");
    const r = await onDevice(answer, expected, question, "shortAnswer");
    return { correct: r.answer, score: r.score, feedback: r.reason };
  },
};

/** The device's own grade of an answer, or null when it cannot grade it. */
export async function gradeOnDevice(
  request: GradingRequest,
  graders: Graders = browserGraders,
): Promise<GradedAnswer | null> {
  const data = getUnitGradingData(request.unitId);
  if (!data) return null;
  // Exact checks (word recall, quizzes, matching) need no grader; anything
  // that reaches one is graded by the on-device model or keyword heuristic.
  let estimated = false;
  const tracked = Object.fromEntries(
    Object.entries(graders).map(([name, grader]) => [
      name,
      typeof grader === "function"
        ? (...args: unknown[]) => {
            estimated = true;
            return (grader as (...a: unknown[]) => unknown)(...args);
          }
        : grader,
    ]),
  ) as Graders;
  try {
    const { graded } = await gradeByRules(data, request, tracked);
    const answer = toGradedAnswer(graded);
    return estimated ? { ...answer, estimate: true } : answer;
  } catch (error) {
    if (error instanceof CannotGradeHere || error instanceof GradingRequestError) return null;
    console.warn("[grading] On-device grading failed:", error);
    return null;
  }
}
