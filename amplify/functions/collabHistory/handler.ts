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
import {
  getUnitDraftUrl,
  type GetUnitDraftUrlArguments,
} from "../shared/unitDraftAccess";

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

/**
 * Resolves getCollabHistory and getUnitDraftUrl. Both check live access to a
 * collaboration document before signing short-lived S3 URLs.
 */
const handler: AppSyncResolverHandler<
  GetCollabHistoryArguments | GetUnitDraftUrlArguments,
  CollabHistoryResult | string | null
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
  const caller = { sub: identity.sub, username, liveGroups: [] };
  const access = {
    repository: new DynamoCollabAccessRepository(
      accessClient,
      createCollabAccessTableConfig(requiredEnvironmentVariable),
    ),
    groupsForSub: (sub: string) => memberships.groupsForSub(sub),
    presign: (key: string, expiresIn: number) =>
      getSignedUrl(getS3Client(), new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn,
      }),
  };

  // Amplify Gen 2 function handlers receive fieldName at the top level of the
  // event; AppSync direct resolvers put it under info. Accept both, like the
  // other multi-operation handlers.
  const fieldName =
    event.info?.fieldName ?? (event as { fieldName?: string }).fieldName;
  if (fieldName === "getUnitDraftUrl") {
    return getUnitDraftUrl(event.arguments as GetUnitDraftUrlArguments, caller, access);
  }
  return getCollabHistory(event.arguments as GetCollabHistoryArguments, caller, {
    ...access,
    getObject: async (key) => (await store.get(key))?.body ?? null,
    listKeys: (prefix, startAfter) => store.listKeys(prefix, startAfter),
    environment: requiredEnvironmentVariable("COLLAB_ENV"),
  });
};

export { handler };
