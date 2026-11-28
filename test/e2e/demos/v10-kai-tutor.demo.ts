/**
 * Feature video 10: asking Kai, the AI tutor.
 *
 * A student inside an assignment opens Kai, asks a real question about the
 * lesson, reads the answer, and asks a follow-up. Run after demo 1 and
 * before demo 2: it opens the cell biology lesson demo 1 assigns.
 *
 * Output: test-results/demos/v10-kai-tutor.mp4
 */

import { test, expect } from "@playwright/test";
import { STUDENT_1 } from "../journeys/helpers";
import { recordDemo } from "./demoKit";
import { askAssistant, openAssignment, openAssistant } from "./featureSteps";

test("Feature 10: Asking Kai, the AI tutor", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  await recordDemo(
    browser,
    { name: "v10-kai-tutor", user: STUDENT_1, startPath: "/", warmPaths: ["/"] },
    async (page, demo) => {
      await demo.chapter("Kai, the AI tutor", "Stuck on a lesson? Ask Kai, who answers from the course material");
      await openAssignment(page, demo, /^Cell Biology and Photosynthesis/);
      const start = page.getByRole("button", { name: /^start$/i });
      if (await start.isVisible().catch(() => false)) await demo.click(start);
      // Wait for the lesson itself (the shell says "Untitled Unit" until the
      // content arrives).
      await demo.offCamera(async () => {
        await expect(page.locator('[data-tour="workbook"]')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText("Untitled Unit")).toHaveCount(0, { timeout: 60_000 });
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      }, { keepMs: 0 });
      await demo.beat(1500);

      const input = await openAssistant(page, demo);
      await askAssistant(page, demo, input, "What's the difference between a chloroplast and a mitochondrion?");
      await demo.rest();
      await demo.beat(3500);
      const followUp = await askAssistant(page, demo, input, "Can you give me another example?");
      await demo.reveal(followUp, { block: "start" });
      await demo.rest();
      await demo.beat(4000);
    },
  );
});
