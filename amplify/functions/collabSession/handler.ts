import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  KMSServiceException,
  KMSClient,
  SignCommand,
} from "@aws-sdk/client-kms";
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
import {
  openCollabSession,
  type OpenCollabSessionArguments,
  type OpenCollabSessionResult,
} from "../shared/collabSession";

let documentClient: DynamoDBDocumentClient | undefined;
let kmsClient: KMSClient | undefined;

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function getDynamoDocumentClient(): DynamoDBDocumentClient {
  if (!documentClient) {
    documentClient = DynamoDBDocumentClient.from(
      new DynamoDBClient({
        region: requiredEnvironmentVariable("AWS_REGION"),
      }),
    );
  }
  return documentClient;
}

function getKmsClient(): KMSClient {
  if (!kmsClient) {
    kmsClient = new KMSClient({
      region: requiredEnvironmentVariable("AWS_REGION"),
    });
  }
  return kmsClient;
}

function createAccessRepository(
  documentClient: DynamoDBDocumentClient,
): DynamoCollabAccessRepository {
  const client: CollabDynamoClient = {
    get: (input) => documentClient.send(new GetCommand(input)),
    query: (input) => documentClient.send(new QueryCommand(input)),
  };
  return new DynamoCollabAccessRepository(
    client,
    createCollabAccessTableConfig(requiredEnvironmentVariable),
  );
}

function createMembershipStore(
  documentClient: DynamoDBDocumentClient,
): CollabGroupMembershipStore {
  const client: MembershipDynamoClient = {
    query: (input) => documentClient.send(new QueryCommand(input)),
    transactWrite: async (input) => {
      await documentClient.send(new TransactWriteCommand(input));
    },
  };
  return new CollabGroupMembershipStore(
    requiredEnvironmentVariable("COLLAB_GROUP_MEMBERSHIP_TABLE_NAME"),
    client,
  );
}

interface OpenCollabSessionResponse extends OpenCollabSessionResult {
  endpoint: string;
  authorizerName: string;
  tokenKeyName: string;
}

const handler: AppSyncResolverHandler<
  OpenCollabSessionArguments,
  OpenCollabSessionResponse
> = async (event) => {
  const { clientId, rooms } = event.arguments;
  if (
    typeof clientId !== "string" ||
    !Array.isArray(rooms) ||
    rooms.some((room) => typeof room !== "string")
  ) {
    throw new Error("Invalid collaboration session arguments");
  }

  const identity = event.identity;
  if (
    !identity ||
    !("sub" in identity) ||
    typeof identity.sub !== "string" ||
    !identity.sub
  ) {
    throw new Error("A Cognito user-pool identity is required");
  }
  const username =
    "username" in identity && typeof identity.username === "string"
      ? identity.username
      : undefined;

  const client = getDynamoDocumentClient();
  const repository = createAccessRepository(client);
  const memberships = createMembershipStore(client);

  const session = await openCollabSession(
    { clientId, rooms },
    { sub: identity.sub, username, liveGroups: [] },
    {
      repository,
      groupsForSub: (sub) => memberships.groupsForSub(sub),
      environment: requiredEnvironmentVariable("COLLAB_ENV"),
      sign: async (ticket) => {
        let signature: Uint8Array | undefined;
        try {
          const response = await getKmsClient().send(
            new SignCommand({
              KeyId: requiredEnvironmentVariable("COLLAB_TICKET_KEY_ARN"),
              Message: Buffer.from(ticket, "utf8"),
              MessageType: "RAW",
              SigningAlgorithm: "RSASSA_PKCS1_V1_5_SHA_256",
            }),
          );
          signature = response.Signature;
        } catch (error) {
          if (
            error instanceof KMSServiceException &&
            error.name === "ThrottlingException"
          ) {
            console.error("[collabSession] KMS Sign throttled");
          }
          throw error;
        }
        if (!signature) {
          throw new Error("KMS did not return a collaboration ticket signature");
        }
        return Buffer.from(signature).toString("base64");
      },
    },
  );

  return {
    ...session,
    endpoint: requiredEnvironmentVariable("COLLAB_IOT_ENDPOINT"),
    authorizerName: requiredEnvironmentVariable(
      "COLLAB_IOT_AUTHORIZER_NAME",
    ),
    tokenKeyName: requiredEnvironmentVariable("COLLAB_IOT_TOKEN_KEY_NAME"),
  };
};

export { handler };
