import { createPublicKey } from "node:crypto";
import { GetPublicKeyCommand, KMSClient } from "@aws-sdk/client-kms";
import type { Handler } from "aws-lambda";

interface KmsPublicKeyResourceEvent {
  RequestType: "Create" | "Update" | "Delete";
  PhysicalResourceId?: string;
  ResourceProperties: {
    KmsKeyArn: string;
  };
}

interface KmsPublicKeyResourceResponse {
  PhysicalResourceId: string;
  Data?: {
    PublicKeyPem: string;
  };
}

const region = process.env.AWS_REGION;
if (!region) {
  throw new Error("AWS_REGION is required for the KMS public-key resource");
}
const kms = new KMSClient({ region });

const handler: Handler<
  KmsPublicKeyResourceEvent,
  KmsPublicKeyResourceResponse
> = async (event) => {
  const physicalResourceId =
    event.PhysicalResourceId ?? event.ResourceProperties.KmsKeyArn;
  if (event.RequestType === "Delete") {
    return { PhysicalResourceId: physicalResourceId };
  }
  if (!event.ResourceProperties.KmsKeyArn) {
    throw new Error("The KMS public-key resource requires a key ARN");
  }

  const result = await kms.send(
    new GetPublicKeyCommand({ KeyId: event.ResourceProperties.KmsKeyArn }),
  );
  if (!result.PublicKey) {
    throw new Error("KMS did not return the collaboration ticket public key");
  }

  const publicKeyPem = createPublicKey({
    key: Buffer.from(result.PublicKey),
    format: "der",
    type: "spki",
  })
    .export({ format: "pem", type: "spki" })
    .toString();

  return {
    PhysicalResourceId: physicalResourceId,
    Data: { PublicKeyPem: publicKeyPem },
  };
};

export { handler };
