/**
 * Journey 3: Instructor — Create Homework
 *
 * 1. Creates a unit, names it and publishes it
 * 2. Verifies lesson text survives a reload
 * 3. Authors a quiz with a correct answer
 * 4. Opens the dictionary, files and assignments tabs
 */

import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  createUnit,
  insertQuiz,
  lessonEditor,
  login,
  nameUnit,
  openEditorTab,
  publishUnit,
  typeInLesson,
  waitForEditor,
} from "./helpers";

test.describe.serial("Journey 3: Instructor — Create Homework", () => {
  const unitName = `Authoring Unit ${Date.now()}`;
  let unitId: string;

  test("creating a unit opens its editor and the name is kept", async ({
    page,
  }) => {
    await login(page, INSTRUCTOR, "/units");
    unitId = await createUnit(page);
    await nameUnit(page, unitName);

    await page.reload();
    await waitForEditor(page);
    await expect(page.locator('[data-tour="unit-title"]')).toHaveText(unitName);
  });

  test("lesson text survives a reload", async ({ page }) => {
    const text = `Lesson text ${Date.now()}`;
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await typeInLesson(page, text);
    await page.getByTestId("save-button").click();
    await expect(page.getByText("Saved successfully")).toBeVisible();

    await page.reload();
    await waitForEditor(page);
    await expect(lessonEditor(page)).toContainText(text, { timeout: 30_000 });
  });

  test("instructor authors a quiz and publishes the unit", async ({ page }) => {
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await insertQuiz(page);
    await publishUnit(page);

    await page.reload();
    await waitForEditor(page);
    await expect(page.locator("#status-select")).toContainText("Published");
    await expect(page.locator('[data-tour="quiz-block"]')).toHaveCount(1);
  });

  test("dictionary tab opens the new word form", async ({ page }) => {
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "dictionary");
    await page.locator('[data-tour="add-word-button"]').click();
    await expect(page.locator('[data-tour="word-form"]')).toBeVisible();
  });

  test("files tab offers an upload", async ({ page }) => {
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "files");
    // The file input itself is hidden; a button with the same label opens it.
    const input = page.getByTestId("file-upload-input");
    await expect(input).toBeAttached();
    const label = (await input.getAttribute("aria-label"))!;
    await expect(
      page.getByRole("button", { name: label, exact: true }),
    ).toBeVisible();
  });

  test("assignments tab offers a due date and a section", async ({ page }) => {
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "assignments");
    const panel = page.locator('[data-tour="assignment-settings"]');
    await expect(panel.locator('[data-tour="due-date-picker"]')).toBeVisible();
    await expect(panel.locator('[data-tour="unit-selector"]')).toBeVisible();
  });
});
