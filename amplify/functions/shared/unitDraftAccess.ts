import {
  evaluateCollabAccess,
  type CollabAccessRepository,
  type CollabIdentity,
} from "./collabAccess";
import { parseCollabDocKey } from "./collabTicket";
import { unitDraftKey } from "../../../src/utils/unitDraftPaths.js";

/** Long enough for the editor to fetch the draft once after asking. */
export const UNIT_DRAFT_URL_TTL_SECONDS = 60;

const IDENTITY_ID = /^[\w-]+:[\w-]+$/;

export interface GetUnitDraftUrlArguments {
  unitId: string;
}

export interface UnitDraftUrlDependencies {
  repository: CollabAccessRepository;
  groupsForSub(sub: string): Promise<string[]>;
  presign(key: string, expiresInSeconds: number): Promise<string>;
}

/**
 * A short-lived signed URL for a unit's draft, which lives in the owner's
 * private folder. For people who may open the unit's live document without
 * owning it: co-authors the owner granted, the unit's instructor groups and
 * admins. Learners are not among them (see unitAccess in collabAccess.ts);
 * they read the published copy.
 *
 * Returns null when the caller may not read the draft, so the editor shows
 * the published copy instead. The URL is signed whether or not a draft has
 * been saved yet; fetching a missing one fails, which the client treats the
 * same way.
 */
export async function getUnitDraftUrl(
  args: GetUnitDraftUrlArguments,
  caller: CollabIdentity,
  dependencies: UnitDraftUrlDependencies,
): Promise<string | null> {
  if (!caller.sub) {
    throw new Error("A Cognito subject is required to read a unit draft");
  }
  const document = parseCollabDocKey(`unit:${args.unitId}`);
  const liveGroups = await dependencies.groupsForSub(caller.sub);
  const mode = await evaluateCollabAccess(
    dependencies.repository,
    { ...caller, liveGroups },
    document,
  );
  if (!mode) return null;

  const unit = await dependencies.repository.getUnit(document.docId);
  const identityId = unit?.identityId;
  if (typeof identityId !== "string" || !IDENTITY_ID.test(identityId)) {
    return null;
  }
  return dependencies.presign(
    unitDraftKey(identityId, document.docId),
    UNIT_DRAFT_URL_TTL_SECONDS,
  );
}
