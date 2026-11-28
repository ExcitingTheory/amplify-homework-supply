/**
 * Steps shared by the short feature videos (v01-v14). Each one acts through
 * the demo kit, so the pointer glides and clicks once, and slow waits keep
 * only their first moments on camera.
 */

import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { passwordForTestUser } from "../../devCredentials";
import type { Demo } from "./demoKit";
import { recycleFailedDemoUnit, type CreatedDemoUnit } from "./demoUnitCleanup";

/** The second seeded instructor (James Wilson), who has no classes of his own. */
export const SECOND_INSTRUCTOR = {
  username: "instructor2@example.com",
  password: passwordForTestUser("instructor2@example.com", "TEACHER2_PASSWORD"),
};

/** The unit editor's main text area. */
export const editorOf = (page: Page) => page.getByRole("textbox", { name: "Edit", exact: true });

/**
 * The top-level blocks the editor at the page's address shows in a new
 * session: a fresh browser context with the same sign-in but no local copy of
 * the document, so it reflects only what the server saved. Off camera.
 */
export async function savedEditorBlocks(page: Page): Promise<string[]> {
  const browser = page.context().browser();
  if (!browser) throw new Error("No browser to open a fresh session in");
  const context = await browser.newContext({
    storageState: await page.context().storageState(),
    ignoreHTTPSErrors: true,
    viewport: page.viewportSize() ?? undefined,
  });
  try {
    const fresh = await context.newPage();
    await fresh.goto(page.url(), { waitUntil: "domcontentloaded" });
    const editor = editorOf(fresh);
    await expect(editor.locator(":scope > *").first()).toBeAttached({ timeout: 90_000 });
    await fresh.waitForTimeout(8000);
    return await editor.evaluate((root) =>
      Array.from(root.children).map((child) => (child.textContent || "").replace(/\s+/g, " ").slice(0, 40)));
  } finally {
    await context.close();
  }
}

/**
 * Waits (call it off camera) until the collaborative editor has synced. Until
 * then the editor is empty; when the collaboration history arrives a new
 * unit's first paragraph is created and selected, which pulls focus into the
 * editor, so typing into the title or description before that loses keys.
 */
export async function waitForEditorSync(page: Page) {
  await expect(editorOf(page).locator(":scope > *").first()).toBeAttached({ timeout: 60_000 });
  // The history arrives over the collaboration socket a moment after it
  // connects (connect ack, subscriptions, then the sync reply). Without a
  // socket (collaboration off) this just times out and moves on.
  await page.waitForFunction(
    () => (((window as unknown as { __mqttFrames?: number }).__mqttFrames) || 0) >= 3,
    undefined,
    { timeout: 30_000 },
  ).catch(() => {});
  await page.waitForTimeout(3000);
}

/**
 * Clicks Create New on the units page and waits, off camera, for the new
 * unit's editor. Returns what is needed to recycle the unit afterwards.
 */
