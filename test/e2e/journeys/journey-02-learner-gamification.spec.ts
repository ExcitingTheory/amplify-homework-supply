/**
 * Journey 2: Learner — XP, Practice & Squads
 *
 * Creates its own state:
 * 1. Instructor publishes and assigns a unit; student joins and completes it
 * 2. The student's XP goes up, and the user menu shows level and XP
 * 3. Section progress, practice drills and squads are reachable
 * 4. Leaderboards stay hidden from students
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
  readTotalXP,
  waitForEditor,
  type TestSection,
} from "./helpers";

test.describe.serial("Journey 2: Learner — XP, Practice & Squads", () => {
  const unitName = `XP Unit ${Date.now()}`;
  let unitId: string;
  let section: TestSection;

  test("instructor publishes a unit and assigns it", async ({ page }) => {
    unitId = await createPublishedQuizUnit(page, INSTRUCTOR, unitName);
    await openPage(page, "/sections");
    section = await createSection(page, `XP Section ${Date.now()}`);
    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await assignUnit(page, section);
  });

  test("completing a workbook earns XP", async ({ page }) => {
    await login(page, STUDENT_1);
    await joinSection(page, section);
    const before = await readTotalXP(page);

    await openPage(page, `/workbook/${unitId}`);
    await completeQuiz(page);

    // XP is awarded after the grade is saved, and this page is rendered on the
    // server, so it is loaded again until the award shows.
    await expect
      .poll(() => readTotalXP(page), { timeout: 60_000 })
      .toBeGreaterThan(before);
    await expect(
      page.getByTestId("xp-history-list").getByText(/^\+\d+ XP$/).first(),
    ).toBeVisible();
  });

  test("user menu shows level and total XP", async ({ page }) => {
    await login(page, STUDENT_1);
    await page.locator("#user-button").click();
    const menu = page.locator("#user-menu");
    await expect(menu.getByText(/^Level \d+ · /)).toBeVisible();
    // Zero until the student's XP has loaded, and zero again if it never does.
    await expect(menu.getByText(/^[\d,]*[1-9][\d,]* XP$/)).toBeVisible();
  });

  test("dashboard section panel shows completion", async ({ page }) => {
    await login(page, STUDENT_1);
    const panel = await openSectionPanel(page, section);
    await expect(panel.getByText("1 done", { exact: true })).toBeVisible();
  });

  test("Practice opens the drill page for that unit", async ({ page }) => {
    await login(page, STUDENT_1);
    const card = await openCompletedCard(page, section, unitName);
    await card.getByRole("button", { name: "Practice", exact: true }).click();
    await expectPath(page, `/drill/${unitId}`);
    await expect(
      page.getByRole("button", { name: "Generate new drill" }),
    ).toBeVisible({ timeout: 30_000 });
  });

  test("students are sent home from the leaderboard address", async ({
    page,
  }) => {
    // Leaderboards are only on section pages, for that section's instructors.
    await login(page, STUDENT_1);
    await page.goto("/leaderboard");
    await expectPath(page, "/");
    await expect(page.locator('[data-tour="dashboard"]')).toBeVisible();
  });

  test("squads page shows the squad directory", async ({ page }) => {
    await login(page, STUDENT_1, "/squads");
    await expect(
      page
        .locator('[data-tour="squads-page"]')
        .getByRole("heading", { name: "All Squads" }),
    ).toBeVisible();
  });
});
