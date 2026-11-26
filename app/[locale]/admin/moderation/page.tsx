import { cookies } from "next/headers";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { getServerClient } from "@/utils/amplifyServerClient";
import { redirect } from "next/navigation";
import { canAccessAdminArea } from "../_components/adminAccess";
import ModerationClient, { type FlaggedItem } from "./ModerationClient";

/**
 * Content moderation dashboard. Authenticates server-side (Admins
 * only) and pre-fetches all flagged content across models, delegating the
 * content-type filter to the client.
 */
export default async function ModerationDashboardPage() {
  let groups: string[] = [];
  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    const payload = session?.tokens?.idToken?.payload as
      { "cognito:groups"?: string[] } | undefined;
    groups = payload?.["cognito:groups"] || [];
  } catch {
    // Fall through — treated as no access below
  }

  if (!canAccessAdminArea(groups)) {
    redirect("/?returnUrl=" + encodeURIComponent("/admin/moderation"));
  }

  let initialItems: FlaggedItem[] = [];
  try {
    const client = getServerClient();
    const options = {
      limit: 100,
      selectionSet: [
        "id", "owner", "createdAt", "updatedAt", "moderation.*",
      ] as const,
    };
    const models = [
      {
        name: "Grade",
        list: (nextToken?: string | null) =>
          client.models.Grade.list({ ...options, nextToken }),
      },
      {
        name: "Unit",
        list: (nextToken?: string | null) =>
          client.models.Unit.list({ ...options, nextToken }),
      },
      {
        name: "Word",
        list: (nextToken?: string | null) =>
          client.models.Word.list({ ...options, nextToken }),
      },
      {
        name: "Question",
        list: (nextToken?: string | null) =>
          client.models.Question.list({ ...options, nextToken }),
      },
      {
        name: "File",
        list: (nextToken?: string | null) =>
          client.models.File.list({ ...options, nextToken }),
      },
    ];

    const allFlagged: FlaggedItem[] = [];
    for (const { name, list } of models) {
      try {
        let nextToken: string | null | undefined;
        do {
          // AppSync model filters cannot target nested custom-type fields.
          const page = await list(nextToken);
          if (page.errors?.length) {
            throw new Error(page.errors.map((error) => error.message).join("; "));
          }
          for (const item of page.data) {
            if (item?.moderation?.status !== "flagged") continue;
            allFlagged.push({
              id: item.id,
              modelName: name,
              owner: item.owner || null,
              moderation: {
                status: item.moderation.status,
                flags: typeof item.moderation.flags === "string"
                  ? item.moderation.flags
                  : item.moderation.flags == null
                    ? null
                    : JSON.stringify(item.moderation.flags),
                checkedAt: item.moderation.checkedAt || null,
              },
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
            });
          }
          nextToken = page.nextToken;
        } while (nextToken);
      } catch (err) {
        console.warn(`[Moderation RSC] Failed to load flagged ${name}s:`, err);
      }
    }

    allFlagged.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
    initialItems = JSON.parse(JSON.stringify(allFlagged));
  } catch (err) {
    console.error("[Moderation RSC] Pre-fetch error:", err);
  }

  return <ModerationClient initialItems={initialItems} />;
}
