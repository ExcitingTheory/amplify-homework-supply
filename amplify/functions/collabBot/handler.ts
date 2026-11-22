import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import OpenAI from "openai";
import type { SQSBatchResponse, SQSHandler } from "aws-lambda";
import {
  processCollabBotDocument,
  type CollabBotDependencies,
  type CollabBotIdempotencyStore,
} from "../shared/collabBot";
import { groupCollabLogKeys } from "../shared/collabCompactor";
import { parseCollabLogKey } from "../shared/collabStorage";
import {
  createIotDataPlaneClient,
  IotCollabPublisher,
  S3CollabObjectStore,
} from "../shared/collabAws";

let dependencies: CollabBotDependencies | undefined;
let openai: OpenAI | undefined;

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function getOpenAI(): OpenAI {
  if (!openai) {
    openai = new OpenAI({
      apiKey: requiredEnvironmentVariable("OPENAI_API_KEY"),
    });
  }
  return openai;
}

function conditionalFailure(error: unknown): boolean {
  return (
    (error as { name?: string })?.name === "ConditionalCheckFailedException"
  );
}

function getIdempotencyStore(
  client: DynamoDBDocumentClient,
  tableName: string,
): CollabBotIdempotencyStore {
  return {
    async claim(id, ownerId, expiresAt, now) {
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: { id, ownerId, status: "processing", expiresAt },
            ConditionExpression:
              "attribute_not_exists(#id) OR #expiresAt < :now",
            ExpressionAttributeNames: {
              "#id": "id",
              "#expiresAt": "expiresAt",
            },
            ExpressionAttributeValues: { ":now": now },
          }),
        );
        return true;
      } catch (error) {
        if (conditionalFailure(error)) return false;
        throw error;
      }
    },
    async complete(id, ownerId, expiresAt) {
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { id },
          UpdateExpression: "SET #status = :complete, #expiresAt = :expiresAt",
          ConditionExpression: "#ownerId = :ownerId",
          ExpressionAttributeNames: {
            "#ownerId": "ownerId",
            "#status": "status",
            "#expiresAt": "expiresAt",
          },
          ExpressionAttributeValues: {
            ":ownerId": ownerId,
            ":complete": "complete",
            ":expiresAt": expiresAt,
          },
        }),
      );
    },
    async release(id, ownerId) {
      try {
        await client.send(
          new DeleteCommand({
            TableName: tableName,
            Key: { id },
            ConditionExpression: "#ownerId = :ownerId",
            ExpressionAttributeNames: { "#ownerId": "ownerId" },
            ExpressionAttributeValues: { ":ownerId": ownerId },
          }),
        );
      } catch (error) {
        if (!conditionalFailure(error)) throw error;
      }
    },
  };
}

function getDependencies(): CollabBotDependencies {
  if (dependencies) return dependencies;

  const region = requiredEnvironmentVariable("AWS_REGION");
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  const store = new S3CollabObjectStore(
    new S3Client({ region }),
    requiredEnvironmentVariable("COLLAB_BUCKET_NAME"),
  );
  const publisher = new IotCollabPublisher(
    createIotDataPlaneClient(
      region,
      requiredEnvironmentVariable("COLLAB_IOT_ENDPOINT"),
    ),
  );
  const idempotency = getIdempotencyStore(
    dynamo,
    requiredEnvironmentVariable("COLLAB_BOT_IDEMPOTENCY_TABLE_NAME"),
  );

  dependencies = {
    store,
    publisher,
    idempotency,
    async moderateChatMessage(content) {
      const response = await getOpenAI().moderations.create({
        model: "omni-moderation-latest",
        input: content,
      });
      const result = response.results[0];
      if (!result) {
        throw new Error("OpenAI moderation returned no result");
      }
      return result.flagged;
    },
    async streamResponse(
      botName,
      systemPrompt,
      maxTokens,
      prompt,
      context,
      onChunk,
    ) {
      const systemContent = [
        systemPrompt,
        context.topicName ? `Current topic: ${context.topicName}` : "",
        context.scope ? `Topic scope: ${context.scope}` : "",
        context.recentMessages.length
          ? `Recent conversation:\n${context.recentMessages
              .map((message) => `${message.author}: ${message.content}`)
              .join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      const stream = await getOpenAI().chat.completions.create({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        messages: [
          { role: "system", content: systemContent },
          { role: "user", content: prompt },
        ],
        max_tokens: maxTokens,
        stream: true,
      });

      let response = "";
      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content;
        if (typeof content !== "string" || content.length === 0) continue;
        response += content;
        onChunk(content);
      }
      console.log("[collabBot] Generated response", {
        botName,
        responseCharacters: response.length,
      });
      return response;
    },
  };
  return dependencies;
}

/** Extracts the object key from an EventBridge "Object Created" event. */
function objectKeyOf(body: string): string | null {
  const event = JSON.parse(body) as { detail?: { object?: { key?: unknown } } };
  const key = event.detail?.object?.key;
  return typeof key === "string" ? key : null;
}

export const handler: SQSHandler = async (event): Promise<SQSBatchResponse> => {
  const environment = requiredEnvironmentVariable("COLLAB_ENV");
  const messagesByKey = new Map<string, string[]>();
  const batchItemFailures: SQSBatchResponse["batchItemFailures"] = [];

  for (const record of event.Records) {
    try {
      const key = objectKeyOf(record.body);
      if (!key || !parseCollabLogKey(key)) {
        throw new Error("S3 event did not contain a valid collaboration log key");
      }
      messagesByKey.set(key, [
        ...(messagesByKey.get(key) ?? []),
        record.messageId,
      ]);
    } catch (error) {
      console.error("[collabBot] Invalid S3 log event", {
        messageId: record.messageId,
        error,
      });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  const groups = groupCollabLogKeys(messagesByKey.keys());
  const botGroups = [...groups.values()].filter((logs) => {
    const location = logs[0];
    return location.docType === "chat" || location.docType === "ichat";
  });
  if (botGroups.length === 0) {
    return { batchItemFailures };
  }

  const botDependencies = getDependencies();
  await Promise.all(
    botGroups.map(async (logs) => {
      const location = logs[0];
      if (location.env !== environment) {
        console.warn(
          "[collabBot] Ignoring log from another environment",
          location.key,
        );
        return;
      }
      try {
        const result = await processCollabBotDocument(
          location,
          logs,
          botDependencies,
        );
        console.log("[collabBot] Processed", {
          doc: `${location.docType}:${location.docId}`,
          ...result,
        });
      } catch (error) {
        console.error(
          "[collabBot] Failed",
          location.docType,
          location.docId,
          error,
        );
        for (const log of logs) {
          for (const itemIdentifier of messagesByKey.get(log.key) ?? []) {
            batchItemFailures.push({ itemIdentifier });
          }
        }
      }
    }),
  );

  return { batchItemFailures };
};
