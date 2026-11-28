/**
 * Feature video 3: Sage writes exercises.
 *
 * The teacher opens Sage beside a unit, asks for practice questions on the
 * unit's vocabulary, and inserts what Sage writes into the lesson.
 *
 * Output: test-results/demos/v03-sage-writes-exercises.mp4
 */

import { test, expect } from "@playwright/test";
import { INSTRUCTOR } from "../journeys/helpers";
import { recordDemo } from "./demoKit";
import { askAssistant, editorOf, openAssistant, openUnitForEditing, savedEditorBlocks } from "./featureSteps";

test("Feature 3: Sage writes exercises", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  await recordDemo(
    browser,
    {
      name: "v03-sage-writes-exercises",
      user: INSTRUCTOR,
      startPath: "/units",
      warmPaths: ["/units"],
      // Undo takes the quiz back out, so the seeded lesson the other videos
      // use stays as it was.
      afterRecording: async (page) => {
        const editor = editorOf(page);
        const undo = page.getByTestId("chat-messages").getByRole("button", { name: "Undo" }).last();
        if (!(await undo.isVisible().catch(() => false))) return;
        const before = await editor.locator(":scope > [data-demo-before]").count();
        await undo.click();
        await expect
          .poll(() => editor.locator(":scope > :not([data-demo-before])").count(), { timeout: 15_000 })
          .toBe(0)
          .catch(() => {});
        // Edits are saved every 2 s; then check a new session opens the
        // lesson without the quiz.
        await page.waitForTimeout(8000);
        const saved = await savedEditorBlocks(page);
        if (saved.length !== before) {
          console.log(`[demo warning] Undo was not saved: a new session shows ${saved.length} blocks, ${before} before inserting`);
        }
      },
    },
    async (page, demo) => {
      await demo.chapter("Sage, the authoring assistant", "Ask for a quiz and drop it into the lesson");
      await openUnitForEditing(page, demo, /Japanese Greetings/);
      // With no caret placed, Sage's blocks go to the end of the lesson.
      const editor = editorOf(page);
      await demo.beat(1500);
      const input = await openAssistant(page, demo);
      const reply = await askAssistant(
        page,
        demo,
        input,
        "Add a short multiple-choice quiz to this lesson: three questions on what こんにちは, ありがとう and さようなら mean.",
      );
      await demo.reveal(reply, { block: "start" });
      await demo.rest();
      await demo.beat(2500);

      // Sage proposes blocks with an Insert button under its reply. It often
      // drafts the quiz first and asks before adding it; say yes.
      const insert = page
        .getByTestId("chat-messages")
        .getByRole("button", { name: /^Insert( into (Editor|editor|lesson))?$/ })
        .last();
      if (!(await insert.isVisible().catch(() => false))) {
        const followUp = await askAssistant(page, demo, input, "Yes, please add it to the lesson.");
        await demo.reveal(followUp, { block: "start" });
        await demo.beat(1500);
      }
      await demo.offCamera(() => expect(insert).toBeVisible({ timeout: 60_000 }), { keepMs: 1500 });
      await demo.reveal(insert);
      await demo.beat(800);
      // Mark the lesson's blocks so the new ones can be found after inserting.
      await editor.evaluate((root) => {
        for (const child of Array.from(root.children)) child.setAttribute("data-demo-before", "");
      });
      await demo.click(insert, { label: "Insert into lesson" });
      // The editor glides to the new quiz on its own.
      const inserted = editor.locator(":scope > :not([data-demo-before])").filter({ hasText: /\S/ }).first();
      await expect(inserted).toBeVisible({ timeout: 10_000 });
      await demo.beat(2200);
      await demo.reveal(inserted, { block: "start" });
      await demo.rest();
      await demo.beat(3500);

    },
  );
});
