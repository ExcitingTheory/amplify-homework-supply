/**
 * Journey 1: Learner — Complete Homework
 *
 * Creates all state from scratch:
 * 1. Instructor publishes a unit with a quiz and assigns it to a new section
 * 2. Student joins the section with its join code
 * 3. Student opens the workbook from the dashboard and answers the quiz
 * 4. Dashboard shows the finished assignment with its score
 * 5. Work with an opening date can be seen but not started before it
 */

import { test, expect } from "./fixtures";
import {
  INSTRUCTOR,
  STUDENT_1,
  assignUnit,
  completeQuiz,
  createPublishedQuizUnit,
  createSection,
  expectPath,
  joinSection,
  login,
  openCompletedCard,
  openPage,
  openSectionPanel,
  waitForEditor,
  type TestSection,
} from "./helpers";

test.describe.serial("Journey 1: Learner — Complete Homework", () => {
  const unitName = `Homework Unit ${Date.now()}`;
  let unitId: string;
  let section: TestSection;

  test("instructor publishes a unit with a quiz", async ({ page }) => {
    unitId = await createPublishedQuizUnit(page, INSTRUCTOR, unitName);
  });

  test("instructor creates a section and assigns the unit", async ({ page }) => {
    await login(page, INSTRUCTOR, "/sections");
    section = await createSection(page, `Homework Section ${Date.now()}`);

    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await assignUnit(page, section);
  });

  test("student joins the section with its join code", async ({ page }) => {
    await login(page, STUDENT_1);
    await joinSection(page, section);
  });

  test("dashboard shows the hero and the pending assignment", async ({
    page,
  }) => {
    await login(page, STUDENT_1);
    await expect(page.locator('[data-tour="dashboard-hero"]')).toBeVisible();

    const panel = await openSectionPanel(page, section);
    const card = panel
      .locator('[data-tour="assignment-card-pending"]')
      .filter({ hasText: unitName });
    await expect(
      card.getByRole("link", { name: "Start", exact: true }),
    ).toHaveAttribute("href", new RegExp(`/workbook/${unitId}$`));
  });

  test("student opens the workbook and answers the quiz", async ({ page }) => {
    await login(page, STUDENT_1);
    const panel = await openSectionPanel(page, section);
    await panel
      .locator('[data-tour="assignment-card-pending"]')
      .filter({ hasText: unitName })
      .getByRole("link", { name: "Start", exact: true })
      .click();
    await expectPath(page, `/workbook/${unitId}`);
    await completeQuiz(page);
  });

  test("dashboard shows the finished assignment with its score", async ({
    page,
  }) => {
    await login(page, STUDENT_1);
    const card = await openCompletedCard(page, section, unitName);
    await expect(card.getByText(/^100% · /)).toBeVisible();
    await expect(
      card.getByRole("link", { name: "Review", exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Practice", exact: true }),
    ).toBeVisible();
  });

  test("work with an opening date stays closed until then", async ({
    page,
    browser,
  }) => {
    const laterUnit = `Later Unit ${Date.now()}`;
    await createPublishedQuizUnit(page, INSTRUCTOR, laterUnit);
    await assignUnit(page, section, {
      opensAt: new Date(Date.now() + 5 * 60_000),
    });

    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();
    await login(studentPage, STUDENT_1);
    const panel = await openSectionPanel(studentPage, section);
    const card = panel
      .locator('[data-tour="assignment-card-pending"]')
      .filter({ hasText: laterUnit });
    await expect(card.getByText(/^Opens /)).toBeVisible();
    await expect(
      card.getByRole("link", { name: "Start", exact: true }),
    ).toHaveCount(0);
    await studentContext.close();
  });
});
