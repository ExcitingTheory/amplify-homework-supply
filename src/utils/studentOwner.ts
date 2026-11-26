/**
 * The owner value for a student's own records ("sub::username").
 *
 * XP logs, profiles, section progress and AI memory are written by backend
 * Lambdas, which have to set `owner` explicitly so the student can read them.
 * In this user pool the username is the sub, so a student ID gives both parts.
 */
export function studentOwner(studentId: string): string {
  return `${studentId}::${studentId}`;
}
