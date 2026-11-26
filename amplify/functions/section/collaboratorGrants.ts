/**
 * Granting and revoking unit collaborator access (CollaboratorAccess).
 *
 * The data API no longer lets users write grants: before, any signed-in user
 * could create a grant naming themselves on any unit and get live edit
 * access. These run in the section Lambda with its IAM access, after checking
 * the caller from the AppSync identity (never from arguments).
 *
 * Rules (unchanged from the old server action, now enforced):
 * - Sharing: the unit's owner, an admin, or someone holding an edit grant the
 *   owner made. The grantee must be an instructor or admin, and can't be the
 *   caller or the owner.
 * - Revoking: the unit's owner, an admin, or the collaborator leaving.
 * Every grant is written with `owner` set to the unit's owner, which is what
 * the access checks look for (see src/utils/collaboratorGrants.ts).
 */

import {
  isGrantFromUnitOwner,
  ownerMatchesUser,
} from "../../../src/utils/collaboratorGrants.js";

export type GrantPermission = "READ" | "EDIT";

export interface GrantRecord {
  id: string;
  unitID: string;
  collaboratorId: string;
  permission: string;
  owner?: string | null;
  grantedBy?: string | null;
  grantedAt?: string | null;
}

export interface GrantCaller {
  sub: string;
  username?: string;
  groups: string[];
}

export interface GrantStore {
  getUnitOwner(unitId: string): Promise<string | null>;
  listGrantsForUnit(unitId: string): Promise<GrantRecord[]>;
  getGrant(id: string): Promise<GrantRecord | null>;
  createGrant(input: Omit<GrantRecord, "id">): Promise<GrantRecord>;
  updateGrant(input: Partial<GrantRecord> & { id: string }): Promise<GrantRecord>;
  deleteGrant(id: string): Promise<void>;
  /** Cognito groups of a user, by username. */
  getUserGroups(username: string): Promise<string[]>;
}

const isAdmin = (caller: GrantCaller) => caller.groups.includes("Admins");

function callerIds(caller: GrantCaller): Set<string> {
  const ids = new Set<string>([caller.sub]);
  if (caller.username) {
    ids.add(caller.username);
    ids.add(`${caller.sub}::${caller.username}`);
  }
  return ids;
}

export async function grantCollaboratorAccess(
  store: GrantStore,
  caller: GrantCaller,
  args: { unitId?: string; collaboratorId?: string; permission?: string },
): Promise<GrantRecord> {
  const unitId = args.unitId?.trim();
  const collaboratorId = args.collaboratorId?.trim();
  const permission = args.permission;
  if (!unitId || !collaboratorId) {
    throw new Error("Unit and collaborator are required");
  }
  if (permission !== "READ" && permission !== "EDIT") {
    throw new Error("Permission must be READ or EDIT");
  }

  const unitOwner = await store.getUnitOwner(unitId);
  if (!unitOwner) throw new Error("Unit not found");

  const grants = await store.listGrantsForUnit(unitId);
  const mine = callerIds(caller);
  const isOwner = ownerMatchesUser(unitOwner, caller.sub, caller.username);
  const isEditor = grants.some(
    (grant) =>
      mine.has(grant.collaboratorId) &&
      grant.permission === "EDIT" &&
      isGrantFromUnitOwner(grant.owner, unitOwner),
  );
  if (!isOwner && !isAdmin(caller) && !isEditor) {
    throw new Error(
      "Unauthorized: only the unit's owner, an admin or an edit collaborator can share it",
    );
  }

  if (mine.has(collaboratorId)) {
    throw new Error("Cannot grant access to yourself");
  }
  if (ownerMatchesUser(unitOwner, collaboratorId, collaboratorId)) {
    throw new Error("Cannot grant access to the unit owner");
  }
  const granteeGroups = await store.getUserGroups(collaboratorId);
  if (!granteeGroups.includes("Instructors") && !granteeGroups.includes("Admins")) {
    throw new Error("Collaborators must be in the Instructors group");
  }

  const grantedBy = caller.username || caller.sub;
  const grantedAt = new Date().toISOString();
  const existing = grants.find((grant) => grant.collaboratorId === collaboratorId);
  if (existing) {
    if (
      existing.permission === permission &&
      isGrantFromUnitOwner(existing.owner, unitOwner)
    ) {
      throw new Error("User already has this access level");
    }
    // Also re-issues an old grant under the unit's owner so it counts again.
    return store.updateGrant({
      id: existing.id,
      permission,
      owner: unitOwner,
      grantedBy,
      grantedAt,
    });
  }

  return store.createGrant({
    unitID: unitId,
    collaboratorId,
    permission,
    owner: unitOwner,
    grantedBy,
    grantedAt,
  });
}

export async function revokeCollaboratorAccess(
  store: GrantStore,
  caller: GrantCaller,
  args: { collaboratorAccessId?: string },
): Promise<{ id: string }> {
  const id = args.collaboratorAccessId?.trim();
  if (!id) throw new Error("Collaborator access id is required");

  const grant = await store.getGrant(id);
  if (!grant) throw new Error("Collaborator access not found");

  const unitOwner = await store.getUnitOwner(grant.unitID);
  const isOwner = ownerMatchesUser(unitOwner, caller.sub, caller.username);
  const isSelf = callerIds(caller).has(grant.collaboratorId);
  if (!isOwner && !isAdmin(caller) && !isSelf) {
    throw new Error("Unauthorized: you can't revoke this access");
  }

  await store.deleteGrant(grant.id);
  return { id: grant.id };
}
