import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  paginateQuery,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { Handler } from "aws-lambda";
import {
  DynamoCollabAccessRepository,
  type CollabDynamoClient,
} from "../shared/collabAccessRepository";
import {
  CollabGroupMembershipStore,
  type MembershipDynamoClient,
} from "../section/groupMembership";
import { createCollabAccessTableConfig } from "../shared/collabRuntime";
import {
  authorizeCollabMqttConnection,
  type CollabIotAuthorizerEvent,
  type CollabIotAuthorizerResponse,
} from "../shared/collabIotAuthorizer";
import {
  CollabConnectionsStore,
  type CollabConnectionsDynamoClient,
} from "../shared/collabConnections";
import { recordCollabTicketUsage } from "../shared/collabTicketUsage";

let documentClient: DynamoDBDocumentClient | undefined;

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

const handler: Handler<
  CollabIotAuthorizerEvent,
  CollabIotAuthorizerResponse
> = async (event) => {
  const client = getDynamoDocumentClient();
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
  const connectionsClient: CollabConnectionsDynamoClient = {
    queryPages: (input) => paginateQuery({ client }, input),
    transactWrite: (input) => client.send(new TransactWriteCommand(input)),
  };
  const groups = new CollabGroupMembershipStore(
    requiredEnvironmentVariable("COLLAB_GROUP_MEMBERSHIP_TABLE_NAME"),
    membershipClient,
  );
  const repository = new DynamoCollabAccessRepository(
    accessClient,
    createCollabAccessTableConfig(requiredEnvironmentVariable),
  );

  return authorizeCollabMqttConnection(
    event,
    {
      repository,
      connectionStore: new CollabConnectionsStore(
        requiredEnvironmentVariable("COLLAB_CONNECTIONS_TABLE_NAME"),
        requiredEnvironmentVariable("COLLAB_CONNECTION_LOOKUP_TABLE_NAME"),
        connectionsClient,
      ),
      recordTicketUse: (usage) =>
        recordCollabTicketUsage(
          requiredEnvironmentVariable("COLLAB_TICKET_JTI_TABLE_NAME"),
          usage,
          { put: (input) => client.send(new PutCommand(input)) },
        ),
      groupsForSub: (sub) => groups.groupsForSub(sub),
      environment: requiredEnvironmentVariable("COLLAB_ENV"),
      region: requiredEnvironmentVariable("COLLAB_IOT_REGION"),
      accountId: requiredEnvironmentVariable("COLLAB_IOT_ACCOUNT_ID"),
    },
    requiredEnvironmentVariable("COLLAB_IOT_TOKEN_KEY_NAME"),
  );
};

export { handler };
