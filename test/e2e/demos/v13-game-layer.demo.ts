/**
 * Feature video 13: skill trees, squads and boss battles.
 *
 * The game layer on top of the coursework: the student's squad, the class
 * skill tree, the campaign and boss battle panel, and the squad directory.
 *
 * Output: test-results/demos/v13-game-layer.mp4
 */

import { test, expect } from "@playwright/test";
import { STUDENT_1 } from "../journeys/helpers";
import { recordDemo } from "./demoKit";

test("Feature 13: Skill trees, squads and boss battles", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  await recordDemo(
    browser,
    { name: "v13-game-layer", user: STUDENT_1, startPath: "/", warmPaths: ["/", "/squads"] },
    async (page, demo) => {
      await demo.chapter("Skill trees, squads and boss battles", "The game layer on top of the coursework");
      await expect(page.locator('[data-tour="dashboard"]')).toBeVisible({ timeout: 60_000 });

      // The student's squad and its combined XP.
      const squad = page.getByText("Your Squad", { exact: true }).locator("..");
      if (await squad.isVisible().catch(() => false)) {
        await demo.hover(squad, { dwellMs: 2000 });
      }

      // The skill tree for Japanese 101.
      const japanese = page.getByRole("button", { name: /^Japanese 101 - Period 1/ });
      await demo.reveal(japanese);
      if ((await japanese.getAttribute("aria-expanded")) !== "true") {
        await demo.click(japanese, { label: "Japanese 101" });
        await demo.beat(900);
      }
      const skills = page.getByRole("region", { name: /^Japanese 101 - Period 1/ })
        .getByRole("button", { name: /^Skills$/ }).first();
      await demo.click(skills, { label: "Skills" });
      const dialog = page.getByRole("dialog").first();
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      const nodes = dialog.locator(".react-flow__node");
      await demo.offCamera(() => expect(nodes.first()).toBeVisible({ timeout: 30_000 }), { keepMs: 1500 });
      await demo.beat(1500);
      const nodeCount = await nodes.count();
      for (let index = 0; index < Math.min(nodeCount, 3); index++) {
        await demo.hover(nodes.nth(index), { dwellMs: 1300 });
      }
      await demo.beat(1000);
      await demo.press("Escape");
      await expect(dialog).toBeHidden({ timeout: 10_000 });
      await demo.beat(600);

      // The campaign and its boss battle, where the squad's XP goes.
      const game = page.locator('[data-tour="dashboard-gamification"]');
      if (await game.isVisible().catch(() => false)) {
        await demo.reveal(game, { block: "center" });
        await demo.beat(800);
        await demo.hover(game, { dwellMs: 2500 });
      }

      // Where the squads stand: the directory of squads in the student's classes.
      await demo.click(page.getByRole("link", { name: "Squads" }).first(), { label: "Squads", timeout: 90_000 });
      await demo.offCamera(async () => {
        await page.waitForURL(/\/squads/, { timeout: 60_000 });
        await expect(page.getByText(/Dragon Scholars|Phoenix Writers/).first()).toBeVisible({ timeout: 60_000 });
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      }, { keepMs: 0 });
      await demo.beat(1500);
      await demo.hover(page.getByText(/Dragon Scholars/).first(), { dwellMs: 2500 });
      await demo.rest();
      await demo.beat(2000);
    },
  );
});
