/**
 * StudentMemory record kinds
 *
 * A student can have three kinds of StudentMemory records:
 * - global: no unitID and no sectionID. The cross-unit summary the AI tutor
 *   and graders use.
 * - unit: unitID set. Concept tracking for one unit.
 * - section: sectionID set, no unitID. A summary of the units the student
 *   worked on in that section. Readable by the student, Admins and the
 *   section's instructors (instructorGroup).
 */

export interface MemoryKindFields {
  unitID?: string | null;
  sectionID?: string | null;
}

export function isGlobalMemory(m: MemoryKindFields | null | undefined): boolean {
  return !!m && !m.unitID && !m.sectionID;
}

export function isSectionMemory(
  m: MemoryKindFields | null | undefined,
  sectionID: string,
): boolean {
  return !!m && !m.unitID && m.sectionID === sectionID;
}

/** The student's global memory record, ignoring unit and section records. */
export function pickGlobalMemory<T extends MemoryKindFields>(
  items: ReadonlyArray<T | null | undefined> | null | undefined,
): T | undefined {
  return (items ?? []).find((m): m is T => isGlobalMemory(m));
}

/** Cognito group of a section's instructors (see section groupManager). */
export function sectionInstructorGroup(sectionID: string): string {
  return `section-${sectionID}-instructors`;
}
