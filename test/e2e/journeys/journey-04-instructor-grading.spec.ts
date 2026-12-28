/**
 * Journey 4: Instructor — Grade Student Work
 *
 * Creates all state from scratch:
 * 1. Instructor publishes a unit and assigns it to a new section
 * 2. Student joins the section and completes the workbook
 * 3. The score shows in the section gradebook, before the due date
 * 4. The attempt shows in the editor's grades tab
 */

import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  STUDENT_1,
  assignUnit,
  completeQuiz,
  createPublishedQuizUnit,
  createSection,
  joinSection,
  login,
  openPage,
  waitForEditor,
  type TestSection,
} from "./helpers";

test.describe.serial("Journey 4: Instructor — Grade Student Work", () => {
  const unitName = `Grading Unit ${Date.now()}`;
  let unitId: string;
  let section: TestSection;

  test("instructor publishes a unit with a quiz", async ({ page }) => {
    unitId = await createPublishedQuizUnit(page, INSTRUCTOR, unitName);
  });

  test("instructor assigns the unit to a new section", async ({ page }) => {
    await login(page, INSTRUCTOR, "/sections");
    section = await createSection(page, `Grading Section ${Date.now()}`);

    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await assignUnit(page, section);
  });

  test("student joins the section and completes the workbook", async ({
    page,
  }) => {
    await login(page, STUDENT_1);
    await joinSection(page, section);
    await openPage(page, `/workbook/${unitId}`);
    await completeQuiz(page);
  });

  test("section gradebook shows the student's score", async ({ page }) => {
    await login(page, INSTRUCTOR, section.path);
    await page.getByRole("tab", { name: "Gradebook" }).click();

    const table = page.getByTestId("gradebook-table");
    await expect(
      table.getByRole("columnheader").filter({ hasText: unitName }),
    ).toBeVisible({ timeout: 30_000 });
    // The new section has this one student.
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.locator("td").first()).toContainText("100%");
  });

  test("editor grades tab lists the attempt", async ({ page }) => {
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await page.locator('[data-tour="grades-tab"]').click();
    const attempts = page.locator(
      '[data-tour="grades-list"] [data-tour="grade-detail"]',
    );
    await expect(attempts).toHaveCount(1, { timeout: 30_000 });
    await expect(attempts).toContainText("100%");
  });
});
