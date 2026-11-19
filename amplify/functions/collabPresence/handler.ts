import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  paginateQuery,
} from "@aws-sdk/lib-dynamodb";
import type { Handler } from "aws-lambda";
import { CollabConnectionsStore } from "../shared/collabConnections";
import {
  handleCollabPresenceEvent,
  type CollabPresenceEvent,
} from "../shared/collabPresence";

let store: CollabConnectionsStore | undefined;

function getStore(): CollabConnectionsStore {
  if (!store) {
    const tableName = process.env.COLLAB_CONNECTIONS_TABLE_NAME;
    if (!tableName) {
      throw new Error("Missing required environment variable: COLLAB_CONNECTIONS_TABLE_NAME");
    }
    const client = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: process.env.AWS_REGION }),
    );
    store = new CollabConnectionsStore(tableName, {
      queryPages: (input) => paginateQuery({ client }, input),
      batchWrite: (input) => client.send(new BatchWriteCommand(input)),
      delete: (input) => client.send(new DeleteCommand(input)),
    });
  }
  return store;
}

export const handler: Handler<CollabPresenceEvent, void> = async (event) => {
  const removed = await handleCollabPresenceEvent(event, getStore());
  if (removed > 0) {
    console.log("[collabPresence] Removed connection rows", { removed });
  }
};
