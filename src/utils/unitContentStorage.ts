import { uploadData, downloadData, list } from "aws-amplify/storage";
import { fetchAuthSession } from "aws-amplify/auth";
import { extractTextFromLexical } from "./extractTextFromLexical";
import { getAmplifyClient } from "./amplifyClient";
import {
  unitDraftKey,
  unitHistoryKey,
  unitHistoryPrefix,
  unitPlainTextKey,
} from "./unitDraftPaths";
import { withoutTransientNodes } from "./transientLexicalNodes";

/**
 * S3 key helpers. Drafts, history and plain text sit in the owner's private/
 * folder (see unitDraftPaths); identityId comes from Unit.identityId.
 */
const draftKey = unitDraftKey;
const historyKey = unitHistoryKey;
const plainTextKey = unitPlainTextKey;
/**
 * Phase 6: published content lives under the type-scoped CDN path.
 * identityId is intentionally excluded — the publishUnit Lambda writes here
 * using its IAM execution role (no Cognito identity needed).
 */
function publishedKey(unitId: string): string {
  return `protected/units/${unitId}/published.json`;
}

/**
 * Save draft content to S3.
 * Called by saveEditorContent in unitContext.
 */
export async function saveDraftContent(
  identityId: string,
  unitId: string,
  content: string,
): Promise<void> {
  await uploadData({
    path: draftKey(identityId, unitId),
    // A save made while ghost text was on screen would store it.
    data: withoutTransientNodes(content),
    options: { contentType: "application/json" },
  }).result;
}

/**
 * Publish: write a history snapshot only.
 *
 * Phase 6: writing to the CDN path (protected/units/{id}/published.json)
 * is handled exclusively by the publishUnit Lambda, which runs under its
 * IAM execution role and also rewrites media paths. Callers in unitContext
 * should call client.mutations.publishUnit({ unitId }) instead.
 *
 * This function is kept for the history-snapshot side-effect and for any
 * callers that haven't been migrated yet.
 */
export async function publishContent(
  identityId: string,
  unitId: string,
  contentVersion: number,
): Promise<void> {
  // Read the owner's current draft from their private folder
  const draftResult = await downloadData({ path: draftKey(identityId, unitId) })
    .result;
  const draftContent = await draftResult.body.text();

  // Only write history snapshot — published.json is written by the publishUnit Lambda
  try {
    await uploadData({
      path: historyKey(identityId, unitId, contentVersion),
      data: draftContent,
      options: { contentType: "application/json" },
    }).result;
  } catch (err) {
    console.error("[unitContentStorage] History snapshot failed:", err);
  }

  // Write plain text for embedding generation and full-text search
  try {
    const plainText = extractTextFromLexical(draftContent);
    if (plainText) {
      await uploadData({
        path: plainTextKey(identityId, unitId),
        data: plainText,
        options: { contentType: "text/plain" },
      }).result;
    }
  } catch (err) {
    console.error("[unitContentStorage] Plain text write failed:", err);
  }
}

/** The signed-in user's Cognito identity id, or null when signed out. */
async function currentIdentityId(): Promise<string | null> {
  try {
    return (await fetchAuthSession()).identityId ?? null;
  } catch {
    return null;
  }
}

/**
 * Read a draft the caller does not own. The getUnitDraftUrl query checks that
 * the caller may edit or review the unit (co-author, the unit's instructor
 * groups or an admin) and answers with a short-lived signed URL, or null when
 * they may not.
 *
 * Returns undefined when there is no draft for this caller (no access, or the
 * unit has none yet), so the caller can show the published copy instead, and
 * null when the draft could not be fetched right now.
 */
