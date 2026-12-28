import {
  CognitoIdentityProviderClient,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";

let cognitoClient: CognitoIdentityProviderClient | null = null;

/**
 * Cognito identities of the students enrolled in a section. Enrollment is membership
 * of the section's learners group; disabled accounts are left out.
 */
export async function listSectionLearners(
  sectionId: string,
): Promise<{ sub: string; username?: string }[]> {
  const userPoolId = process.env.USER_POOL_ID;
  if (!userPoolId) throw new Error("USER_POOL_ID is not set");
  cognitoClient ??= new CognitoIdentityProviderClient({
    region: process.env.AWS_REGION || "us-east-1",
  });

  const learners = new Map<string, { sub: string; username?: string }>();
  let nextToken: string | undefined;
  try {
    do {
      const response: any = await cognitoClient.send(
        new ListUsersInGroupCommand({
          UserPoolId: userPoolId,
          GroupName: `section-${sectionId}-learners`,
          Limit: 60,
          NextToken: nextToken,
        }),
      );
      for (const user of response.Users ?? []) {
        if (user.Enabled === false) continue;
        const sub = user.Attributes?.find((a: any) => a.Name === "sub")?.Value;
        if (sub) learners.set(sub, { sub, username: user.Username });
      }
      nextToken = response.NextToken;
    } while (nextToken);
  } catch (error: any) {
    // A class with no learners group has no students to remind.
    if (
      error?.name === "ResourceNotFoundException" ||
      error?.name === "GroupNotFoundException"
    ) {
      return [];
    }
    throw error;
  }
  return [...learners.values()];
}
