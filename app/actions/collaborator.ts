"use server";

/**
 * Collaborator Server Actions
 *
 * CRUD operations for managing CollaboratorAccess records.
 * Handles granting, revoking, and listing collaboration grants.
 * Includes Cognito-based instructor search for the collaborator dialog.
 */

import { cookies } from "next/headers";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { getServerClient } from "@/utils/amplifyServerClient";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { isGrantFromUnitOwner } from "@/utils/collaboratorGrants";
import {
  CognitoIdentityProviderClient,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";

// Created on first use: building it when the module loads breaks every
// client module (and test) that imports another action from this file.
let cognitoClient: CognitoIdentityProviderClient | null = null;
function getCognitoClient(): CognitoIdentityProviderClient {
  cognitoClient ??= new CognitoIdentityProviderClient({});
  return cognitoClient;
}

function getUserPoolId(): string {
  if (process.env.USER_POOL_ID) return process.env.USER_POOL_ID;
  if (process.env.AMPLIFY_AUTH_USERPOOL_ID)
    return process.env.AMPLIFY_AUTH_USERPOOL_ID;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const outputs = require("../../amplify_outputs.json");
    return outputs?.auth?.user_pool_id || "";
  } catch {
    return "";
  }
}

/**
 * The signed-in caller, read from the session cookies. Server actions can be
 * called by anyone with the page open, so who the caller is must never come
 * from the arguments.
 */
async function getSessionCaller(): Promise<{
  username: string;
  groups: string[];
} | null> {
  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    const idPayload = session?.tokens?.idToken?.payload;
    const username =
      (idPayload?.["cognito:username"] as string | undefined) ||
      (idPayload?.sub as string | undefined);
    if (!username) return null;
    const rawGroups =
      session?.tokens?.accessToken?.payload?.["cognito:groups"] ??
      idPayload?.["cognito:groups"];
    const groups = Array.isArray(rawGroups) ? rawGroups.map(String) : [];
    return { username, groups };
  } catch {
    return null;
  }
}

interface CollaboratorResult {
  success: boolean;
  data?: any;
  error?: string;
}