async function loadSharedDraft(
  unitId: string,
): Promise<string | null | undefined> {
  let url: string | null | undefined;
  try {
    const { data, errors } = await getAmplifyClient().queries.getUnitDraftUrl({
      unitId,
    });
    if (errors?.length) return null;
    url = data;
  } catch {
    return null;
  }
  if (!url) return undefined;
  try {
    const res = await fetch(url);
    // S3 answers 403 for a missing key when the signer cannot list the bucket.
    if (res.status === 403 || res.status === 404) return undefined;
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** Published content, from CloudFront when configured. */
async function loadPublished(unitId: string): Promise<string | null> {
  // Phase 6: published content is fetched from CloudFront.
  // The browser automatically sends the CloudFront-Policy / CloudFront-Signature /
  // CloudFront-Key-Pair-Id cookies set by app/providers.tsx at login.
  const cdnDomain = process.env.NEXT_PUBLIC_CDN_DOMAIN;
  if (!cdnDomain) {
    // Fallback: read via Amplify Storage (no CDN available, e.g. local dev)
    try {
      const result = await downloadData({ path: publishedKey(unitId) }).result;
      return await result.body.text();
    } catch {
      return null;
    }
  }

  try {
    const url = `https://${cdnDomain}/${publishedKey(unitId)}`;
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Load content from S3 / CDN.
 *
 * 'draft': the owner reads their private draft directly. Anyone else asks the
 * server for it (loadSharedDraft) and gets the published copy when they have
 * no access or no draft exists yet.
 * 'published': fetched from CloudFront using the signed cookie issued at login.
 *
 * identityId is the unit owner's (Unit.identityId). It is unused for
 * 'published' to keep the caller signature stable.
 */
export async function loadContent(
  identityId: string,
  unitId: string,
  variant: "draft" | "published",
): Promise<string | null> {
  if (variant === "draft") {
    if ((await currentIdentityId()) === identityId) {
      try {
        const result = await downloadData({ path: draftKey(identityId, unitId) })
          .result;
        return await result.body.text();
      } catch {
        return null;
      }
    }
    const shared = await loadSharedDraft(unitId);
    if (shared !== undefined) return shared;
  }
  return loadPublished(unitId);
}

/**
 * Load a specific historical version.
 */
export async function loadHistoryVersion(
  identityId: string,
  unitId: string,
  version: number,
): Promise<string | null> {
  try {
    const result = await downloadData({
      path: historyKey(identityId, unitId, version),
    }).result;
    return await result.body.text();
  } catch {
    return null;
  }
}

/**
 * Restore a historical version to draft.
 * Does NOT publish — instructor must explicitly publish after reviewing.
 */
export async function restoreVersion(
  identityId: string,
  unitId: string,
  version: number,
): Promise<boolean> {
  const content = await loadHistoryVersion(identityId, unitId, version);
  if (!content) return false;
  await saveDraftContent(identityId, unitId, content);
  return true;
}

/**
 * List all version history entries for a unit.
 * Returns version numbers in descending order (newest first).
 */
export async function listVersionHistory(
  identityId: string,
  unitId: string,
): Promise<number[]> {
  try {
    const result = await list({ path: unitHistoryPrefix(identityId, unitId) });
    const versions = result.items
      .map((item) => {
        const match = item.path.match(/\/v(\d+)\.json$/);
        return match ? parseInt(match[1], 10) : null;
      })
      .filter((v): v is number => v != null)
      .sort((a, b) => b - a);
    return versions;
  } catch {
    return [];
  }
}

// Re-export key helpers for server-side usage
export { draftKey, publishedKey, historyKey };

/** S3 key for unit thumbnail image */
function thumbnailKey(unitId: string): string {
  return `protected/units/${unitId}/thumbnail.png`;
}

/**
 * Upload a unit thumbnail image (PNG blob) to S3.
 * Returns the S3 key for storing in Unit.thumbnail.
 */
export async function saveThumbnail(
  unitId: string,
  blob: Blob,
): Promise<string> {
  const key = thumbnailKey(unitId);
  await uploadData({
    path: key,
    data: blob,
    options: { contentType: "image/png" },
  }).result;
  return key;
}
