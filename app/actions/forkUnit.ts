"use server";

/**
 * Fork Unit Server Action
 *
 * Creates a copy of a published community unit for the current user.
 * Copies unit metadata and S3 content; does NOT copy grades, assignments, or sections.
 */

import { cookies } from "next/headers";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { getServerClient } from "@/utils/amplifyServerClient";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { unitDraftKey } from "@/utils/unitDraftPaths";
import { canCreateUnits } from "@/utils/unitAccess";
import {
  S3Client,
  CopyObjectCommand,
} from "@aws-sdk/client-s3";

const s3 = new S3Client({});

function getBucketName(): string | undefined {
  if (process.env.AMPLIFY_STORAGE_BUCKET_NAME) {
    return process.env.AMPLIFY_STORAGE_BUCKET_NAME;
  }
  if (process.env.STORAGE_BUCKET_NAME) {
    return process.env.STORAGE_BUCKET_NAME;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const outputs = require("../../amplify_outputs.json");
    return outputs?.storage?.bucket_name;
  } catch {
    return undefined;
  }
}

interface ForkUnitResult {
  success: boolean;
  unitId?: string;
  error?: string;
}

/** The signed-in caller from the session cookies, never from arguments. */
async function sessionCaller(): Promise<{
  sub: string;
  username?: string;
  identityId: string;
  groups: string[];
} | null> {
  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    const payload = session?.tokens?.idToken?.payload;
    const sub = typeof payload?.sub === "string" ? payload.sub : undefined;
    const identityId = session?.identityId;
    if (!sub || !identityId) return null;
    const username = payload?.["cognito:username"];
    const groups = payload?.["cognito:groups"];
    return {
      sub,
      username: typeof username === "string" ? username : undefined,
      identityId,
      groups: Array.isArray(groups) ? groups.map(String) : [],
    };
  } catch {
    return null;
  }
}

/**
 * Fork a published unit — creates an independent copy owned by the current user.
 *
 * @param sourceUnitId - The ID of the published unit to fork
 * @param currentUsername - The authenticated user's username (owner of the fork)
 * @param currentIdentityId - The authenticated user's Cognito identity ID
 */
export async function forkUnit(
  sourceUnitId: string,
  currentUsername: string,
  currentIdentityId: string,
): Promise<ForkUnitResult> {
  if (!sourceUnitId || !currentUsername || !currentIdentityId) {
    return { success: false, error: "Missing required parameters" };
  }
  // The fork's draft is written with the server's storage access, so the
  // folder it lands in must be the caller's own, not one named by the browser.
  const caller = await sessionCaller();
  if (!caller || caller.identityId !== currentIdentityId) {
    return { success: false, error: "Sign in again to copy this unit" };
  }
  if (!canCreateUnits(caller.groups)) {
    return { success: false, error: "Only instructors can copy units" };
  }

  const client = getServerClient();

  try {
    // 1. Fetch the source unit. Another teacher's unit is not readable
    // through the data API (only its owner field is, so a direct get comes
    // back with every other field null). Read it through the same
    // server-side query that fills the Community tab, which returns the
    // published units of other instructors after checking the caller.
    const listed = await (client as any).queries.listCommunityUnits();
    if (listed.errors?.length > 0) {
      return { success: false, error: listed.errors[0].message };
    }
    const communityUnits =
      typeof listed.data === "string" ? JSON.parse(listed.data) : listed.data;
    const sourceUnit = (Array.isArray(communityUnits) ? communityUnits : []).find(
      (unit: { id?: string } | null) => unit?.id === sourceUnitId,
    );
    if (!sourceUnit) {
      return { success: false, error: "Source unit not found" };
    }

    // Only allow forking published units
    if (sourceUnit.status !== "PUBLISHED") {
      return { success: false, error: "Can only fork published units" };
    }

    // Cannot fork your own unit
    const owner = typeof sourceUnit.owner === "string" ? sourceUnit.owner : "";
    if (
      owner === caller.sub ||
      owner.startsWith(`${caller.sub}::`) ||
      (caller.username !== undefined && owner === caller.username)
    ) {
      return { success: false, error: "Cannot fork your own unit" };
    }

    // 2. Create the forked unit
    const { data: newUnit, errors } = await (client as any).models.Unit.create({
      name: `Copy of ${sourceUnit.name || "Untitled"}`,
      description: sourceUnit.description || "",
      status: "DRAFT",
      identityId: currentIdentityId,
      timeLimitSeconds: sourceUnit.timeLimitSeconds,
      retryEnabled: sourceUnit.retryEnabled,
    });

    if (errors?.length > 0 || !newUnit) {
      return {
        success: false,
        error: errors?.[0]?.message || "Failed to create forked unit",
      };
    }

    // 3. Copy S3 content if applicable
    const bucketName = getBucketName();
    if (
      bucketName &&
      sourceUnit.identityId &&
      sourceUnit.publishedContentVersion
    ) {
      try {
        // The fork starts from the source's published content, as the new
        // owner's private draft.
        const sourceKey = `protected/units/${sourceUnitId}/published.json`;
        const destKey = unitDraftKey(currentIdentityId, newUnit.id);

        await s3.send(
          new CopyObjectCommand({
            Bucket: bucketName,
            CopySource: `${bucketName}/${sourceKey}`,
            Key: destKey,
          }),
        );

        // Update the new unit's content version
        await (client as any).models.Unit.update({
          id: newUnit.id,
          contentVersion: 1,
          _version: newUnit._version,
        });

        // Media is shared through File records rather than copied: nothing
        // stores files under a unit's own folder.
      } catch (s3Error) {
        // S3 copy failure is non-fatal — unit was created successfully
        console.error("[forkUnit] S3 copy error:", s3Error);
      }
    }

    return { success: true, unitId: newUnit.id };
  } catch (error) {
    console.error("[forkUnit] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
