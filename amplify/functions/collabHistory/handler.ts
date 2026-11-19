import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { AppSyncResolverHandler } from "aws-lambda";
import {
  DynamoCollabAccessRepository,
  type CollabDynamoClient,
} from "../shared/collabAccessRepository";
import { createCollabAccessTableConfig } from "../shared/collabRuntime";
import {
  CollabGroupMembershipStore,
  type MembershipDynamoClient,
} from "../section/groupMembership";
import { S3CollabObjectStore } from "../shared/collabAws";
import {
  getCollabHistory,
  type CollabHistoryResult,
  type GetCollabHistoryArguments,
} from "../shared/collabHistory";

let documentClient: DynamoDBDocumentClient | undefined;
let s3Client: S3Client | undefined;

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function getDocumentClient(): DynamoDBDocumentClient {
  documentClient ??= DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: requiredEnvironmentVariable("AWS_REGION") }),
  );
  return documentClient;
}

function getS3Client(): S3Client {
  s3Client ??= new S3Client({ region: requiredEnvironmentVariable("AWS_REGION") });
  return s3Client;
}

const handler: AppSyncResolverHandler<
  GetCollabHistoryArguments,
  CollabHistoryResult
> = async (event) => {
  const identity = event.identity;
  if (!identity || !("sub" in identity) || typeof identity.sub !== "string" || !identity.sub) {
    throw new Error("A Cognito user-pool identity is required");
  }
  const username =
    "username" in identity && typeof identity.username === "string"
      ? identity.username
      : undefined;

  const client = getDocumentClient();
  const accessClient: CollabDynamoClient = {
    get: (input) => client.send(new GetCommand(input)),
    query: (input) => client.send(new QueryCommand(input)),
  };
  const membershipClient: MembershipDynamoClient = {
    query: (input) => client.send(new QueryCommand(input)),
    transactWrite: async (input) => {
      await client.send(new TransactWriteCommand(input));
    },
  };
  const memberships = new CollabGroupMembershipStore(
    requiredEnvironmentVariable("COLLAB_GROUP_MEMBERSHIP_TABLE_NAME"),
    membershipClient,
  );
  const bucket = requiredEnvironmentVariable("COLLAB_BUCKET_NAME");
  const store = new S3CollabObjectStore(getS3Client(), bucket);

  return getCollabHistory(
    event.arguments,
    { sub: identity.sub, username, liveGroups: [] },
    {
      repository: new DynamoCollabAccessRepository(
        accessClient,
        createCollabAccessTableConfig(requiredEnvironmentVariable),
      ),
      groupsForSub: (sub) => memberships.groupsForSub(sub),
      getObject: async (key) => (await store.get(key))?.body ?? null,
      listKeys: (prefix, startAfter) => store.listKeys(prefix, startAfter),
      presign: (key, expiresIn) =>
        getSignedUrl(getS3Client(), new GetObjectCommand({ Bucket: bucket, Key: key }), {
          expiresIn,
        }),
      environment: requiredEnvironmentVariable("COLLAB_ENV"),
    },
  );
};

export { handler };
