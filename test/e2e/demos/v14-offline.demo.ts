/**
 * Feature video 14: working offline.
 *
 * A student saves a lesson for offline use, loses the connection, keeps
 * working, and the answer goes through and is graded when the connection
 * returns. Recorded as Aiko (student3) on the lesson demo 1 assigns to her
 * class, Biology 101: she defines the first vocabulary word, the
 * connection drops, she defines the next one, and it is graded once she is
 * back online. Run demo 1 first (it writes instructor-lesson.json); demo 2
 * is Emma's, so the two never share a grade.
 *
 * Output: test-results/demos/v14-offline.mp4
 */

import { test, expect } from "@playwright/test";
import { passwordForTestUser } from "../../devCredentials";
import { recordDemo } from "./demoKit";
import { openAssignment } from "./featureSteps";
import { loadInstructorLesson, studentDefinitionFor } from "./instructorLesson";

const STUDENT_3 = {
  username: "student3@example.com",
  password: passwordForTestUser("student3@example.com", "LEARNER_PASSWORD"),
};

const LESSON = /^Cell Biology and Photosynthesis/;

test("Feature 14: Working offline", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  const lesson = loadInstructorLesson();
  await recordDemo(
    browser,
    { name: "v14-offline", user: STUDENT_3, startPath: "/", warmPaths: ["/"] },
    async (page, demo) => {
      await demo.chapter("Working offline", "Keep working without a connection; it catches up when you're back");
      await expect(page.locator('[data-tour="dashboard"]')).toBeVisible({ timeout: 60_000 });

      // The lesson is on the "Today" card, or listed under her biology class
      // (one click opens the class).
      const card = page.getByRole("article", { name: LESSON }).first();
      await page.waitForTimeout(1500);
      if (!(await card.isVisible().catch(() => false))) {
        const biology = page.getByRole("button", { name: /^Biology 101/ });
        await expect(biology).toBeVisible({ timeout: 30_000 });
        if ((await biology.getAttribute("aria-expanded")) !== "true") {
          await demo.click(biology, { label: "Biology 101" });
          await demo.beat(900);
        }
      }
      await expect(card).toBeVisible({ timeout: 30_000 });
      await demo.reveal(card);
      const saveOffline = card.getByRole("button", { name: "Download for offline use" });
      await demo.click(saveOffline, { label: "Save offline" });
      // The button reports when the lesson is stored on the device.
      await demo.offCamera(
        () => expect(saveOffline).not.toHaveText(/^\s*Save offline\s*$/, { timeout: 20_000 }),
        { keepMs: 2500 },
      ).catch(() => {});
      await demo.beat(1500);

      await openAssignment(page, demo, LESSON);
      const start = page.getByRole("button", { name: /^start$/i });
      // A vocabulary prompt she has not answered yet.
      const openInputs = page
        .locator('[data-block-type="answer"]')
        .getByTestId("answer-input")
        .and(page.locator('[contenteditable="true"]'));
      await demo.offCamera(async () => {
        await expect(start.or(page.locator('[data-tour="workbook"]')).first()).toBeVisible({ timeout: 90_000 });
      }, { keepMs: 0 });
      if (await start.isVisible().catch(() => false)) await demo.click(start);
      // Wait for the lesson itself before the connection drops.
      await demo.offCamera(async () => {
        await expect(openInputs.first()).toBeVisible({ timeout: 90_000 });
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      }, { keepMs: 0 });
      const inputFor = async () => {
        const wordId = await openInputs.first().getAttribute("data-word-id");
        const word = wordId && lesson.answerWordById[wordId];
        if (!word) throw new Error(`No recorded vocabulary word for ${wordId}`);
        // The block shows the word and asks for its definition.
        const answer = studentDefinitionFor(word);
        const input = page
          .locator('[data-block-type="answer"]')
          .getByTestId("answer-input")
          .and(page.locator(`[data-word-id=${JSON.stringify(wordId)}]`));
        return { input, answer, panel: input.locator("xpath=ancestor::li[1]") };
      };

      // The first prompt, online.
      const first = await inputFor();
      await demo.reveal(first.input);
      await demo.beat(1200);
      await demo.type(first.input, first.answer);
      await demo.click(first.panel.getByRole("button", { name: /^Submit/i }), { label: "Submit" });
      await demo.offCamera(
        () => expect(first.input).toHaveAttribute("contenteditable", "false", { timeout: 90_000 }),
        { keepMs: 2000 },
      );
      await demo.beat(1500);
      const { input, answer, panel } = await inputFor();
      await demo.reveal(input);
      await demo.beat(1000);

      // The connection drops.
      await page.context().setOffline(true);
      const offlineNotice = page.getByRole("status").filter({ hasText: /offline/i }).first();
      await expect(offlineNotice).toBeVisible({ timeout: 15_000 });
      await demo.beat(2500);

      // Keep working: answer the next prompt while offline. It is saved on
      // the device and waits for the real grader.
      await demo.type(input, answer);
      await demo.click(panel.getByRole("button", { name: /^Submit/i }), { label: "Submit" });
      const waiting = panel.getByTestId("answer-pending");
      await expect(waiting).toBeVisible({ timeout: 15_000 });
      await demo.rest();
      await demo.beat(3500);

      // Back online: the saved answer syncs and is graded.
      await page.context().setOffline(false);
      await demo.offCamera(async () => {
        await expect(offlineNotice).toBeHidden({ timeout: 60_000 }).catch(() => {});
        // Synced and graded: the verdict replaces the waiting note.
        await expect(waiting).toBeHidden({ timeout: 120_000 });
        await expect(input).toHaveAttribute("contenteditable", "false", { timeout: 90_000 });
        await expect(panel).toContainText(answer);
      }, { keepMs: 3000 });
      await demo.beat(3500);
    },
  );
});
