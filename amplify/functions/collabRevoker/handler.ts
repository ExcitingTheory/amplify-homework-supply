import { DynamoDBClient, type AttributeValue } from "@aws-sdk/client-dynamodb";
import {
  DeleteConnectionCommand,
  type IoTDataPlaneClient,
} from "@aws-sdk/client-iot-data-plane";
import {
  DynamoDBDocumentClient,
  GetCommand,
  paginateQuery,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { DynamoDBStreamEvent, Handler } from "aws-lambda";
import { DynamoCollabAccessRepository } from "../shared/collabAccessRepository";
import { createIotDataPlaneClient, IotCollabPublisher } from "../shared/collabAws";
import { CollabConnectionsStore } from "../shared/collabConnections";
import {
  docKeysForCollabStreamChange,
  revokeCollabAccess,
  type CollabRevocationDependencies,
  type CollabStreamTableKind,
  type RevokeCollabAccessInput,
} from "../shared/collabRevocation";
import { createCollabAccessTableConfig } from "../shared/collabRuntime";
import { CollabGroupMembershipStore } from "../section/groupMembership";

export interface CollabRevokeRequest extends RevokeCollabAccessInput {
  action: "revoke";
}

let documentClient: DynamoDBDocumentClient | undefined;
let iotClient: IoTDataPlaneClient | undefined;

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

function getIotClient(): IoTDataPlaneClient {
  iotClient ??= createIotDataPlaneClient(
    requiredEnvironmentVariable("AWS_REGION"),
    requiredEnvironmentVariable("COLLAB_IOT_ENDPOINT"),
  );
  return iotClient;
}

function createDependencies(): CollabRevocationDependencies {
  const client = getDocumentClient();
  const iot = getIotClient();
  const publisher = new IotCollabPublisher(iot);
  const memberships = new CollabGroupMembershipStore(
    requiredEnvironmentVariable("COLLAB_GROUP_MEMBERSHIP_TABLE_NAME"),
    {
      query: (input) => client.send(new QueryCommand(input)),
      transactWrite: async (input) => {
        await client.send(new TransactWriteCommand(input));
      },
    },
  );
  return {
    connections: new CollabConnectionsStore(
      requiredEnvironmentVariable("COLLAB_CONNECTIONS_TABLE_NAME"),
      requiredEnvironmentVariable("COLLAB_CONNECTION_LOOKUP_TABLE_NAME"),
      {
        queryPages: (input) => paginateQuery({ client }, input),
        transactWrite: (input) => client.send(new TransactWriteCommand(input)),
      },
    ),
    repository: new DynamoCollabAccessRepository(
      {
        get: (input) => client.send(new GetCommand(input)),
        query: (input) => client.send(new QueryCommand(input)),
      },
      createCollabAccessTableConfig(requiredEnvironmentVariable),
    ),
    groupsForSub: (sub) => memberships.groupsForSub(sub),
    publish: (topic, payload) => publisher.publish(topic, payload),
    deleteConnection: async (clientId) => {
      try {
        await iot.send(
          new DeleteConnectionCommand({
            clientId,
            cleanSession: true,
            preventWillMessage: true,
          }),
        );
      } catch (error) {
        // The client already disconnected; its reconnect is re-authorized live.
        if ((error as { name?: string }).name !== "ResourceNotFoundException") throw error;
      }
    },
    environment: requiredEnvironmentVariable("COLLAB_ENV"),
  };
}

async function listLinkedDocKeysForUnit(unitId: string): Promise<string[]> {
  const client = getDocumentClient();
  const joins: Array<[string, string, string]> = [
    [requiredEnvironmentVariable("COLLAB_UNIT_WORD_TABLE_NAME"), "wordID", "word"],
    [requiredEnvironmentVariable("COLLAB_QUESTION_UNIT_TABLE_NAME"), "questionID", "question"],
    [requiredEnvironmentVariable("COLLAB_UNIT_FILE_TABLE_NAME"), "fileID", "file"],
  ];
  const docKeys: string[] = [];
  for (const [tableName, field, docType] of joins) {
    for await (const page of paginateQuery(
      { client },
      {
        TableName: tableName,
        IndexName: "byUnitId",
        KeyConditionExpression: "#unitID = :unitID",
        ExpressionAttributeNames: { "#unitID": "unitID", "#field": field },
        ExpressionAttributeValues: { ":unitID": unitId },
        ProjectionExpression: "#field",
      },
    )) {
      for (const item of page.Items ?? []) {
        const id = item[field];
        if (typeof id === "string" && id) docKeys.push(`${docType}:${id}`);
      }
    }
  }
  return docKeys;
}

function streamTableKinds(): Map<string, CollabStreamTableKind> {
  const parsed = JSON.parse(requiredEnvironmentVariable("COLLAB_STREAM_TABLES")) as Record<
    string,
    CollabStreamTableKind
  >;
  return new Map(Object.entries(parsed));
}

function tableNameFromStreamArn(arn: string | undefined): string | null {
  const match = arn?.match(/:table\/([^/]+)\/stream\//);
  return match ? match[1] : null;
}

function isStreamEvent(event: unknown): event is DynamoDBStreamEvent {
  return Array.isArray((event as DynamoDBStreamEvent)?.Records);
}

export const handler: Handler<CollabRevokeRequest | DynamoDBStreamEvent> = async (event) => {
  let input: RevokeCollabAccessInput;
  if (isStreamEvent(event)) {
    const kinds = streamTableKinds();
    const docKeys = new Set<string>();
    for (const record of event.Records) {
      const tableName = tableNameFromStreamArn(record.eventSourceARN);
      const kind = tableName ? kinds.get(tableName) : undefined;
      const eventName = record.eventName;
      if (!kind || !eventName) continue;
      const image = (value: unknown) =>
        value ? unmarshall(value as Record<string, AttributeValue>) : undefined;
      for (const docKey of await docKeysForCollabStreamChange(
        {
          kind,
          eventName,
          oldImage: image(record.dynamodb?.OldImage),
          newImage: image(record.dynamodb?.NewImage),
        },
        listLinkedDocKeysForUnit,
      )) {
        docKeys.add(docKey);
      }
    }
    if (docKeys.size === 0) return { checked: 0, revoked: [] };
    input = { docKeys: [...docKeys] };
  } else {
    if (event?.action !== "revoke") throw new Error("Unsupported collabRevoker request");
    input = {
      subs: event.subs,
      docKeys: event.docKeys,
      forceSubs: event.forceSubs,
    };
  }

  const result = await revokeCollabAccess(input, createDependencies());
  if (result.revoked.length > 0) {
    console.log("[collabRevoker] Revoked collaboration access", {
      checked: result.checked,
      clients: result.revoked.length,
    });
  }
  return result;
};
