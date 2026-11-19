import {
  CognitoIdentityProviderClient,
  ListGroupsCommand,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { Handler } from "aws-lambda";
import {
  CollabGroupMembershipStore,
  type MembershipDynamoClient,
} from "../section/groupMembership";

const SECTION_GROUP_PATTERN = /^section-.+-(?:instructors|learners)$/;

export function isCollabGroup(groupName: string): boolean {
  return groupName === "Admins" || SECTION_GROUP_PATTERN.test(groupName);
}

let cognitoClient: CognitoIdentityProviderClient | undefined;
let documentClient: DynamoDBDocumentClient | undefined;
let lambdaClient: LambdaClient | undefined;

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function getCognitoClient(): CognitoIdentityProviderClient {
  cognitoClient ??= new CognitoIdentityProviderClient({
    region: requiredEnvironmentVariable("AWS_REGION"),
  });
  return cognitoClient;
}

function getDocumentClient(): DynamoDBDocumentClient {
  documentClient ??= DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: requiredEnvironmentVariable("AWS_REGION") }),
  );
  return documentClient;
}

function getLambdaClient(): LambdaClient {
  lambdaClient ??= new LambdaClient({
    region: requiredEnvironmentVariable("AWS_REGION"),
  });
  return lambdaClient;
}

function createMembershipStore(): CollabGroupMembershipStore {
  const client = getDocumentClient();
  const adapter: MembershipDynamoClient = {
    query: (input) => client.send(new QueryCommand(input)),
    transactWrite: async (input) => {
      await client.send(new TransactWriteCommand(input));
    },
  };
  return new CollabGroupMembershipStore(
    requiredEnvironmentVariable("COLLAB_GROUP_MEMBERSHIP_TABLE_NAME"),
    adapter,
  );
}

async function listGroupMembers(
  userPoolId: string,
  groupName: string,
): Promise<string[]> {
  const subs = new Set<string>();
  let nextToken: string | undefined;

  do {
    const response = await getCognitoClient().send(
      new ListUsersInGroupCommand({
        UserPoolId: userPoolId,
        GroupName: groupName,
        Limit: 60,
        NextToken: nextToken,
      }),
    );

    for (const user of response.Users ?? []) {
      if (user.Enabled === false) continue;
      const sub = user.Attributes?.find(
        (attribute) => attribute.Name === "sub",
      )?.Value;
      if (!sub) {
        throw new Error(
          `Cognito user in ${groupName} has no sub attribute`,
        );
      }
      subs.add(sub);
    }
    nextToken = response.NextToken;
  } while (nextToken);

  return [...subs];
}

async function revokeRemovedMembers(subs: string[]): Promise<void> {
  for (let index = 0; index < subs.length; index += 100) {
    const batch = subs.slice(index, index + 100);
    const response = await getLambdaClient().send(
      new InvokeCommand({
        FunctionName: requiredEnvironmentVariable(
          "COLLAB_REVOKER_FUNCTION_NAME",
        ),
        InvocationType: "RequestResponse",
        Payload: Buffer.from(JSON.stringify({ action: "revoke", subs: batch })),
      }),
    );
    if (response.FunctionError) {
      const details = response.Payload
        ? new TextDecoder().decode(response.Payload)
        : "no response payload";
      throw new Error(`collabRevoker invocation failed: ${details}`);
    }
  }
}

export const handler: Handler = async () => {
  const userPoolId = requiredEnvironmentVariable("USER_POOL_ID");
  const memberships = createMembershipStore();
  const removedSubs = new Set<string>();
  let groupCount = 0;
  let memberCount = 0;
  let nextToken: string | undefined;

  do {
    const response = await getCognitoClient().send(
      new ListGroupsCommand({
        UserPoolId: userPoolId,
        Limit: 60,
        NextToken: nextToken,
      }),
    );

    for (const group of response.Groups ?? []) {
      const groupName = group.GroupName;
      if (!groupName || !isCollabGroup(groupName)) continue;

      const subs = await listGroupMembers(userPoolId, groupName);
      const result = await memberships.reconcileGroup(groupName, subs);
      result.removed.forEach((sub) => removedSubs.add(sub));
      groupCount++;
      memberCount += subs.length;
    }
    nextToken = response.NextToken;
  } while (nextToken);

  await revokeRemovedMembers([...removedSubs]);
  const result = {
    groups: groupCount,
    members: memberCount,
    revokedUsers: removedSubs.size,
  };
  console.log(
    "[collabGroupReconcile] Completed collaboration group reconciliation",
    result,
  );
  return result;
};
