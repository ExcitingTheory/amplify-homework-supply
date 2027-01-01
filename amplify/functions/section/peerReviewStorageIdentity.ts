import type { StoredGrade } from "./gradeWrites";

interface IdentityPoolCaller {
  cognitoIdentityPoolId?: unknown;
  cognitoIdentityId?: unknown;
  cognitoIdentityAuthType?: unknown;
  cognitoIdentityAuthProvider?: unknown;
}

interface IdentityBindingStore {
  getGrade(id: string): Promise<StoredGrade | null>;
  updateGrade(
    input: Record<string, unknown>,
    expectedVersion: number | null | undefined,
  ): Promise<StoredGrade>;
}

const SUBJECT = /^[A-Za-z0-9-]{1,128}$/;
const IDENTITY = /^[a-z]{2}(?:-gov)?-[a-z]+-\d:[0-9a-f-]{36}$/;

export async function bindPeerReviewStorageIdentity(
  store: IdentityBindingStore,
  gradeId: string,
  identity: IdentityPoolCaller,
  config: { identityPoolId: string; userPoolId: string; region: string },
): Promise<void> {
  if (
    !gradeId || gradeId.length > 200 ||
    !config.identityPoolId || !config.userPoolId || !config.region ||
    identity.cognitoIdentityPoolId !== config.identityPoolId ||
    identity.cognitoIdentityAuthType !== "authenticated" ||
    typeof identity.cognitoIdentityId !== "string" ||
    !IDENTITY.test(identity.cognitoIdentityId) ||
    typeof identity.cognitoIdentityAuthProvider !== "string"
  ) {
    throw new Error("Unable to verify storage identity");
  }
  const provider = `cognito-idp.${config.region}.amazonaws.com/${config.userPoolId}:CognitoSignIn:`;
  const subjects = identity.cognitoIdentityAuthProvider.split(",")
    .map((value) => value.trim().replace(/^"|"$/g, ""))
    .filter((value) => value.startsWith(provider))
    .map((value) => value.slice(provider.length));
  if (subjects.length !== 1 || !SUBJECT.test(subjects[0])) {
    throw new Error("Unable to verify storage identity");
  }
  const grade = await store.getGrade(gradeId);
  const subject = subjects[0];
  if (
    !grade || grade._deleted ||
    typeof grade.owner !== "string" ||
    (grade.owner !== subject && !grade.owner.startsWith(`${subject}::`))
  ) {
    throw new Error("Unauthorized storage identity binding");
  }
  const binding = `${subject}|${identity.cognitoIdentityId}`;
  if (grade.verifiedStorageIdentity === binding) return;
  await store.updateGrade({ id: grade.id, verifiedStorageIdentity: binding }, grade._version);
}
