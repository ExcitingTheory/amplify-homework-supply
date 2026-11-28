/**
 * Reading units that belong to someone else, for the two places that need it:
 * the Community tab (other instructors' published units) and a co-author's
 * editor (a unit shared with them). Units are readable through the data API
 * only by their owner and admins, so these run in the section Lambda with its
 * IAM access, after checking the caller from the AppSync identity.
 */
import {
  isGrantFromUnitOwner,
  ownerMatchesUser,
} from "../../../src/utils/collaboratorGrants.js";
import type { GrantRecord } from "./collaboratorGrants";

/** Unit fields a list card or the editor needs (no embeddings or summaries). */
export const SHARED_UNIT_FIELDS = [
  "id",
  "_version",
  "owner",
  "identityId",
  "number",
  "name",
  "description",
  "contentVersion",
  "publishedContentVersion",
  "status",
  "timeLimitSeconds",
  "retryEnabled",
  "readableGroups",
  "writableGroups",
  "featuredImage",
  "featuredVideo",
  "thumbnail",
  "publishedAt",
  "isDraft",
  "requiredXP",
  "requiredBadgeId",
  "deletedAt",
  "createdAt",
  "updatedAt",
].join(" ");

export interface SharedUnit {
  id: string;
  owner?: string | null;
  status?: string | null;
  deletedAt?: string | null;
  [field: string]: unknown;
}

export interface UnitSharingStore {
  listPublishedUnits(): Promise<SharedUnit[]>;
  getUnit(id: string): Promise<SharedUnit | null>;
  listGrantsForUnit(unitId: string): Promise<GrantRecord[]>;
}

export interface UnitSharingCaller {
  userId: string;
  username: string;
  groups: string[];
}

function callerIdentifiers(caller: UnitSharingCaller): string[] {
  return [...new Set([caller.userId, caller.username].filter(Boolean))];
}

function ownedByCaller(unit: SharedUnit, caller: UnitSharingCaller): boolean {
  return ownerMatchesUser(unit.owner, caller.userId, caller.username);
}

/** Published units other people own, for instructors and admins to browse and fork. */
export async function listCommunityUnits(
  store: UnitSharingStore,
  caller: UnitSharingCaller,
): Promise<SharedUnit[]> {
  const canBrowse = caller.groups.some((group) => group === "Instructors" || group === "Admins");
  if (!canBrowse) throw new Error("Unauthorized: only instructors may browse community units");
  const units = await store.listPublishedUnits();
  return units.filter(
    (unit) =>
      unit &&
      unit.status === "PUBLISHED" &&
      !unit.deletedAt &&
      !ownedByCaller(unit, caller),
  );
}

/** A unit for its owner, an admin, or someone holding a grant its owner made. */
export async function getSharedUnit(
  store: UnitSharingStore,
  caller: UnitSharingCaller,
  args: { unitId?: unknown },
): Promise<SharedUnit> {
  const unitId = typeof args.unitId === "string" ? args.unitId : "";
  if (!unitId) throw new Error("unitId is required");
  const unit = await store.getUnit(unitId);
  if (!unit || unit.deletedAt) throw new Error("Unit not found");
  if (ownedByCaller(unit, caller) || caller.groups.includes("Admins")) return unit;
  const ids = callerIdentifiers(caller);
  const grants = await store.listGrantsForUnit(unitId);
  const granted = grants.some(
    (grant) =>
      ids.includes(grant.collaboratorId) && isGrantFromUnitOwner(grant.owner, unit.owner),
  );
  if (!granted) throw new Error("Unauthorized: this unit is not shared with you");
  return unit;
}
