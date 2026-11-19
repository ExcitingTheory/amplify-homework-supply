import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  paginateListObjectsV2,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";
import {
  CollabWriteConflictError,
  type CollabObjectStore,
  type CollabPublisher,
} from "./collabCompactor";

const CONTENT_TYPE = "application/vnd.yjs.v1";

function statusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
    ?.httpStatusCode;
}

function isWriteConflict(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  return (
    name === "PreconditionFailed" ||
    name === "ConditionalRequestConflict" ||
    statusOf(error) === 412 ||
    statusOf(error) === 409
  );
}

function isMissing(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  return name === "NoSuchKey" || name === "NotFound" || statusOf(error) === 404;
}

export class S3CollabObjectStore implements CollabObjectStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {
    if (!bucket) throw new Error("S3CollabObjectStore requires a bucket name");
  }

  async get(key: string) {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!response.Body || !response.ETag) {
        throw new Error(`S3 returned an incomplete object for ${key}`);
      }
      return { body: await response.Body.transformToByteArray(), etag: response.ETag };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async put(
    key: string,
    body: Uint8Array,
    condition: { ifMatch: string } | { ifNoneMatch: true },
  ): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: CONTENT_TYPE,
          ...("ifMatch" in condition
            ? { IfMatch: condition.ifMatch }
            : { IfNoneMatch: "*" }),
        }),
      );
    } catch (error) {
      if (isWriteConflict(error)) throw new CollabWriteConflictError();
      throw error;
    }
  }

  async *listKeys(prefix: string, startAfter?: string): AsyncIterable<string> {
    for await (const page of paginateListObjectsV2(
      { client: this.client },
      {
        Bucket: this.bucket,
        Prefix: prefix,
        ...(startAfter ? { StartAfter: startAfter } : {}),
      },
    )) {
      for (const object of page.Contents ?? []) {
        if (object.Key) yield object.Key;
      }
    }
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: toKey,
        CopySource: `${this.bucket}/${fromKey
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
      }),
    );
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: fromKey }));
  }
}

/** Publishes raw binary payloads (no base64) through the IoT data plane. */
export class IotCollabPublisher implements CollabPublisher {
  constructor(private readonly client: IoTDataPlaneClient) {}

  async publish(topic: string, payload: Uint8Array): Promise<void> {
    await this.client.send(
      new PublishCommand({
        topic,
        qos: 1,
        payload,
        contentType: CONTENT_TYPE,
      }),
    );
  }
}

export function createIotDataPlaneClient(region: string, endpoint: string) {
  if (!endpoint) throw new Error("An AWS IoT data endpoint is required");
  return new IoTDataPlaneClient({
    region,
    endpoint: endpoint.startsWith("https://") ? endpoint : `https://${endpoint}`,
  });
}
