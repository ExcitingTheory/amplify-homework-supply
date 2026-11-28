/**
 * Browser side of the gradeAction mutation (amplify/functions/section/
 * gradeWrites.ts), the only way a student's grade is written.
 */

import { getAmplifyClient } from "./amplifyClient";

export type GradeActionName =
  | "startGrade"
  | "saveResponse"
  | "saveBlockState"
  | "saveSummary"
  | "addFiles"
  | "recordPracticeGrade";

/** A grade as gradeAction returns it, with `data` parsed. */
export interface ServerGrade {
  id: string;
  data: Record<string, any>;
  complete?: boolean | null;
  accuracy?: number | null;
  _version?: number | null;
  [key: string]: unknown;
}

function parseJson(value: unknown): any {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Normalizes a grade from gradeAction or a subscription (data parsed). */
export function parseServerGrade(grade: any): ServerGrade | null {
  if (!grade?.id) return null;
  const data = parseJson(grade.data);
  return { ...grade, data: data && typeof data === "object" ? data : {} };
}

/** Runs one gradeAction; returns the updated grade when the action returns one. */
export async function runGradeAction(
  action: GradeActionName,
  args: Record<string, unknown>,
  client: any = getAmplifyClient(),
): Promise<{ grade: ServerGrade | null; [key: string]: unknown }> {
  const { data, errors } = await client.mutations.gradeAction({
    action,
    args: JSON.stringify(args),
  });
  if (errors?.length) {
    throw new Error(errors[0]?.message || "Saving the grade failed");
  }
  const parsed = parseJson(data) ?? {};
  return { ...parsed, grade: parseServerGrade(parsed.grade) };
}
