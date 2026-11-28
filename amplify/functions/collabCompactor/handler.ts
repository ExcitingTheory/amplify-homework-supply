import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { SQSBatchResponse, SQSHandler } from "aws-lambda";
import OpenAI from "openai";
import type { Schema } from "../../data/resource";
import {
  compactCollabDoc,
  groupCollabLogKeys,
  type CollabCompactorDependencies,
} from "../shared/collabCompactor";
import {
  createCollabProjector,
  type CollabProjectionResponse,
} from "../shared/collabProjection";
import { parseCollabLogKey } from "../shared/collabStorage";
import { unitDraftKey } from "../../../src/utils/unitDraftPaths.js";
import {
  createIotDataPlaneClient,
  IotCollabPublisher,
  S3CollabObjectStore,
} from "../shared/collabAws";

let dependencies: CollabCompactorDependencies | undefined;
let projectCollabDocument: ReturnType<typeof createCollabProjector> | undefined;
let openai: OpenAI | undefined;

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function getOpenAI(): OpenAI {
  openai ??= new OpenAI({
    apiKey: requiredEnvironmentVariable("OPENAI_API_KEY"),
  });
  return openai;
}

function getDependencies(): CollabCompactorDependencies {
  if (!dependencies) {
    const region = requiredEnvironmentVariable("AWS_REGION");
    const s3Client = new S3Client({ region });
    dependencies = {
      store: new S3CollabObjectStore(
        s3Client,
        requiredEnvironmentVariable("COLLAB_BUCKET_NAME"),
      ),
      publisher: new IotCollabPublisher(
        createIotDataPlaneClient(region, requiredEnvironmentVariable("COLLAB_IOT_ENDPOINT")),
      ),
      project: {
        docTypes: ["unit", "parsedContent", "workbook"],
        run: (location, doc) => getProjector()(location, doc),
      },
      moderateChatMessage: async (content) => {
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
    };
  }
  return dependencies;
}

function getProjector(): ReturnType<typeof createCollabProjector> {
  if (!projectCollabDocument) {
    const region = requiredEnvironmentVariable("AWS_REGION");
    Amplify.configure(
      {
        API: {
          GraphQL: {
            endpoint: requiredEnvironmentVariable("API_ENDPOINT"),
            defaultAuthMode: "iam",
            region,
          },
        },
      },
      {
        Auth: {
          credentialsProvider: {
            getCredentialsAndIdentityId: async () => ({
              credentials: await fromNodeProviderChain()(),
            }),
            clearCredentialsAndIdentityId: () => {},
          },
        },
      },
    );
    const client = generateClient<Schema>({ authMode: "iam" });
    const s3 = new S3Client({ region });
    const bucket = requiredEnvironmentVariable("COLLAB_BUCKET_NAME");
    projectCollabDocument = createCollabProjector(
      (request) =>
        client.graphql(request as never) as Promise<
          CollabProjectionResponse<Record<string, unknown>>
        >,
      {
        putDraft: async (identityId, unitId, content) => {
          await s3.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: unitDraftKey(identityId, unitId),
              Body: content,
              ContentType: "application/json",
            }),
          );
        },
      },
    );
  }
  return projectCollabDocument;
}

/** Extracts the object key from an EventBridge "Object Created" event (JSON, keys only). */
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
    let key: string | null;
    try {
      key = objectKeyOf(record.body);
      if (!key || !parseCollabLogKey(key)) {
        throw new Error("S3 event did not contain a valid collaboration log key");
      }
    } catch (error) {
      console.error("[collabCompactor] Invalid S3 log event", {
        messageId: record.messageId,
        error,
      });
      batchItemFailures.push({ itemIdentifier: record.messageId });
      continue;
    }
    messagesByKey.set(key, [...(messagesByKey.get(key) ?? []), record.messageId]);
  }

  const groups = groupCollabLogKeys(messagesByKey.keys());
  await Promise.all(
    [...groups.values()].map(async (logs) => {
      const location = logs[0];
      if (location.env !== environment) {
        console.warn("[collabCompactor] Ignoring log from another environment", location.key);
        return;
      }
      try {
        const result = await compactCollabDoc(location, logs, getDependencies());
        console.log("[collabCompactor] Compacted", {
          doc: `${location.docType}:${location.docId}`,
          ...result,
        });
      } catch (error) {
        console.error("[collabCompactor] Failed", location.docType, location.docId, error);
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
