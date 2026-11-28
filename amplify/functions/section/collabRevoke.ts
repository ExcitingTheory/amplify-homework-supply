import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";

let lambdaClient: LambdaClient | undefined;

/**
 * Synchronously runs collabRevoker so removed members lose live collaboration
 * access before the calling mutation returns (plan §4.5).
 */
export async function revokeCollabAccessForSubs(subs: string[]): Promise<void> {
  const functionName = process.env.COLLAB_REVOKER_FUNCTION_NAME;
  if (!functionName) {
    throw new Error("Missing required environment variable: COLLAB_REVOKER_FUNCTION_NAME");
  }
  lambdaClient ??= new LambdaClient({ region: process.env.AWS_REGION });
  const response = await lambdaClient.send(
    new InvokeCommand({
      FunctionName: functionName,
      InvocationType: "RequestResponse",
      Payload: new TextEncoder().encode(JSON.stringify({ action: "revoke", subs })),
    }),
  );
  if (response.FunctionError) {
    const detail = response.Payload ? new TextDecoder().decode(response.Payload) : "";
    throw new Error(`Collaboration revocation failed: ${response.FunctionError} ${detail}`);
  }
}
