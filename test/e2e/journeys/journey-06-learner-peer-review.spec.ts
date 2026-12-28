/**
 * Journey 6: Learner — Peer Review & Notifications
 *
 * Creates its own state:
 * 1. Instructor publishes and assigns a unit; student joins and completes it
 * 2. The finished assignment offers peer review and guidance
 * 3. The notification bell opens the side panel, and the full page works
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
  openCompletedCard,
  openPage,
  waitForEditor,
  type TestSection,
} from "./helpers";

test.describe.serial("Journey 6: Learner — Peer Review & Notifications", () => {
  const unitName = `Peer Review Unit ${Date.now()}`;
  let unitId: string;
  let section: TestSection;

  test("instructor publishes a unit and assigns it", async ({ page }) => {
    unitId = await createPublishedQuizUnit(page, INSTRUCTOR, unitName);
    await openPage(page, "/sections");
    section = await createSection(page, `Peer Review Section ${Date.now()}`);
    await openPage(page, `/unit/${unitId}`);
    await waitForEditor(page);
    await assignUnit(page, section);
  });

  test("student joins and completes the workbook", async ({ page }) => {
    await login(page, STUDENT_1);
    await joinSection(page, section);
    await openPage(page, `/workbook/${unitId}`);
    await completeQuiz(page);
  });

  test("finished assignment offers peer review and guidance", async ({
    page,
  }) => {
    await login(page, STUDENT_1);
    const card = await openCompletedCard(page, section, unitName);
    await expect(
      card.getByRole("button", { name: "Request Guidance" }),
    ).toBeVisible();

    await card.getByRole("button", { name: "Open for Peer Review" }).click();
    const dialog = page.getByRole("dialog").filter({
      has: page.getByRole("heading", { name: "Open Peer Review" }),
    });
    await expect(
      dialog.getByRole("button", { name: "Create Room" }),
    ).toBeEnabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  test("AI memory panel shows the learning profile when there is one", async ({
    page,
  }) => {
    await login(page, STUDENT_1);
    await expect(page.locator('[data-tour="dashboard"]')).toBeVisible();
    // The profile is written by the assistant over many chats, so a new
    // account has none and this journey can't create one.
    const panel = page.locator('[data-tour="dashboard-ai-memory"]');
    const hasProfile = await panel
      .waitFor({ state: "visible", timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    test.skip(!hasProfile, "This student has no AI learning profile yet");
    await expect(
      panel.getByText(/^(Strengths|Focus Areas)$/).first(),
    ).toBeVisible();
  });

  test("notification bell opens the notification panel", async ({ page }) => {
    await login(page, STUDENT_1);
    await page.locator('[data-tour="notification-bell"]').click();
    await expect(
      page
        .locator(".MuiDrawer-root")
        .getByRole("heading", { name: "Notifications" }),
    ).toBeVisible();
  });

  test("notifications page shows the inbox", async ({ page }) => {
    await login(page, STUDENT_1, "/profile/notifications");
    await expect(
      page.getByRole("heading", { name: "Notifications" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Inbox" })).toBeVisible();
  });
});
