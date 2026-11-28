/**
 * Who teaches a section: its owner, its named instructor, or a co-instructor
 * in the section's instructors group. Every signed-in user can read every
 * section (learners join by code), so pickers that assign work to sections
 * use this to offer only the user's own.
 */

export interface SectionLike {
  id?: string | null;
  owner?: string | null;
  instructor?: string | null;
}

export interface SectionViewer {
  /** Cognito sub of the signed-in user. */
  sub?: string | null;
  /** The user's Cognito groups. */
  groups?: readonly string[] | null;
}

/** The sub in an owner field, which Amplify stores as "<sub>::<username>". */
export function sectionOwnerSub(owner?: string | null): string {
  return owner ? owner.split("::")[0] : "";
}

export function teachesSection(section: SectionLike | null | undefined, viewer: SectionViewer): boolean {
  if (!section?.id) return false;
  const { sub, groups } = viewer;
  if (sub && (sectionOwnerSub(section.owner) === sub || section.instructor === sub)) return true;
  return Boolean(groups?.includes(`section-${section.id}-instructors`));
}
