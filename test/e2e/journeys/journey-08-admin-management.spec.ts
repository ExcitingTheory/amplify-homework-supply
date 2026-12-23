/**
 * Journey 8: Admin — Platform Management & Authorization
 *
 * 1. Admin opens analytics, word maintenance, settings and the recycle bin
 * 2. A student is sent home from the admin pages, and is not bounced back
 */

import { test, expect } from "./fixtures";
import { ADMIN, STUDENT_1, expectPath, login } from "./helpers";

test.describe("Journey 8: Admin — Platform Management", () => {
  test.describe("admin pages", () => {
    test("analytics shows figures", async ({ page }) => {
      await login(page, ADMIN, "/admin/analytics");
      const analytics = page.locator('[data-tour="analytics-page"]');
      await expect(
        analytics.getByRole("heading", { name: "Platform Analytics" }),
      ).toBeVisible();
      // The figure replaces a placeholder once it has loaded; zero is a figure.
      const card = analytics
        .getByTestId("analytics-stat-card")
        .filter({ hasText: "Total Page Views" });
      await expect(card).toContainText(/\d/, { timeout: 60_000 });
    });

    test("word maintenance lists and searches words", async ({ page }) => {
      await login(page, ADMIN, "/admin/words");
      await expect(
        page.getByRole("heading", { name: "Word List Maintenance" }),
      ).toBeVisible();
      await expect(page.getByPlaceholder("Search words...")).toBeEditable();
    });

    test("platform settings show the section defaults", async ({ page }) => {
      await login(page, ADMIN, "/admin/settings");
      await expect(
        page.getByRole("heading", { name: "Default section location" }),
      ).toBeVisible({ timeout: 30_000 });
    });

    test("recycle bin shows deleted items or says it is empty", async ({
      page,
    }) => {
      await login(page, ADMIN, "/recycle-bin");
      await expect(
        page.getByRole("heading", { name: "Recycle Bin" }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page
          .getByRole("button", { name: "Restore" })
          .or(page.getByText("Recycle bin is empty"))
          .first(),
      ).toBeVisible();
    });
  });

  test.describe("student cannot open admin pages", () => {
    for (const path of ["/admin/analytics", "/admin/words", "/admin/settings"]) {
      test(`student is sent home from ${path}`, async ({ page }) => {
        await login(page, STUDENT_1);
        await page.goto(path);
        await expectPath(page, "/");
        // Still signed in and settled on the dashboard, not caught in a loop.
        await expect(page.locator('[data-tour="dashboard-hero"]')).toBeVisible({
          timeout: 30_000,
        });
        await expectPath(page, "/");
      });
    }
  });
});
