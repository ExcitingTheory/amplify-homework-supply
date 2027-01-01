import { getAmplifyClient } from "./amplifyClient";

export async function bindPeerReviewStorageIdentity(gradeId: string): Promise<void> {
  const { data, errors } = await getAmplifyClient().mutations.bindPeerReviewStorageIdentity(
    { gradeId },
    { authMode: "identityPool" },
  );
  if (errors?.length || data !== true) {
    throw new Error(errors?.[0]?.message || "Failed to verify storage identity");
  }
}
