/**
 * A squad's section groups.
 *
 * A squad belongs to one section. Learners in `learnerGroup` may join it
 * through the squad functions; members of `instructorGroup` can read it.
 * Students read only the squad they belong to (Squad.memberIds).
 */

export interface SquadAccessGroups {
  learnerGroup: string;
  instructorGroup: string;
}

export function squadAccessGroups(sectionID: string): SquadAccessGroups {
  return {
    learnerGroup: `section-${sectionID}-learners`,
    instructorGroup: `section-${sectionID}-instructors`,
  };
}
