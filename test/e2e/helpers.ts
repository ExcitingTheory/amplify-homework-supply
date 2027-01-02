import {
  type Page,
  type BrowserContext,
  type Browser,
  expect,
} from "@playwright/test";
import { passwordForTestUser } from "../devCredentials";

// ---------------------------------------------------------------------------
// Test Users
// ---------------------------------------------------------------------------

export const INSTRUCTOR = {
  username: process.env.TEACHER_USERNAME || "instructor1@example.com",
  password: passwordForTestUser(
    process.env.TEACHER_USERNAME || "instructor1@example.com",
    "TEACHER_PASSWORD",
  ),
};

export const STUDENT = {
  username: process.env.LEARNER_USERNAME || "student1@example.com",
  password: passwordForTestUser(
    process.env.LEARNER_USERNAME || "student1@example.com",
    "LEARNER_PASSWORD",
  ),
};

export type TestUser = { username: string; password: string };

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------

/** Identity in the ID token Amplify keeps in (possibly chunked) cookies. */
async function signedInIdentities(page: Page): Promise<string[]> {
  const cookies = new Map(
    (await page.context().cookies(page.url())).map(({ name, value }) => [
      decodeURIComponent(name),
      decodeURIComponent(value),
    ]),
  );
  const lastUserKey = [...cookies.keys()].find(
    (name) =>
      name.startsWith("CognitoIdentityServiceProvider.") &&
      name.endsWith(".LastAuthUser"),
  );
  if (!lastUserKey) return [];

  const tokenKey = `${lastUserKey.slice(0, -"LastAuthUser".length)}${cookies.get(lastUserKey)}.idToken`;
  const chunks = Number(cookies.get(`${tokenKey}.chunks`) ?? 0);
  const token = chunks
    ? Array.from({ length: chunks }, (_, i) => cookies.get(`${tokenKey}.chunk.${i}`)).join("")
    : cookies.get(tokenKey);
  const payload = token?.split(".")[1];
  if (!payload) return [];

  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return [claims.email, claims["cognito:username"]].filter(Boolean);
}

/**
 * Log in via the Amplify Authenticator modal.
 * After login completes, the user sees the authenticated page.
 */
export async function login(
  page: Page,
  user: TestUser,
  targetPath = "/",
  options: { requireFreshLogin?: boolean } = {},
): Promise<void> {
  await page.goto(targetPath, {
    timeout: 30_000,
    waitUntil: "domcontentloaded",
  });

  await page.waitForFunction(
    () =>
      Boolean(
        document.querySelector('input[name="username"]') ||
          document.querySelector("#user-button") ||
          Array.from(document.querySelectorAll("button")).some(
            (button) => button.textContent?.trim() === "Menu",
          ),
      ),
    undefined,
    { timeout: 20_000 },
  );

  const usernameInput = page.locator('input[name="username"]');
  const signInVisible = await usernameInput.isVisible();
  if (options.requireFreshLogin && !signInVisible) {
    throw new Error("Expected a fresh sign-in form, but an authenticated shell is already present");
  }
  if (signInVisible) {
    await usernameInput.fill(user.username);
    await page.locator('input[name="password"]').fill(user.password);
    await page.locator('button[type="submit"]').first().click();
  } else {
    const expected = user.username.toLowerCase();
    const identities = await signedInIdentities(page);
    if (!identities.some((identity) => identity.toLowerCase() === expected)) {
      throw new Error(
        `Already signed in as ${identities[0] ?? "an unidentified user"}, not ${user.username}`,
      );
    }
  }

  // Desktop exposes #user-button; mobile replaces it with the navigation menu.
  // Wait for either authenticated shell control and ensure the auth form is gone.
  await page.waitForFunction(
    () => {
      if (document.querySelector('input[name="username"]')) return false;
      return Boolean(
        document.querySelector("#user-button") ||
          Array.from(document.querySelectorAll("button")).some(
            (button) => button.textContent?.trim() === "Menu",
          ),
      );
    },
    undefined,
    { timeout: 30_000 },
  );
}

/**
 * Log out the current user via the user menu.
 */
export async function logout(page: Page): Promise<void> {
  await page.locator("#user-button").click();

  const signOutBtn = page.getByRole("menuitem", { name: /sign out|log out/i });
  await expect(signOutBtn).toBeVisible({ timeout: 5_000 });
  await signOutBtn.click();

  // Verify we're back at the login screen
  await page.waitForSelector('input[name="username"]', { timeout: 15_000 });
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

export async function goToUnits(page: Page): Promise<void> {
  await page.goto("/units");
  await page.waitForSelector('[data-tour="units-page"]', { timeout: 15_000 });
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToSections(page: Page): Promise<void> {
  await page.goto("/sections");
  await page.waitForSelector('[data-tour="sections-page"]', {
    timeout: 15_000,
  });
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToSettings(page: Page): Promise<void> {
  await page.goto("/settings");
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToLeaderboard(page: Page): Promise<void> {
  await page.goto("/leaderboard");
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToGuilds(page: Page): Promise<void> {
  await page.goto("/guilds");
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToSkills(page: Page): Promise<void> {
  await page.goto("/skills");
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

export async function goToXpHistory(page: Page): Promise<void> {
  await page.goto("/xp-history");
  await page
    .waitForLoadState("networkidle", { timeout: 10_000 })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Common Assertions
// ---------------------------------------------------------------------------

/**
 * Suppress known benign console errors.
 */
export function suppressKnownErrors(page: Page): void {
  page.on("pageerror", (err) => {
    const msg = err.message;
    if (
      msg.includes("Cannot read properties of null") ||
      msg.includes("i18next") ||
      msg.includes("useTranslation") ||
      msg.includes("Hydration failed") ||
      msg.includes("exceeds maximum value limit") ||
      msg.includes("Maximum update depth exceeded") ||
      msg.includes("No current user") ||
      msg.includes("not authenticated") ||
      msg.includes("DuplicatedOperationError")
    ) {
      return;
    }
    console.warn(`[E2E] Page error:`, msg);
  });
}
