"use server";

/**
 * Debug Report Server Action
 *
 * Posts a Debug Panel diagnostic report to the support Slack channel.
 *
 * The Slack incoming-webhook URL is a server-only secret
 * (SLACK_DEBUG_WEBHOOK_URL). It must not be a NEXT_PUBLIC_ variable: anyone
 * holding the URL can post to the channel. On Amplify Hosting it reaches the
 * SSR runtime through the .env.production line in amplify.yml.
 *
 * Only signed-in users can send. The full snapshot stays in the reporter's
 * private S3 folder; Slack gets a summary, a short-lived link and the S3 key.
 */

import { cookies } from "next/headers";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import {
  buildSlackDebugMessage,
  type DebugReportInput,
} from "@/utils/debug/supportReport";
import outputs from "../../amplify_outputs.json";

export type SendDebugReportResult =
  | { success: true }
  | {
      success: false;
      error: "not_configured" | "unauthenticated" | "send_failed";
      detail?: string;
    };

const SLACK_WEBHOOK_PREFIX = "https://hooks.slack.com/services/";

function getWebhookUrl(): string | null {
  const url = process.env.SLACK_DEBUG_WEBHOOK_URL;
  return url && url.startsWith(SLACK_WEBHOOK_PREFIX) ? url : null;
}

/**
 * Keep the artifact only if it is this caller's own debug file and the link
 * points at our bucket, so the channel cannot be sent arbitrary links.
 */
function checkedArtifact(
  input: DebugReportInput,
  identityId: string,
): Pick<DebugReportInput, "artifactKey" | "artifactUrl"> {
  const key = input.artifactKey;
  const prefix = `private/${identityId}/debug/`;
  if (!key || !key.startsWith(prefix) || !/^[\w.:-]+\.json$/.test(key.slice(prefix.length))) {
    return {};
  }
  const bucket = (outputs as { storage?: { bucket_name?: string } }).storage?.bucket_name;
  let url: string | undefined;
  try {
    const parsed = new URL(input.artifactUrl ?? "");
    if (
      bucket &&
      parsed.protocol === "https:" &&
      parsed.hostname.startsWith(`${bucket}.s3.`) &&
      parsed.hostname.endsWith(".amazonaws.com") &&
      decodeURIComponent(parsed.pathname) === `/${key}`
    ) {
      url = parsed.href;
    }
  } catch {
    // No usable link; Slack still gets the S3 key.
  }
  return { artifactKey: key, artifactUrl: url };
}

export async function sendDebugReport(
  input: DebugReportInput,
): Promise<SendDebugReportResult> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) return { success: false, error: "not_configured" };

  let session;
  try {
    session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
  } catch {
    session = null;
  }
  const idToken = session?.tokens?.idToken;
  const identityId = session?.identityId;
  if (!idToken || !identityId) {
    return { success: false, error: "unauthenticated" };
  }

  const reporter = {
    sub: String(idToken.payload?.sub ?? "unknown"),
    groups: (idToken.payload?.["cognito:groups"] as string[] | undefined) ?? [],
  };
  const payload = buildSlackDebugMessage(
    { ...input, ...checkedArtifact(input, identityId) },
    reporter,
  );

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 200);
      console.error("[debugReport] Slack webhook failed:", response.status, detail);
      return { success: false, error: "send_failed", detail: `HTTP ${response.status}` };
    }
    return { success: true };
  } catch (err) {
    console.error("[debugReport] Slack webhook error:", err);
    return { success: false, error: "send_failed" };
  }
}
