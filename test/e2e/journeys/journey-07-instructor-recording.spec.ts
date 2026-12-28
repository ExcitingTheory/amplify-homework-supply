/**
 * Journey 7: Instructor — Files, Questions & Vocabulary
 *
 * Creates a unit, then uploads a file, writes a question and adds a word to
 * it, and verifies that each one is still there after a reload.
 */

import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  addWord,
  createUnit,
  login,
  nameUnit,
  openEditorTab,
  openPage,
  waitForEditor,
  wordCard,
} from "./helpers";

test.describe.serial("Journey 7: Instructor — Files, Questions & Words", () => {
  const stamp = Date.now();
  let unitId: string;

  test("instructor creates a unit", async ({ page }) => {
    await login(page, INSTRUCTOR, "/units");
    unitId = await createUnit(page);
    await nameUnit(page, `Materials Unit ${stamp}`);
  });

  test("an uploaded file is listed and kept", async ({ page }) => {
    const filename = `journey-${stamp}.txt`;
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "files");
    await page.getByTestId("file-upload-input").setInputFiles({
      name: filename,
      mimeType: "text/plain",
      buffer: Buffer.from("A file uploaded by the journey tests"),
    });
    // The upload's own progress line shows the name too, so look in the list.
    const file = page
      .getByTestId("file-list-item")
      .filter({ hasText: filename })
      .first();
    await expect(file).toBeVisible({ timeout: 60_000 });

    // Opened afresh: a reload would keep the tab open, and a click closes it.
    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "files");
    await expect(file).toBeVisible({ timeout: 30_000 });
  });

  test("a new question is listed and kept", async ({ page }) => {
    const prompt = `What is journey ${stamp}?`;
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "questions");
    await page.getByRole("button", { name: "New Question" }).click();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Prompt").fill(prompt);
    await dialog.getByLabel("Hint").fill("Read the test name");
    await dialog.getByLabel("Answer").fill("Number seven");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(prompt).first()).toBeVisible({
      timeout: 30_000,
    });

    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "questions");
    await expect(page.getByText(prompt).first()).toBeVisible({
      timeout: 30_000,
    });
  });

  test("a new vocabulary word is listed and kept", async ({ page }) => {
    const word = `journeyword${stamp}`;
    await login(page, INSTRUCTOR, `/unit/${unitId}`);
    await waitForEditor(page);
    await addWord(page, word);

    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await openEditorTab(page, "dictionary");
    await expect(wordCard(page, word)).toBeVisible({ timeout: 30_000 });
  });
});
