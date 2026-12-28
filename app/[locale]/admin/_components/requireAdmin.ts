import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { fetchAuthSession } from "aws-amplify/auth/server";
import { runWithAmplifyServerContext } from "@/utils/amplifyServerUtils";
import { canAccessAdminArea, type AdminAccess } from "./adminAccess";

/**
 * Server-side gate for admin pages: redirects anyone without access to the
 * home page. Only a signed-out visitor gets a return URL. The home page sends
 * signed-in users straight to it, so giving one to a user who may not open the
 * page would bounce them between the two forever.
 */
export async function requireAdmin(
  returnPath: string,
  access: AdminAccess = "admins",
): Promise<void> {
  let signedIn = false;
  let groups: string[] = [];
  try {
    const session = await runWithAmplifyServerContext({
      nextServerContext: { cookies },
      operation: (contextSpec) => fetchAuthSession(contextSpec),
    });
    const payload = session?.tokens?.idToken?.payload as
      | { "cognito:groups"?: string[] }
      | undefined;
    signedIn = payload != null;
    groups = payload?.["cognito:groups"] || [];
  } catch {
    // Treated as no access below.
  }
  if (!canAccessAdminArea(groups, access)) {
    redirect(
      signedIn ? "/" : "/?returnUrl=" + encodeURIComponent(returnPath),
    );
  }
}
