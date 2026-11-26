import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { canAccessAdminArea } from "./adminAccess";

/**
 * Server-side gate for admin pages: redirects anyone who isn't an Admin
 * back to the home page with a return URL.
 */
export async function requireAdmin(returnPath: string): Promise<void> {
  let groups: string[] = [];
  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    const payload = session?.tokens?.idToken?.payload as
      | { "cognito:groups"?: string[] }
      | undefined;
    groups = payload?.["cognito:groups"] || [];
  } catch {
    // Treated as no access below.
  }
  if (!canAccessAdminArea(groups)) {
    redirect("/?returnUrl=" + encodeURIComponent(returnPath));
  }
}
