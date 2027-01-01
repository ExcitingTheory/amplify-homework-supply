import { listBlockResponses, submissionKeysFor } from "../../../src/utils/studentResponses";
import { authorizePeerReview, type PeerReviewReadStore } from "./peerReviewAccess";
import { isAllowedSubmissionKey } from "./submissionKeys";

export function peerReviewSubmissionKeys(
  gradeData: unknown,
  responses: readonly unknown[],
): Set<string> {
  const parsed = typeof gradeData === "string" ? JSON.parse(gradeData) : gradeData;
  if (parsed != null && (typeof parsed !== "object" || Array.isArray(parsed))) {
    throw new Error("Invalid peer review grade data");
  }
  const legacy = Object.values(parsed ?? {}).flatMap((block) =>
    listBlockResponses(block).map((entry) => entry.record),
  );
  return new Set(submissionKeysFor([...responses, ...legacy]));
}

export async function authorizePeerReviewSubmissionKeys(
  store: PeerReviewReadStore,
  roomId: string,
  userId: string,
  keys: unknown,
  getResponse: (id: string) => Promise<Record<string, unknown> | null>,
): Promise<string[]> {
  if (
    !Array.isArray(keys) || keys.length === 0 || keys.length > 100 ||
    keys.some((key) => typeof key !== "string" || key.length > 2048)
  ) {
    throw new Error("Invalid peer review attachment request");
  }
  const { room, grade } = await authorizePeerReview(store, roomId, userId);
  const binding = typeof grade.verifiedStorageIdentity === "string"
    ? grade.verifiedStorageIdentity.split("|")
    : [];
  const [subject, identityId] = binding;
  if (
    binding.length !== 2 || !subject || !identityId ||
    room.ownerId !== subject ||
    typeof grade.owner !== "string" ||
    (grade.owner !== subject && !grade.owner.startsWith(`${subject}::`)) ||
    !/^[a-z]{2}(?:-gov)?-[a-z]+-\d:[0-9a-f-]{36}$/.test(identityId)
  ) {
    throw new Error("Peer review attachments require a verified owner identity");
  }
  const uniqueKeys = [...new Set<string>(keys)];
  const allowed = peerReviewSubmissionKeys(grade.data, []);
  const pending = new Set(uniqueKeys.filter((key) => !allowed.has(key)));
  if (pending.size) {
    const responses = await store.listResponses(grade.id);
    let reads = 0;
    for (const response of responses) {
      if (!response || typeof response !== "object") continue;
      const candidates = peerReviewSubmissionKeys(null, [response]);
      if (![...candidates].some((key) => pending.has(key))) continue;
      const id = (response as Record<string, unknown>).id;
      if (typeof id !== "string" || !id || ++reads > 200) {
        throw new Error("Unable to verify peer review attachment");
      }
      const current = await getResponse(id);
      if (current?.gradeID !== grade.id) continue;
      for (const key of peerReviewSubmissionKeys(null, [current])) {
        allowed.add(key);
        pending.delete(key);
      }
      if (!pending.size) break;
    }
  }
  const prefix = `private/${identityId}/`;
  if (uniqueKeys.some((key) =>
    !allowed.has(key) ||
    !isAllowedSubmissionKey(key, prefix) ||
    key.length <= prefix.length ||
    !/^[A-Za-z0-9_./:-]+$/.test(key)
  )) {
    throw new Error("Unauthorized peer review attachment");
  }
  const latest = await authorizePeerReview(store, roomId, userId);
  if (
    latest.grade.id !== grade.id ||
    latest.room.ownerId !== subject ||
    latest.grade.owner !== grade.owner ||
    latest.grade.verifiedStorageIdentity !== grade.verifiedStorageIdentity ||
    JSON.stringify(latest.grade.data) !== JSON.stringify(grade.data)
  ) {
    throw new Error("Peer review changed while verifying attachments");
  }
  return uniqueKeys;
}
