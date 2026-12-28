/**
 * Journey 10: All Roles — Settings & Personalization
 *
 * 1. Student changes a setting and it is kept after a reload
 * 2. Student user menu has the standard items and no admin ones
 * 3. Instructor changes a section's AI settings and they are kept
 * 4. Instructors can create units and students cannot
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  STUDENT_1,
  createSection,
  expectMutation,
  login,
  type TestSection,
} from "./helpers";

test.describe("Journey 10: Settings & Personalization", () => {
  test.describe("student settings", () => {
    test("a changed setting is kept after a reload", async ({ page }) => {
      // Native checkbox inside a section that starts closed.
      const openReducedMotion = async (page: Page) => {
        await page
          .getByRole("button", { name: /Privacy, Accessibility & Visibility/ })
          .click();
        const toggle = page
          .getByTestId("setting-reduced-motion")
          .locator('input[type="checkbox"]');
        await expect(toggle).toBeVisible();
        return toggle;
      };

      // Switches show their default until the saved settings have loaded; this
      // one is disabled until then.
      const settingsLoaded = () =>
        expect(
          page.getByLabel("Enable AI autocomplete", { exact: false }),
        ).toBeEnabled({ timeout: 30_000 });

      await login(page, STUDENT_1, "/settings");
      await settingsLoaded();
      let toggle = await openReducedMotion(page);
      const before = await toggle.isChecked();
      await expectMutation(page, "(?:create|update)Settings", () =>
        toggle.setChecked(!before),
      );

      await page.reload();
      await settingsLoaded();
      toggle = await openReducedMotion(page);
      await expect(toggle).toBeChecked({ checked: !before, timeout: 30_000 });

      // Leave the account as it was.
      await expectMutation(page, "updateSettings", () =>
        toggle.setChecked(before),
      );
    });

    test("student cannot create units", async ({ page }) => {
      await login(page, STUDENT_1, "/units");
      // The heading and tabs have loaded, so the button isn't merely late.
      await expect(page.getByRole("tab", { name: "My Units" })).toBeVisible();
      await expect(page.locator('[data-tour="units-list"]')).toBeVisible();
      await expect(
        page.locator('[data-tour="create-unit-button"]'),
      ).toHaveCount(0);
    });

    test("user menu has standard items but no admin ones", async ({ page }) => {
      await login(page, STUDENT_1);
      await page.locator("#user-button").click();
      const menu = page.locator("#user-menu");
      for (const name of ["Profile", "Settings", "Sign Out"]) {
        await expect(menu.getByRole("menuitem", { name })).toBeVisible();
      }
      await expect(menu.getByText("Learner", { exact: true })).toBeVisible();
      await expect(
        menu.getByRole("menuitem", { name: /admin|moderat/i }),
      ).toHaveCount(0);
    });
  });

  test.describe.serial("instructor settings", () => {
    let section: TestSection;

    test("instructor creates a section to configure", async ({ page }) => {
      await login(page, INSTRUCTOR, "/sections");
      section = await createSection(page, `Settings Section ${Date.now()}`);
    });

    test("a section AI setting is kept after a reload", async ({ page }) => {
      const memory = page.getByLabel("Enable conversation memory");
      const openMemory = () =>
        page.getByRole("button", { name: "Conversation Memory" }).click();

      await login(page, INSTRUCTOR, `${section.path}/settings/ai`);
      await openMemory();
      // On by default for a new section.
      await expect(memory).toBeChecked();
      await memory.uncheck();
      await expectMutation(page, "updateSection", () =>
        page.getByRole("button", { name: "Save Changes" }).click(),
      );

      await page.reload();
      await openMemory();
      await expect(memory).not.toBeChecked({ timeout: 30_000 });
    });

    test("instructor can create units", async ({ page }) => {
      await login(page, INSTRUCTOR, "/units");
      await expect(
        page.locator('[data-tour="create-unit-button"]').first(),
      ).toBeEnabled();
    });
  });
});
