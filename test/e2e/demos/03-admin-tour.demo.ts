/**
 * Demo video 3: Admin tours the platform tools.
 *
 * Storyline: admin hub -> analytics -> vocabulary -> questions -> files ->
 * moderation -> settings -> recycle bin, opening each tool from its card on
 * the hub. Read-only: nothing is created, edited or deleted.
 *
 * Page loads are cut out of the video, so each Open click lands straight on
 * the loaded tool.
 *
 * Output: test-results/demos/03-admin-tour.mp4
 */

import { test, expect } from "@playwright/test";
import { ADMIN } from "../journeys/helpers";
import { recordDemo } from "./demoKit";

const STOPS = [
  { href: "/admin/analytics", title: "Analytics", ready: /Platform Analytics/, note: "Platform usage and learning trends", scroll: [600, 600] },
  { href: "/admin/words", title: "Vocabulary", ready: /Word List Maintenance/, note: "Every word across every unit", scroll: [500] },
  { href: "/admin/questions", title: "Question bank", ready: /Question Bank Maintenance/, note: "Shared practice questions", scroll: [500] },
  { href: "/admin/files", title: "Files", ready: /File List Maintenance/, note: "Audio, video, images and documents", scroll: [500] },
  { href: "/admin/moderation", title: "Moderation", ready: /Content Moderation/, note: "Review flagged content", scroll: [] },
  { href: "/admin/settings", title: "Settings", ready: /gamification|game design|platform settings/i, note: "Platform configuration", scroll: [500] },
  { href: "/recycle-bin", title: "Recycle bin", ready: /Recycle Bin/i, note: "Restore anything deleted by mistake", scroll: [] },
] as const;

test("Demo 3: Admin tours the platform", async ({ browser }) => {
  await recordDemo(
    browser,
    {
      name: "03-admin-tour",
      user: ADMIN,
      startPath: "/admin",
      warmPaths: ["/admin", ...STOPS.map((stop) => stop.href)],
    },
    async (page, demo) => {
      await demo.chapter(
        "Admin: run the platform",
        "Analytics, content, moderation and settings in one hub",
      );
      const hubHeading = page.getByRole("heading", { name: "Admin", exact: true });
      await expect(hubHeading).toBeVisible();
      await demo.beat(1500);

      for (const [index, stop] of STOPS.entries()) {
        const open = page.locator(`a[href$="${stop.href}"]`).filter({ hasText: /^Open$/ });
        await expect(open).toBeVisible({ timeout: 30_000 });
        // Rest on the card's title so its description can be read, then open it.
        const card = open.locator("xpath=ancestor::*[contains(@class,'MuiPaper-root')][1]");
        await demo.hover(card.getByRole("heading").first(), { dwellMs: 900 });
        // Opening a tool loads a new page, which can take a while in dev.
        await demo.click(open, { label: `Open ${stop.title}`, timeout: 90_000 });
        await demo.offCamera(async () => {
          await expect(page, `Admin tool ${stop.title} redirected away from ${stop.href}`)
            .toHaveURL(new RegExp(`${stop.href}/?(?:\\?.*)?$`), { timeout: 60_000 });
          await expect(page.getByRole("heading", { name: stop.ready }).first()).toBeVisible({ timeout: 60_000 });
          await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
        }, { keepMs: 0 });
        await expect(page.getByText("Access denied", { exact: true })).toHaveCount(0);

        await demo.beat(2200);
        for (const dy of stop.scroll) {
          await demo.scroll(dy);
          await demo.beat(1800);
        }

        if (index < STOPS.length - 1) {
          // Back to the hub for the next tool; the reload is cut as well.
          await demo.offCamera(async () => {
            await page.goBack({ waitUntil: "domcontentloaded" });
            await expect(hubHeading).toBeVisible({ timeout: 60_000 });
            await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
          }, { keepMs: 0 });
          await demo.beat(600);
        }
      }
    },
  );
});
