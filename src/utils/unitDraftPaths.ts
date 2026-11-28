/**
 * Storage keys for a unit's working copy: the draft, its version history and
 * the plain-text extract used for search.
 *
 * These live in the owner's private/ folder, which only the owner's identity
 * and server code can read. Co-authors and admins reach a draft through the
 * getUnitDraftUrl query, which checks access first and returns a short-lived
 * signed URL. Learners never get one: they read published content from
 * protected/units/{unitId}/published.json through the CDN.
 *
 * Shared by the browser client, the Next.js server and the Lambdas, so it must
 * stay free of runtime dependencies. The IAM patterns in amplify/backend.ts
 * (private/{star}/units/{star}/draft.json) must match draftKey below.
 */

/** Folder that holds one unit's working copy. */
export function unitDraftPrefix(identityId: string, unitId: string): string {
  return `private/${identityId}/units/${unitId}/`;
}

/** The current draft (Lexical JSON). */
export function unitDraftKey(identityId: string, unitId: string): string {
  return `${unitDraftPrefix(identityId, unitId)}draft.json`;
}

/** Folder of published snapshots, one file per content version. */
export function unitHistoryPrefix(identityId: string, unitId: string): string {
  return `${unitDraftPrefix(identityId, unitId)}history/`;
}

/** Snapshot of the draft as it was published at `version`. */
export function unitHistoryKey(
  identityId: string,
  unitId: string,
  version: number,
): string {
  return `${unitHistoryPrefix(identityId, unitId)}v${version}.json`;
}

/** Plain-text extract of the draft for search and embeddings. */
export function unitPlainTextKey(identityId: string, unitId: string): string {
  return `${unitDraftPrefix(identityId, unitId)}plain.txt`;
}
