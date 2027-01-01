import { describe, expect, it, vi } from "vitest";
import { bindPeerReviewStorageIdentity } from "./peerReviewStorageIdentity";

const config = {
  identityPoolId: "us-east-1:identity-pool",
  userPoolId: "us-east-1_pool",
  region: "us-east-1",
};
const identity = {
  cognitoIdentityPoolId: config.identityPoolId,
  cognitoIdentityId: "us-east-1:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  cognitoIdentityAuthType: "authenticated",
  cognitoIdentityAuthProvider: '"cognito-idp.us-east-1.amazonaws.com/us-east-1_pool","cognito-idp.us-east-1.amazonaws.com/us-east-1_pool:CognitoSignIn:owner-sub"',
};

function store(owner = "owner-sub::username") {
  return {
    getGrade: vi.fn().mockResolvedValue({ id: "grade", unitID: "unit", owner, _version: 3 }),
    updateGrade: vi.fn().mockResolvedValue({}),
  };
}

describe("peer review storage identity binding", () => {
  it("binds the authenticated owner's identity using a guarded grade update", async () => {
    const data = store();
    await bindPeerReviewStorageIdentity(data, "grade", identity, config);
    expect(data.updateGrade).toHaveBeenCalledWith({
      id: "grade",
      verifiedStorageIdentity: `owner-sub|${identity.cognitoIdentityId}`,
    }, 3);
  });

  it.each([
    ["another identity pool", { ...identity, cognitoIdentityPoolId: "other" }],
    ["unauthenticated credentials", { ...identity, cognitoIdentityAuthType: "unauthenticated" }],
    ["malformed identity", { ...identity, cognitoIdentityId: "../other" }],
    ["another user pool", { ...identity, cognitoIdentityAuthProvider: "cognito-idp.us-east-1.amazonaws.com/other:CognitoSignIn:owner-sub" }],
    ["ambiguous subjects", { ...identity, cognitoIdentityAuthProvider: `${identity.cognitoIdentityAuthProvider},"cognito-idp.us-east-1.amazonaws.com/us-east-1_pool:CognitoSignIn:other"` }],
  ])("rejects %s", async (_, caller) => {
    const data = store();
    await expect(bindPeerReviewStorageIdentity(data, "grade", caller, config)).rejects.toThrow();
    expect(data.updateGrade).not.toHaveBeenCalled();
  });

  it("rejects a caller who does not own the grade", async () => {
    const data = store("someone-else::username");
    await expect(bindPeerReviewStorageIdentity(data, "grade", identity, config)).rejects.toThrow();
    expect(data.updateGrade).not.toHaveBeenCalled();
  });
});
