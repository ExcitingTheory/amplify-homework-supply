/**
 * Journey 11: Offline Readiness & Recovery
 *
 * The service worker is switched off in development, so these tests need a
 * production build. Start one with `npm run serve:https:build`; against a dev
 * server they are skipped.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { STUDENT_1, login, openPage } from "./helpers";

/** Dev bundles have no content hash, and Turbopack names its dev chunks. */
function isDevServer(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    Array.from(document.scripts).some((script) =>
      /\/main-app\.js|_dev_|hmr-client/.test(script.src),
    ),
  );
}

test.describe("Journey 11: Offline Readiness & Recovery", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, STUDENT_1);
    test.skip(
      await isDevServer(page),
      "Offline support needs a production build: npm run serve:https:build",
    );
    await expect
      .poll(
        () => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)),
        { message: "a service worker controls the page", timeout: 60_000 },
      )
      .toBe(true);
  });

  test("the offline page works while online too", async ({ page }) => {
    await page.goto("/offline");
    await expect(
      page.getByRole("heading", { name: "You're offline" }),
    ).toBeVisible();
  });

  test("a page that isn't cached falls back to the offline page", async ({
    page,
    context,
  }) => {
    await context.setOffline(true);
    // The query makes this an address that has never been visited.
    await page.goto(`/squads?offline=${Date.now()}`);
    await expect(
      page.getByRole("heading", { name: "You're offline" }),
    ).toBeVisible();
    await expect(page.getByText(/Your saved work is safe/)).toBeVisible();
    await expect(page.getByTestId("offline-retry-button")).toBeVisible();
  });

  test("the app recovers when the connection returns", async ({
    page,
    context,
  }) => {
    await context.setOffline(true);
    await page.goto(`/squads?offline=${Date.now()}`);
    await expect(
      page.getByRole("heading", { name: "You're offline" }),
    ).toBeVisible();

    await context.setOffline(false);
    await openPage(page, "/");
    await expect(page.locator('[data-tour="dashboard-hero"]')).toBeVisible({
      timeout: 30_000,
    });
  });
});
