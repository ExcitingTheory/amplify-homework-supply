/**
 * Journey 5: Instructor — Create & Manage Sections
 *
 * 1. Creates a section and reads its join code
 * 2. Opens the section and its student roster
 * 3. Changes a gamification setting and verifies it is kept
 *
 * The section's AI settings are covered by journey 10.
 */

import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  createSection,
  expectMutation,
  expectPath,
  login,
  type TestSection,
} from "./helpers";

test.describe.serial("Journey 5: Instructor — Create & Manage Sections", () => {
  let section: TestSection;

  test("creating a section adds it to the list with a join code", async ({
    page,
  }) => {
    await login(page, INSTRUCTOR, "/sections");
    section = await createSection(page, `Managed Section ${Date.now()}`);
  });

  test("section page shows the join code and the roster", async ({ page }) => {
    await login(page, INSTRUCTOR, "/sections");
    await page
      .locator('[data-tour="section-card"]')
      .filter({ hasText: section.name })
      .locator('a[href*="/section/"]')
      .first()
      .click();
    await expectPath(page, section.path);
    await expect(page.locator('[data-tour="join-code"]')).toHaveText(
      section.code,
    );

    await page.getByRole("tab", { name: "Students" }).click();
    await expect(
      page.getByTestId("roster-table").getByRole("columnheader"),
    ).toHaveCount(3);
  });

  test("a gamification setting is kept after a reload", async ({ page }) => {
    await login(page, INSTRUCTOR, `${section.path}/settings/gamification`);
    await expect(page.getByText(`Section: ${section.name}`)).toBeVisible({
      timeout: 30_000,
    });
    const firstToggle = page
      .locator(".MuiCard-root")
      .filter({ hasText: "Feature Toggles" })
      .getByRole("combobox")
      .first();
    await expect(firstToggle).toContainText("(default)");

    await firstToggle.click();
    // Changes save by themselves shortly after the last one.
    await expectMutation(page, "updateSection", () =>
      page.getByRole("option", { name: "Disabled", exact: true }).click(),
    );

    await page.reload();
    await expect(firstToggle).toHaveText("Disabled", { timeout: 30_000 });
  });
});
