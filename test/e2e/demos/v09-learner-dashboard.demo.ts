/**
 * Feature video 9: the learner dashboard.
 *
 * Run after demo 1, so Up Next is the lesson Maria just assigned.
 *
 * One-click sign-in as a student, then what they see: the Up Next card,
 * assignments grouped by class with badges, the campaign timeline, and Up
 * Next opening the assignment.
 *
 * Output: test-results/demos/v09-learner-dashboard.mp4
 */

import { test, expect } from "@playwright/test";
import { STUDENT_1 } from "../journeys/helpers";
import { recordDemo } from "./demoKit";

test("Feature 9: The learner dashboard", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  await recordDemo(
    browser,
    { name: "v09-learner-dashboard", user: STUDENT_1, startPath: "/", startSignedOut: true },
    async (page, demo) => {
      // One-click sign-in with the seeded learner.
      await demo.click(page.getByRole("button", { name: /Emma Johnson/i }), { label: "Learner account" });
      await demo.beat(500);
      await demo.click(page.getByRole("button", { name: /^Sign in as /i }).first(), { label: "Sign in" });
      await demo.offCamera(async () => {
        await expect(page.locator("#user-button")).toBeVisible({ timeout: 60_000 });
        await expect(page.locator('[data-tour="dashboard"]')).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      }, { keepMs: 600 });
      await demo.beat(2000);

      // The Up Next card at the top.
      const upNext = page.getByRole("article").first();
      await demo.hover(upNext, { dwellMs: 1800 });

      // Assignments grouped by class, with badges on finished work.
      const sections = page.getByRole("navigation", { name: "Your enrolled sections" });
      await demo.reveal(sections, { block: "start" });
      await demo.beat(1500);
      await demo.scroll(450);
      await demo.beat(1500);
      const badge = page.locator('[data-tour="assignment-card-completed"]').first();
      if (await badge.isVisible().catch(() => false)) {
        await demo.hover(badge, { dwellMs: 1500 });
      }

      // The campaign timeline.
      const timeline = page.getByLabel(/campaign|chapter/i).first();
      if (await timeline.isVisible().catch(() => false)) {
        await demo.reveal(timeline, { block: "start" });
        await demo.hover(timeline, { dwellMs: 2000 });
      }

      // Back to Up Next and open the assignment.
      await demo.reveal(upNext);
      const start = upNext.getByRole("link", { name: /^(Start|Continue|Resume)$/ }).first();
      await demo.click(start, { label: "Start", timeout: 90_000 });
      await demo.offCamera(async () => {
        await page.waitForURL(/\/workbook\//, { timeout: 60_000 });
        // Wait for the lesson itself (or its Start gate), not just the shell.
        await expect(
          page.getByRole("button", { name: /^start$/i }).or(page.locator('[data-tour="workbook"]')).first(),
        ).toBeVisible({ timeout: 90_000 });
        await expect(page.getByText("Untitled Unit", { exact: true })).toHaveCount(0, { timeout: 30_000 });
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      }, { keepMs: 1200 });
      await demo.beat(2500);
    },
  );
});
