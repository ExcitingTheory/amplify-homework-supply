/**
 * Feature video 12: XP, level-ups and badges.
 *
 * Where a student's progress shows: the level and streak in the profile
 * menu, the XP history (each activity and what it earned), and the badges on
 * their profile. Run after demo 2, so the newest XP is from finishing that
 * lesson. Demo 2's ending shows the XP and celebration as the lesson is
 * finished.
 *
 * Output: test-results/demos/v12-xp-badges.mp4
 */

import { test, expect } from "@playwright/test";
import { STUDENT_1 } from "../journeys/helpers";
import { recordDemo } from "./demoKit";

test("Feature 12: XP, level-ups and badges", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  await recordDemo(
    browser,
    { name: "v12-xp-badges", user: STUDENT_1, startPath: "/", warmPaths: ["/", "/xp-history", "/profile"] },
    async (page, demo) => {
      await demo.chapter("XP, levels and badges", "Every activity earns XP, fills the level bar and unlocks badges");
      await expect(page.locator('[data-tour="dashboard"]')).toBeVisible({ timeout: 60_000 });

      // Badges earned so far, on the dashboard.
      const badgeRow = page.locator('[data-tour="dashboard"] img').first();
      if (await badgeRow.isVisible().catch(() => false)) await demo.hover(badgeRow, { dwellMs: 1500 });

      // Level and streak at a glance in the profile menu.
      const profile = page.getByRole("button", { name: "Profile" });
      await demo.click(profile, { label: "Profile menu" });
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible({ timeout: 15_000 });
      await demo.beat(2500);

      // XP history: each activity and what it earned.
      await demo.click(menu.getByRole("menuitem", { name: /XP History/i }), { label: "XP History", timeout: 90_000 });
      await demo.offCamera(async () => {
        await page.waitForURL(/\/xp-history/, { timeout: 60_000 });
        await expect(page.getByText(/\d+\s*XP/).first()).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      }, { keepMs: 0 });
      await demo.beat(2500);
      await demo.scroll(450);
      await demo.beat(2000);

      // Badges on the profile.
      await demo.click(page.getByRole("button", { name: "Profile" }), { label: "Profile menu" });
      await demo.click(page.getByRole("menu").getByRole("menuitem", { name: /^\s*Profile$/i }), { label: "Profile", timeout: 90_000 });
      await demo.offCamera(async () => {
        await page.waitForURL(/\/profile/, { timeout: 60_000 });
        // /profile forwards to /profile/<username>; wait for the page itself,
        // not just the address, so the video never shows a blank screen.
        await expect(page.locator("main").getByText(/Emma Johnson|badges/i).first()).toBeVisible({ timeout: 120_000 });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(800);
      }, { keepMs: 0 });
      await demo.beat(1800);
      const badgeHeading = page.getByRole("heading", { name: /badges/i }).first();
      if (await badgeHeading.isVisible().catch(() => false)) {
        await demo.reveal(badgeHeading, { block: "start" });
      } else {
        await demo.scroll(500);
      }
      await demo.beat(1500);
      await demo.rest();
      await demo.beat(3000);
    },
  );
});
