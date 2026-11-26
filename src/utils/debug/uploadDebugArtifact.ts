/**
 * Upload debug artifact to S3 for support analysis
 *
 * Uploads diagnostic snapshots to the signed-in user's private folder
 * (private/{identityId}/debug/) and returns a short-lived presigned URL for
 * the support message. Snapshots can contain student work and names, so they
 * must never go to public/ (guest-readable and served by the public CDN).
 * Auth tokens are stripped from storage and contexts before upload.
 * After the link expires, support can still open the file in the S3 console
 * using the returned key.
 */

import { uploadData, getUrl } from 'aws-amplify/storage';
import { StateSnapshot } from './StateSnapshot';
import { sanitizeSnapshot } from './supportReport';

/** Presigned URLs are signed with temporary Cognito credentials, so they
 * stop working when those credentials expire (about an hour) anyway. */
const LINK_EXPIRY_SECONDS = 60 * 60;

/**
 * Upload debug artifact to S3 and generate signed URL
 *
 * @param snapshot - State snapshot to upload
 * @returns Promise with S3 key and signed URL (expires within an hour)
 */
export async function uploadDebugArtifact(
  snapshot: StateSnapshot
): Promise<{ key: string; url: string }> {
  try {
    // Create filename with timestamp
    const timestamp = snapshot.timestamp;
    const filename = `diagnostic-${timestamp}.json`;

    // Strip tokens, then convert snapshot to JSON blob
    const json = JSON.stringify(sanitizeSnapshot(snapshot), null, 2);
    const blob = new Blob([json], { type: 'application/json' });

    console.log('[DebugArtifact] Uploading to S3:', filename);

    // Upload to the user's private folder (owner-only access)
    const uploadOperation = uploadData({
      path: ({ identityId }) => `private/${identityId}/debug/${filename}`,
      data: blob,
      options: {
        contentType: 'application/json',
      },
    });

    // Wait for upload to complete
    const result = await uploadOperation.result;
    const key = result.path;
    console.log('[DebugArtifact] Upload completed:', key);

    const urlResult = await getUrl({
      path: key,
      options: {
        expiresIn: LINK_EXPIRY_SECONDS,
      },
    });

    const signedUrl = urlResult.url.href;
    console.log('[DebugArtifact] Generated signed URL (expires within an hour)');

    return {
      key,
      url: signedUrl,
    };

  } catch (error) {
    console.error('[DebugArtifact] Upload failed:', error);
    throw new Error(
      error instanceof Error
        ? `Failed to upload debug artifact: ${error.message}`
        : 'Failed to upload debug artifact: Unknown error'
    );
  }
}

/**
 * Check if debug artifact uploads are enabled
 * (Always true if Storage is configured)
 */
export function isDebugArtifactUploadEnabled(): boolean {
  return typeof window !== 'undefined';
}
