/**
 * Feature video 1: ghost text in the editor.
 *
 * A teacher starts a sentence, the editor suggests the rest in gray, and Tab
 * accepts it; then once more on the next line so it reads as a pattern.
 * Uses a throwaway unit that is recycled afterwards.
 *
 * Output: test-results/demos/v01-ghost-text.mp4
 */

import { test, expect } from "@playwright/test";
import { INSTRUCTOR } from "../journeys/helpers";
import { recordDemo } from "./demoKit";
import type { CreatedDemoUnit } from "./demoUnitCleanup";
import { createUnit, editorOf, nameUnit, recycleUnit } from "./featureSteps";

test("Feature 1: Ghost text in the editor", async ({ browser, request }) => {
  test.setTimeout(15 * 60_000);
  let unit: CreatedDemoUnit | undefined;
  try {
    await recordDemo(
      browser,
      { name: "v01-ghost-text", user: INSTRUCTOR, startPath: "/units", warmPaths: ["/units"] },
      async (page, demo) => {
        await demo.chapter("Ghost text", "Start a sentence and the editor offers the rest. Tab accepts it.");
        unit = await createUnit(page, demo);
        await nameUnit(page, demo, "Ordering at a restaurant");
        const editor = editorOf(page);
        await demo.click(editor, { label: "Editor", position: { x: 80, y: 24 } });
        await demo.beat(600);

        const ghost = editor
          .locator('span[contenteditable="false"][spellcheck="false"]')
          .filter({ hasText: /Tab.*accept/i })
          .first();
        const suggestAndAccept = async (start: string) => {
          await demo.typeHere(start);
          // Stop typing: the suggestion arrives after a short pause.
          await demo.offCamera(() => expect(ghost).toBeVisible({ timeout: 60_000 }), { keepMs: 6000 });
          await demo.rest();
          await demo.beat(2600);
          await demo.press("Tab");
          await expect(ghost).toHaveCount(0);
          // The accepted text joins on with a space (or punctuation), not glued
          // onto the last word as in "how toorder".
          const escaped = start.replace(/[.*+?^$|()[\]{}\\]/g, "\\$&");
          await expect(editor).toContainText(new RegExp(`${escaped}[\\s.,:;!?]`));
          await demo.beat(1800);
        };

        await suggestAndAccept("In this lesson you will learn how to");
        await demo.press("Enter");
        await suggestAndAccept("Useful phrases for ordering include");
        await demo.beat(1500);
      },
    );
  } finally {
    await recycleUnit(request, unit);
  }
});
