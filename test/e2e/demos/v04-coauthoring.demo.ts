/**
 * Feature video 4: co-authoring in real time.
 *
 * Two teachers in the same unit at once, side by side: each sees the other's
 * presence, edits appear in the other window as they are typed, and both type
 * at the same time in different paragraphs.
 *
 * Setup (not recorded): Maria makes a throwaway unit and adds James as an
 * editor. The unit is recycled afterwards.
 *
 * Output: test-results/demos/v04-coauthoring.mp4
 */

import { test, expect, type Page } from "@playwright/test";
import { INSTRUCTOR } from "../journeys/helpers";
import { recordSplitDemo } from "./demoKit";
import type { CreatedDemoUnit } from "./demoUnitCleanup";
import { editorOf, recycleUnit, SECOND_INSTRUCTOR } from "./featureSteps";

/**
 * Unrecorded: create a unit with two paragraphs and give James edit access.
 * Access is granted through the backend's own grantCollaboratorAccess
 * mutation (what the editor's Collaborators panel calls), keeping the video
 * on the live editing.
 */
async function prepareSharedUnit(
  page: Page,
  rightUsername: string,
  track: (unit: CreatedDemoUnit) => void,
): Promise<string> {
  await page.goto("/units", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-tour="units-page"]')).toBeVisible({ timeout: 60_000 });
  const creation = page.waitForResponse((response) =>
    response.url().includes("appsync-api") &&
    /\bcreateUnit\s*\(/.test(response.request().postDataJSON()?.query || ""));
  await page.locator('[data-tour="create-unit-button"]').first().click();
  const response = await creation;
  const body = await response.json();
  const id: string = body.data.createUnit.id;
  const api = { url: response.url(), authorization: response.request().headers().authorization };
  track({ id, graphqlUrl: api.url, authorization: api.authorization });
  const opened = await page.waitForURL(/\/unit\//, { timeout: 20_000 }).then(() => true, () => false);
  if (!opened) await page.goto(`/unit/${id}`, { waitUntil: "domcontentloaded" });
  const editor = editorOf(page);
  await expect(editor).toBeVisible({ timeout: 90_000 });
  await page.locator('[data-tour="unit-title"]').click();
  await page.getByTestId("unit-name-input").locator("input").fill("Greetings for the first week");
  await editor.click();
  await page.keyboard.type("Start each class by greeting your partner in Japanese.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Practise the evening greeting before you leave.");
  await page.keyboard.press("Escape");
  await page.getByTestId("save-button").click().catch(() => {});
  await page.waitForTimeout(3000);

  const grant = await page.request.post(api.url, {
    headers: { authorization: api.authorization },
    data: {
      query: `mutation GrantDemoCoauthor($unitId: ID!, $collaboratorId: String!, $permission: String!) {
        grantCollaboratorAccess(unitId: $unitId, collaboratorId: $collaboratorId, permission: $permission)
      }`,
      variables: { unitId: id, collaboratorId: rightUsername, permission: "EDIT" },
    },
  });
  const grantBody = await grant.json();
  expect(grantBody.errors, JSON.stringify(grantBody.errors)).toBeUndefined();
  return `/unit/${id}`;
}

test("Feature 4: Co-authoring in real time", async ({ browser, request }) => {
  test.setTimeout(20 * 60_000);
  let unit: CreatedDemoUnit | undefined;
  try {
    await recordSplitDemo(
      browser,
      {
        name: "v04-coauthoring",
        startPath: "/units",
        left: { user: INSTRUCTOR },
        right: { user: SECOND_INSTRUCTOR },
        prepare: (page, { rightUsername }) => prepareSharedUnit(page, rightUsername, (created) => (unit = created)),
      },
      async (left, right) => {
        const leftEditor = editorOf(left.page);
        const rightEditor = editorOf(right.page);
        await expect(leftEditor).toBeVisible({ timeout: 90_000 });
        await expect(rightEditor).toBeVisible({ timeout: 90_000 });
        await Promise.all([
          left.chapter("Co-authoring", "Maria, on the left"),
          right.chapter("Co-authoring", "James, on the right"),
        ]);
        await left.beat(2000);

        // Maria adds to the first paragraph; it appears for James as she types.
        const leftFirst = leftEditor.locator(":scope > *").first();
        await left.click(leftFirst, { label: "End of first paragraph" });
        await left.press("End");
        await left.typeHere(" Use こんにちは before noon.");
        await expect(rightEditor).toContainText("Use こんにちは before noon.", { timeout: 30_000 });
        await left.beat(1500);

        // James edits the second paragraph; Maria sees it.
        const rightSecond = rightEditor.locator(":scope > *").nth(1);
        await right.click(rightSecond, { label: "End of second paragraph" });
        await right.press("End");
        await right.typeHere(" Then try こんばんは.");
        await expect(leftEditor).toContainText("Then try こんばんは.", { timeout: 30_000 });
        await right.beat(1500);

        // Both type at the same time in different paragraphs.
        await Promise.all([
          left.typeHere(" Bow slightly as you say it."),
          right.typeHere(" Smile when you say goodbye."),
        ]);
        await expect(leftEditor).toContainText("Smile when you say goodbye.", { timeout: 30_000 });
        await expect(rightEditor).toContainText("Bow slightly as you say it.", { timeout: 30_000 });
        await Promise.all([left.rest(), right.rest()]);
        await left.beat(3000);
      },
    );
  } finally {
    await recycleUnit(request, unit);
  }
});
