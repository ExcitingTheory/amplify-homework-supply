import { gradeAnswerHeuristic } from "./heuristic";
/** Same call AIRouter.gradeAnswer makes offline: gradeAnswerHeuristic(expected, student). */
export const heuristicGrade = (expected: string, student: string) => gradeAnswerHeuristic(expected, student);
