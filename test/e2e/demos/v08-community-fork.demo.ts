/**
 * Feature video 8: forking a unit from the community.
 *
 * Browse units other teachers have shared, fork one, and make a small edit
 * to the copy in your own editor. Recorded as James, the second seeded
 * instructor, forking one of Maria's units. The fork is recycled afterwards.
 *
 * Output: test-results/demos/v08-community-fork.mp4
 */

import { test, expect } from "@playwright/test";
import { recordDemo } from "./demoKit";
import { editorOf, recycleUnit, SECOND_INSTRUCTOR, waitForEditorSync } from "./featureSteps";
import type { CreatedDemoUnit } from "./demoUnitCleanup";

/** The community unit James forks (seeded, owned by Maria). */
const FORKED_UNIT = "Photosynthesis";

test("Feature 8: Forking a unit from the community", async ({ browser, request }) => {
  test.setTimeout(15 * 60_000);
  let fork: CreatedDemoUnit | undefined;
  try {
    await recordDemo(
      browser,
      // James forks one of Maria's published units: the Community tab lists
      // published units owned by other teachers.
      { name: "v08-community-fork", user: SECOND_INSTRUCTOR, startPath: "/units", warmPaths: ["/units"] },
      async (page, demo) => {
        await demo.chapter("Community units", "Fork a unit another teacher shared and make it yours");
        await expect(page.locator('[data-tour="units-page"]')).toBeVisible({ timeout: 30_000 });
        await demo.click(page.getByRole("tab", { name: "Community" }));
        const forkButtons = page.getByRole("button", { name: /^Fork/ });
        await demo.offCamera(() => expect(forkButtons.first()).toBeVisible({ timeout: 60_000 }), { keepMs: 1500 });
        await demo.beat(1500);
        if ((await forkButtons.count()) > 3) {
          await demo.scroll(400);
          await demo.beat(1200);
          await demo.scroll(-400);
        }
        // Fork Maria's Photosynthesis lesson, a seeded biology unit, rather
        // than whichever card the list happens to put first, so the copy
        // suits the class period James adapts it for.
        const card = page
          .locator(".MuiCard-root")
          .filter({ has: page.getByText(FORKED_UNIT, { exact: true }) })
          .first();
        const target = card.getByRole("button", { name: /^Fork/ });
        await expect(target).toBeVisible({ timeout: 30_000 });
        await demo.hover(card, { dwellMs: 1000 });
        // Remember the API address and token so the fork can be recycled later.
        const api: { current?: { url: string; authorization: string } } = {};
        page.on("request", (req) => {
          const authorization = req.headers().authorization;
          if (req.url().includes("appsync-api") && authorization) api.current = { url: req.url(), authorization };
        });
        await demo.click(target, { label: "Fork", timeout: 90_000 });
        const editor = editorOf(page);
        await demo.offCamera(async () => {
          await page.waitForURL(/\/unit\/[a-f0-9-]+/, { timeout: 90_000 });
          await expect(editor).toBeVisible({ timeout: 90_000 });
          // The copy's lesson arrives after the editor frame: wait for it.
          await expect(editor).toContainText(/\S/, { timeout: 60_000 });
          await waitForEditorSync(page);
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
        }, { keepMs: 1500 });
        const forkId = /\/unit\/([a-f0-9-]+)/.exec(page.url())?.[1];
        if (forkId && api.current) fork = { id: forkId, graphqlUrl: api.current.url, authorization: api.current.authorization };
        await demo.beat(2000);
        // One small edit: a note for this class at the top of the lesson.
        const first = editor.locator(":scope > *").first();
        await demo.click(first, { label: "First line", position: { x: 6, y: 10 } });
        await demo.press("Home");
        await demo.typeHere("Adapted for Period 3: ");
        await demo.beat(2500);
      },
    );
  } finally {
    if (fork?.graphqlUrl) await recycleUnit(request, fork);
  }
});