function parseJson(value: unknown): any {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Grant collaborator access on a unit to another instructor.
 *
 * The grantCollaboratorAccess mutation does the checks (owner, admin or
 * edit-level collaborator; grantee is an instructor) against the real unit
 * owner and the signed-in caller. `unitOwner` and `grantorUsername` are no
 * longer trusted and are kept only so existing callers compile.
 */
export async function grantCollaboratorAccess(
  unitId: string,
  unitOwner: string,
  grantorUsername: string,
  granteeUsername: string,
  permission: "READ" | "EDIT",
): Promise<CollaboratorResult> {
  void unitOwner;
  void grantorUsername;
  if (!unitId || !granteeUsername || !permission) {
    return { success: false, error: "Missing required parameters" };
  }

  const client = getServerClient();
  try {
    const { data, errors } = await (client as any).mutations.grantCollaboratorAccess({
      unitId,
      collaboratorId: granteeUsername,
      permission,
    });
    if (errors?.length > 0) {
      return { success: false, error: errors[0].message };
    }
    return { success: true, data: parseJson(data) };
  } catch (error) {
    console.error("[grantCollaboratorAccess] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Revoke collaborator access — removes a collaborator from a unit.
 * Owner/admin can revoke anyone; collaborators can revoke themselves (leave).
 * The revokeCollaboratorAccess mutation enforces this.
 */
export async function revokeCollaboratorAccess(
  collaboratorAccessId: string,
  version: number,
): Promise<CollaboratorResult> {
  void version;
  if (!collaboratorAccessId) {
    return { success: false, error: "Missing collaborator access ID" };
  }

  const client = getServerClient();
  try {
    const { errors } = await (client as any).mutations.revokeCollaboratorAccess({
      collaboratorAccessId,
    });
    if (errors?.length > 0) {
      return { success: false, error: errors[0].message };
    }
    return { success: true };
  } catch (error) {
    console.error("[revokeCollaboratorAccess] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * List all collaborators for a specific unit.
 */
export async function listUnitCollaborators(
  unitId: string,
): Promise<CollaboratorResult> {
  if (!unitId) {
    return { success: false, error: "Missing unit ID" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (
      client as any
    ).models.CollaboratorAccess.list({
      filter: {
        unitID: { eq: unitId },
      },
    });

    if (errors?.length > 0) {
      return { success: false, error: errors[0].message };
    }

    return { success: true, data: data || [] };
  } catch (error) {
    console.error("[listUnitCollaborators] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * List all units shared with a specific user (for "Shared With Me" tab).
 */
export async function listSharedWithMe(
  username: string,
): Promise<CollaboratorResult> {
  if (!username) {
    return { success: false, error: "Missing username" };
  }

  const client = getServerClient();

  try {
    const { data: grants, errors } = await (
      client as any
    ).models.CollaboratorAccess.list({
      filter: {
        collaboratorId: { eq: username },
      },
    });

    if (errors?.length > 0) {
      return { success: false, error: errors[0].message };
    }

    if (!grants || grants.length === 0) {
      return { success: true, data: [] };
    }

    // Fetch unit details for each grant. Co-authors can't read the owner's
    // unit with their own token, so ask the getSharedUnit query, which checks
    // the grant was made by the unit's owner and skips recycled units.
    const unitResults = await Promise.all(
      grants.map(async (grant: any) => {
        try {
          const { data, errors } = await (client as any).queries.getSharedUnit({
            unitId: grant.unitID,
          });
          if (errors?.length) return null;
          const unit = parseJson(data);
          return unit?.id
            ? {
                ...unit,
                _collaboratorPermission: grant.permission,
                _collaboratorAccessId: grant.id,
                _collaboratorAccessVersion: grant._version,
              }
            : null;
        } catch {
          return null;
        }
      }),
    );
    return { success: true, data: unitResults.filter(Boolean) };
  } catch (error) {
    console.error("[listSharedWithMe] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * List published community units (for "Community" tab).
 * Excludes the current user's own units.
 */
export async function listCommunityUnits(
  _currentUsername?: string,
): Promise<CollaboratorResult> {
  // Other owners' units are not readable with the caller's token; the
  // listCommunityUnits query reads them server-side after checking the caller.
  const client = getServerClient();
  try {
    const { data, errors } = await (client as any).queries.listCommunityUnits();
    if (errors?.length > 0) {
      return { success: false, error: errors[0].message };
    }
    const units = parseJson(data);
    return { success: true, data: Array.isArray(units) ? units : [] };
  } catch (error) {
    console.error("[listCommunityUnits] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Unit details for a co-author. Units are readable only by their owner (and
 * admins), so a co-author's editor could not load the name, description or
 * status and showed "Untitled Unit". This returns them when the signed-in
 * caller holds a grant made by the unit's owner.
 */
export async function getSharedUnit(unitId: string): Promise<CollaboratorResult> {
  if (!unitId) return { success: false, error: "Missing unitId" };
  const client = getServerClient();
  try {
    const { data, errors } = await (client as any).queries.getSharedUnit({ unitId });
    if (errors?.length > 0) {
      return { success: false, error: errors[0].message };
    }
    const unit = parseJson(data);
    return unit?.id ? { success: true, data: unit } : { success: false, error: "Unit not found" };
  } catch (error) {
    console.error("[getSharedUnit] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Search for instructors by username prefix (for the Add Collaborator dialog).
 *
 * Queries Cognito's Instructors group and filters by prefix match.
 * Excludes the current user and the unit owner from results.
 * Returns names and emails, so only signed-in instructors and admins may call
 * it; `currentUsername` is kept for the caller's convenience but the session
 * decides who "self" is.
 */
export async function searchInstructors(
  query: string,
  currentUsername: string,
  unitOwner: string,
): Promise<CollaboratorResult> {
  const caller = await getSessionCaller();
  if (!caller) {
    return { success: false, error: "You must be signed in to search instructors." };
  }
  if (!caller.groups.includes("Instructors") && !caller.groups.includes("Admins")) {
    return { success: false, error: "Only instructors can add collaborators." };
  }

  if (!query || query.length < 2) {
    return { success: true, data: [] };
  }

  const userPoolId = getUserPoolId();
  if (!userPoolId) {
    return { success: false, error: "User pool not configured" };
  }

  try {
    const command = new ListUsersInGroupCommand({
      UserPoolId: userPoolId,
      GroupName: "Instructors",
      Limit: 60,
    });

    const response = await getCognitoClient().send(command);
    const users = response.Users || [];

    // Filter by query prefix (case-insensitive) and exclude self/owner
    const lowerQuery = query.toLowerCase();
    const filtered = users
      .filter((user) => {
        const username = user.Username || "";
        const email =
          user.Attributes?.find((a) => a.Name === "email")?.Value || "";
        const name =
          user.Attributes?.find((a) => a.Name === "name")?.Value || "";
        const matchesQuery =
          username.toLowerCase().includes(lowerQuery) ||
          email.toLowerCase().includes(lowerQuery) ||
          name.toLowerCase().includes(lowerQuery);
        const isExcluded =
          username === caller.username ||
          username === currentUsername ||
          username === unitOwner;
        return matchesQuery && !isExcluded;
      })
      .slice(0, 10)
      .map((user) => ({
        username: user.Username || "",
        email: user.Attributes?.find((a) => a.Name === "email")?.Value || "",
        name: user.Attributes?.find((a) => a.Name === "name")?.Value || "",
      }));

    return { success: true, data: filtered };
  } catch (error) {
    console.error("[searchInstructors] Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Search failed",
    };
  }
}
