/**
 * A section's Cognito groups (section-<id>-instructors and -learners) go when
 * the section is permanently deleted, so stale groups don't pile up in the
 * user pool or stay in members' tokens. The archive keeps who was in them, and
 * unarchiving the section recreates the groups with the same members.
 */
import { GroupManager } from "../section/groupManager";
import { revokeCollabAccessForSubs } from "../section/collabRevoke";

/** Cognito usernames, by role. */
export interface SectionRoster {
  instructors: string[];
  learners: string[];
}

type Groups = Pick<
  GroupManager,
  | "listInstructorsInSection"
  | "listLearnersInSection"
  | "deleteGroups"
  | "createInstructorGroup"
  | "createLearnerGroup"
  | "addInstructor"
  | "addLearner"
>;

export interface SectionGroups {
  roster(sectionId: string): Promise<SectionRoster>;
  remove(sectionId: string): Promise<void>;
  restore(
    sectionId: string,
    sectionName: string,
    roster: SectionRoster,
  ): Promise<{ restored: number; notRestored: string[] }>;
}

const usernames = (users: any[]) =>
  users.map((user) => user?.Username).filter((name): name is string => !!name);

export function sectionGroups(groups: Groups): SectionGroups {
  return {
    async roster(sectionId) {
      const [instructors, learners] = await Promise.all([
        groups.listInstructorsInSection(sectionId),
        groups.listLearnersInSection(sectionId),
      ]);
      return { instructors: usernames(instructors), learners: usernames(learners) };
    },

    remove: (sectionId) => groups.deleteGroups(sectionId),

    async restore(sectionId, sectionName, roster) {
      await groups.createInstructorGroup(sectionId, sectionName);
      await groups.createLearnerGroup(sectionId, sectionName);
      let restored = 0;
      const notRestored: string[] = [];
      const members = [
        ...(roster.instructors || []).map((name) => [name, groups.addInstructor] as const),
        ...(roster.learners || []).map((name) => [name, groups.addLearner] as const),
      ];
      for (const [name, add] of members) {
        try {
          await add.call(groups, name, sectionId);
          restored++;
        } catch (error: any) {
          // Most often an account deleted since the section was archived
          console.warn(`[recycleBin] Could not re-add ${name} to section ${sectionId}:`, error?.name);
          notRestored.push(name);
        }
      }
      return { restored, notRestored };
    },
  };
}

let defaultGroups: SectionGroups | undefined;

export function getSectionGroups(): SectionGroups {
  if (defaultGroups) return defaultGroups;
  const userPoolId = process.env.USER_POOL_ID;
  if (!userPoolId) throw new Error("USER_POOL_ID is not configured");
  defaultGroups = sectionGroups(
    new GroupManager(
      userPoolId,
      process.env.AWS_REGION || "us-east-1",
      process.env.COLLAB_GROUP_MEMBERSHIP_TABLE_NAME || "",
      revokeCollabAccessForSubs,
    ),
  );
  return defaultGroups;
}