export async function createUnit(page: Page, demo: Demo): Promise<CreatedDemoUnit> {
  await expect(page.locator('[data-tour="units-page"]')).toBeVisible({ timeout: 30_000 });
  const creation = page.waitForResponse(
    (response) =>
      response.url().includes("appsync-api") &&
      /\bcreateUnit\s*\(/.test(response.request().postDataJSON()?.query || ""),
    { timeout: 60_000 },
  );
  await demo.click(page.locator('[data-tour="create-unit-button"]').first(), { label: "Create unit" });
  const response = await demo.offCamera(() => creation, { keepMs: 800 });
  const result = await response.json();
  expect(result.errors).toBeUndefined();
  const unit: CreatedDemoUnit = {
    id: result.data.createUnit.id,
    graphqlUrl: response.url(),
    authorization: response.request().headers().authorization,
  };
  await demo.offCamera(async () => {
    // Open the new unit if the app has not navigated there by itself.
    const opened = await page
      .waitForURL(/\/unit\/[a-f0-9-]+/, { timeout: 20_000, waitUntil: "commit" })
      .then(() => true, () => false);
    if (!opened) await page.goto(`/unit/${unit.id}`, { waitUntil: "domcontentloaded" });
    await expect(editorOf(page)).toBeVisible({ timeout: 90_000 });
    await waitForEditorSync(page);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  }, { keepMs: 0 });
  return unit;
}

/** Soft-deletes a throwaway demo unit (it stays restorable). */
export async function recycleUnit(request: APIRequestContext, unit: CreatedDemoUnit | undefined) {
  if (!unit) return;
  try {
    await recycleFailedDemoUnit(request, unit);
    console.log(`Recycled demo unit ${unit.id}`);
  } catch (error) {
    console.log(`Could not recycle demo unit ${unit.id}: ${error}`);
  }
}

/** Names the unit from its title field, typing at a natural pace. */
export async function nameUnit(page: Page, demo: Demo, name: string) {
  await demo.click(page.locator('[data-tour="unit-title"]'), { label: "Unit title" });
  const input = page.getByTestId("unit-name-input").locator("input");
  await expect(input).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await demo.typeHere(name);
  await expect(input).toHaveValue(name);
}

/**
 * Opens a unit for editing from the units page by clicking its Edit Unit
 * link. The page load is cut.
 */
export async function openUnitForEditing(page: Page, demo: Demo, name: RegExp) {
  await expect(page.locator('[data-tour="units-page"]')).toBeVisible({ timeout: 30_000 });
  const card = page.locator("a[href^='/unit/']").filter({ hasText: /Edit Unit/ })
    .locator("xpath=ancestor::*[contains(@class,'MuiCard-root') or contains(@class,'MuiPaper-root')][1]")
    .filter({ hasText: name })
    .first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await demo.hover(card, { dwellMs: 700 });
  await demo.click(card.getByRole("link", { name: "Edit Unit" }), { label: "Edit Unit", timeout: 90_000 });
  await demo.offCamera(async () => {
    await page.waitForURL(/\/unit\/[a-f0-9-]+/, { timeout: 60_000 });
    await expect(editorOf(page)).toBeVisible({ timeout: 90_000 });
    await waitForEditorSync(page);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  }, { keepMs: 0 });
}

/**
 * From the learner dashboard, opens an assignment by its card's Start (or
 * Review) link. The page load is cut.
 */
export async function openAssignment(page: Page, demo: Demo, name: RegExp) {
  const card = page.getByRole("article", { name }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await demo.reveal(card);
  const open = card.getByRole("link", { name: /^(Start|Review|Continue|Resume)$/ }).first();
  await demo.click(open, { label: "Open assignment", timeout: 90_000 });
  await demo.offCamera(async () => {
    await page.waitForURL(/\/workbook\//, { timeout: 60_000 });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  }, { keepMs: 0 });
}

/** Opens the AI assistant drawer (Kai for learners, Sage for instructors). */
export async function openAssistant(page: Page, demo: Demo): Promise<Locator> {
  // In the unit editor the assistant is a tab on the right-hand rail;
  // elsewhere it is the floating chat button.
  const tab = page.getByRole("tab", { name: "AI Assistant" });
  const button = (await tab.isVisible().catch(() => false))
    ? tab
    : page.locator('[data-tour="chat-button"]').or(page.getByRole("button", { name: "Open AI Assistant" })).first();
  await demo.click(button, { label: "Open AI assistant" });
  const input = page.getByTestId("chat-input").locator('[contenteditable="true"]').or(page.getByPlaceholder("Ask me anything...")).first();
  await expect(input).toBeVisible({ timeout: 30_000 });
  await demo.beat(800);
  return input;
}

/**
 * Sends a message to the assistant and waits for its reply to finish
 * streaming. The first `keepMs` of the reply stay on camera; a long tail is
 * cut so the video lands on the finished answer.
 */
export async function askAssistant(page: Page, demo: Demo, input: Locator, message: string, keepMs = 9000) {
  const messages = page.getByTestId("chat-messages");
  const replies = messages.locator('[data-tour="ai-message"]');
  const before = await replies.count();
  await demo.type(input, message);
  await demo.beat(500);
  await demo.click(page.getByTestId("chat-send"), { label: "Send" });
  await expect(messages.getByText(message.slice(0, 40), { exact: false }).last()).toBeVisible({ timeout: 15_000 });
  const reply = replies.nth(before);
  await demo.offCamera(async () => {
    await expect(reply).toBeVisible({ timeout: 90_000 });
    // Finished when the text stops changing for a couple of seconds.
    let last = "";
    let stableSince = Date.now();
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const text = (await reply.innerText().catch(() => "")) || "";
      if (text !== last) {
        last = text;
        stableSince = Date.now();
      } else if (text.length > 20 && Date.now() - stableSince > 2500) {
        break;
      }
      await page.waitForTimeout(300);
    }
  }, { keepMs });
  return reply;
}
