/**
 * Journey 9: Learner — Vocabulary & AI Practice
 *
 * Creates its own state:
 * 1. Instructor publishes a unit that teaches a word, with a dictionary entry
 * 2. Student joins the section and reads the word in the workbook
 * 3. Student asks the AI assistant about it and gets an answer
 */

import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  STUDENT_1,
  addWord,
  assignUnit,
  createSection,
  createUnit,
  joinSection,
  login,
  nameUnit,
  openPage,
  publishUnit,
  typeInLesson,
  waitForEditor,
  type TestSection,
} from "./helpers";

test.describe.serial("Journey 9: Learner — Vocabulary & AI Practice", () => {
  const word = `vocab${Date.now()}`;
  let unitId: string;
  let section: TestSection;

  test("instructor publishes a unit with a vocabulary word", async ({
    page,
  }) => {
    await login(page, INSTRUCTOR, "/units");
    unitId = await createUnit(page);
    await nameUnit(page, `Vocabulary Unit ${Date.now()}`);
    await typeInLesson(page, `Learn the word ${word}, which means a test term`);
    await addWord(page, word);
    await publishUnit(page);
  });

  test("instructor assigns the unit to a new section", async ({ page }) => {
    await login(page, INSTRUCTOR, "/sections");
    section = await createSection(page, `Vocabulary Section ${Date.now()}`);
    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await assignUnit(page, section);
  });

  test("student reads the word in the workbook", async ({ page }) => {
    await login(page, STUDENT_1);
    await joinSection(page, section);
    await openPage(page, `/workbook/${unitId}`);
    await expect(page.locator('[data-tour="workbook"]')).toContainText(word, {
      timeout: 30_000,
    });
  });

  test("AI assistant answers a question", async ({ page }) => {
    await login(page, STUDENT_1);
    await page.getByTestId("global-chat-button").click();

    const input = page
      .getByTestId("chat-input")
      .locator('input, textarea:not([aria-hidden="true"])')
      .first();
    await expect(input).toBeEnabled({ timeout: 30_000 });
    const question = `What does ${word} mean?`;
    await input.fill(question);
    await page.getByTestId("chat-send").click();

    const messages = page.locator(
      '[data-tour="user-message"], [data-tour="ai-message"]',
    );
    const asked = messages.filter({ hasText: question });
    await expect(asked).toBeVisible();
    // The answer comes after the question. A greeting would come before it.
    await expect(messages.last()).toHaveAttribute("data-tour", "ai-message", {
      timeout: 60_000,
    });
  });
});
