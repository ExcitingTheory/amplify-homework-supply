import { type Locator, type Page, expect } from "@playwright/test";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import { passwordForTestUser } from "../../devCredentials";

// ---------------------------------------------------------------------------
// Test Users
// ---------------------------------------------------------------------------

export const ADMIN = {
  username:
    process.env.ADMIN_USERNAME ||
    process.env.CRAWL_ADMIN_USERNAME ||
    "admin@example.com",
  password: passwordForTestUser(
    process.env.ADMIN_USERNAME ||
      process.env.CRAWL_ADMIN_USERNAME ||
      "admin@example.com",
    "ADMIN_PASSWORD",
  ),
};

export const INSTRUCTOR = {
  username:
    process.env.TEACHER_USERNAME ||
    process.env.CRAWL_INSTRUCTOR_USERNAME ||
    "instructor1@example.com",
  password: passwordForTestUser(
    process.env.TEACHER_USERNAME ||
      process.env.CRAWL_INSTRUCTOR_USERNAME ||
      "instructor1@example.com",
    "TEACHER_PASSWORD",
  ),
};

export const STUDENT_1 = {
  username:
    process.env.LEARNER_USERNAME ||
    process.env.CRAWL_LEARNER_USERNAME ||
    "student1@example.com",
  password: passwordForTestUser(
    process.env.LEARNER_USERNAME ||
      process.env.CRAWL_LEARNER_USERNAME ||
      "student1@example.com",
    "LEARNER_PASSWORD",
  ),
};

export const STUDENT_2 = {
  username: "student2@example.com",
  password: passwordForTestUser("student2@example.com", "LEARNER_PASSWORD"),
};

export type TestUser = { username: string; password: string };

// ---------------------------------------------------------------------------
// Seed Data Fixture
// ---------------------------------------------------------------------------

export interface SeedData {
  users: {
    admin: { username: string; sub: string };
    instructor1: { username: string; sub: string; identityId: string };
    student1: { username: string; sub: string; identityId: string };
    student2: { username: string };
  };
  units: Array<{ id: string; name: string; status: string }>;
  sections: Array<{ id: string; name: string; code: string }>;
  assignments: Array<{ id: string; sectionID: string; unitID: string }>;
  grades: Array<{
    id: string;
    unitID: string;
    sectionID: string;
    complete: boolean;
  }>;
  squads: Array<{ id: string; name: string }>;
  skills: Array<{ id: string; title: string }>;
  badges: Array<{ id: string; title: string; category: string }>;
  xpLogs: Array<{
    id: string;
    studentId: string;
    xpAmount: number;
    reason: string;
  }>;
  challenges: Array<{
    id: string;
    title: string;
    chapterOrder: number;
    active: boolean;
  }>;
  notifications: Array<{
    id: string;
    type: string;
    category: string;
    title: string;
  }>;
  easterEggs: Array<{ id: string; trigger: string; triggerValue: string }>;
  practiceSessions: Array<{
    id: string;
    unitID: string;
    drillType: string;
    complete: boolean;
  }>;
  homeworkRoom: { id: string; code: string } | null;
}

let _seedData: SeedData | null = null;

export function loadSeedData(): SeedData {
  if (_seedData) return _seedData;

  const fixturePath = resolve(__dirname, "../../integration/seed-data.json");
  if (!existsSync(fixturePath)) {
    throw new Error(
      `Seed data not found at ${fixturePath}. Run \`npx ampx sandbox seed\` first.`,
    );
  }
  _seedData = JSON.parse(readFileSync(fixturePath, "utf8"));
  return _seedData!;
}

// ---------------------------------------------------------------------------
// Authentication and navigation
// ---------------------------------------------------------------------------

/** Path without the optional locale prefix: "/en/units" and "/units" match. */
function plainPath(pathname: string): string {
  return pathname.replace(/^\/[a-z]{2}(?=\/|$)/, "").replace(/\/$/, "") || "/";
}

export async function expectPath(
  page: Page,
  path: string,
  timeout = 30_000,
): Promise<void> {
  await expect(page).toHaveURL((url) => plainPath(url.pathname) === path, {
    timeout,
  });
}

/** Log in through the sign-in form and end up on targetPath. */
export async function login(
  page: Page,
  user: TestUser,
  targetPath = "/",
): Promise<void> {
  await page.goto(
    targetPath === "/" ? "/" : `/?returnUrl=${encodeURIComponent(targetPath)}`,
    { waitUntil: "domcontentloaded" },
  );

  await page
    .locator('input[name="username"]')
    .fill(user.username, { timeout: 30_000 });
  await page.locator('input[name="password"]').fill(user.password);
  await page.locator('button[type="submit"]').first().click();

  await expect(page.locator("#user-button")).toBeVisible({ timeout: 30_000 });
  await expectPath(page, targetPath);
}

/** Open a page by address, as a signed-in user, and wait for the app shell. */
export async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#user-button")).toBeVisible({ timeout: 30_000 });
}

// ---------------------------------------------------------------------------
// Saves
// ---------------------------------------------------------------------------

/**
 * Run an action and wait until the GraphQL mutation it triggers has succeeded.
 *
 * AppSync answers 200 even when it refuses a write, so the response body is
 * checked too. `containing` picks one save out of several of the same kind.
 */
export async function expectMutation(
  page: Page,
  mutation: string,
  action: () => Promise<unknown>,
  { containing, timeout = 30_000 }: { containing?: string; timeout?: number } = {},
): Promise<void> {
  const pattern = new RegExp(`\\bmutation\\b[\\s\\S]*\\b(?:${mutation})\\s*\\(`);
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) => {
        const sent = candidate.request().postData() ?? "";
        return (
          pattern.test(sent) && (containing === undefined || sent.includes(containing))
        );
      },
      { timeout },
    ),
    action(),
  ]);
  const { errors } = await response.json();
  expect(errors ?? [], `${mutation} was refused`).toEqual([]);
}

// ---------------------------------------------------------------------------
// Instructor: units
// ---------------------------------------------------------------------------

export function lessonEditor(page: Page): Locator {
  return page.locator('.editor-container [data-lexical-editor="true"]').first();
}

export async function waitForEditor(page: Page): Promise<void> {
  await expect(page.locator('[data-tour="editor"]')).toBeVisible({
    timeout: 30_000,
  });
  await expect(lessonEditor(page)).toHaveAttribute("contenteditable", "true", {
    timeout: 30_000,
  });
}

/** From /units: create a unit, open its editor and return the unit id. */
export async function createUnit(page: Page): Promise<string> {
  await expect(page.locator('[data-tour="units-page"]')).toBeVisible();
  // An empty library shows a second "create" button in its empty state.
  await page.locator('[data-tour="create-unit-button"]').first().click();
  await page.waitForURL(/\/unit\/[a-f0-9-]{36}/);
  await waitForEditor(page);
  return page.url().match(/\/unit\/([a-f0-9-]{36})/)![1];
}

/** Set the unit's own name and description; publishing requires both. */
export async function nameUnit(
  page: Page,
  name: string,
  description = "Created by the journey tests",
): Promise<void> {
  const title = page.locator('[data-tour="unit-title"]');
  await title.click();
  const nameInput = page.getByTestId("unit-name-input").locator("input");
  await nameInput.fill(name);
  await expectMutation(page, "updateUnit", () => nameInput.blur(), {
    containing: name,
  });
  await expect(title).toHaveText(name);

  await page.getByText("Add Description", { exact: true }).click();
  const descriptionInput = page
    .getByTestId("unit-description-input")
    .locator('textarea:not([aria-hidden="true"])');
  await descriptionInput.fill(description);
  await expectMutation(page, "updateUnit", () => descriptionInput.blur(), {
    containing: description,
  });
}

export async function typeInLesson(page: Page, text: string): Promise<void> {
  await lessonEditor(page).click();
  await page.keyboard.type(text);
  await expect(lessonEditor(page)).toContainText(text);
}

export const CORRECT_ANSWER = "Correct answer";
export const WRONG_ANSWER = "Wrong answer";

/** Insert a multiple choice quiz with one correct and one wrong answer. */
export async function insertQuiz(page: Page): Promise<Locator> {
  await lessonEditor(page).click();
  await page.locator('button[aria-controls="insert-node-menu"]').click();
  await page.getByRole("menuitem", { name: "Multiple Choice Quiz" }).click();

  const quiz = page.locator('[data-tour="quiz-block"]').first();
  await expect(quiz).toBeVisible();
  await quiz.getByTestId("quiz-edit-toggle").click();

  // Each click on "Add Answer" appends a blank row; the answer goes in the row.
  for (const [index, answer] of [CORRECT_ANSWER, WRONG_ANSWER].entries()) {
    await quiz.getByTestId("quiz-add-answer").click();
    const field = quiz
      .getByLabel(`Answer ${index + 1}`, { exact: true })
      .locator('input, textarea:not([aria-hidden="true"])')
      .first();
    await field.fill(answer);
    await expect(field).toHaveValue(answer);
  }

  const isCorrect = quiz.locator('[data-tour="correct-checkbox"] input');
  await expect(isCorrect).toHaveCount(2);
  await isCorrect.first().check();
  await expect(quiz.getByText(/No answer is marked correct/)).toHaveCount(0);

  await quiz.getByTestId("quiz-edit-toggle").click();
  await expect(quiz.getByTestId("quiz-answer-option")).toHaveText([
    CORRECT_ANSWER,
    WRONG_ANSWER,
  ]);
  return quiz;
}

/** Students only ever see the published copy of a lesson. */
export async function publishUnit(page: Page): Promise<void> {
  const status = page.locator("#status-select");
  await status.click();
  await expectMutation(
    page,
    "publishUnit",
    () => page.getByRole("option", { name: "Published" }).click(),
    { timeout: 60_000 },
  );
  // The select is disabled until the new status is saved, and goes back to
  // Draft if that fails.
  await expect(status).not.toHaveAttribute("aria-disabled", "true", {
    timeout: 30_000,
  });
  await expect(status).toContainText("Published");
}

/** Log in as an instructor and publish a named unit holding one quiz. */
export async function createPublishedQuizUnit(
  page: Page,
  user: TestUser,
  name: string,
): Promise<string> {
  await login(page, user, "/units");
  const unitId = await createUnit(page);
  await nameUnit(page, name);
  await insertQuiz(page);
  await publishUnit(page);
  return unitId;
}

/** Open one of the tabs on the left of the unit editor. */
export async function openEditorTab(
  page: Page,
  tab: "assignments" | "dictionary" | "questions" | "files",
): Promise<void> {
  await page.locator(`[data-tour="${tab}-tab"]`).click();
}

/** Add a word in the editor's dictionary tab. All three fields are required. */
export async function addWord(page: Page, phrase: string): Promise<void> {
  await openEditorTab(page, "dictionary");
  await page.locator('[data-tour="add-word-button"]').click();
  const form = page.locator('[data-tour="word-form"]');
  await form.locator('input[name="phrase"]').fill(phrase);
  await form.locator('input[name="pronunciation"]').fill(`say ${phrase}`);
  await form
    .locator('textarea[name="definition"]')
    .fill("A word added by the journey tests");
  await form.getByTestId("word-save-button").click();
  await expect(form).toBeHidden();
  await expect(wordCard(page, phrase)).toBeVisible({ timeout: 30_000 });
}

export function wordCard(page: Page, phrase: string): Locator {
  return page
    .locator('[data-tour="word-card"]')
    .filter({ hasText: phrase })
    .first();
}

// ---------------------------------------------------------------------------
// Instructor: sections and assignments
// ---------------------------------------------------------------------------

export interface TestSection {
  id: string;
  name: string;
  code: string;
  path: string;
}

/** From /sections: create a section and read its join code off the card. */
export async function createSection(
  page: Page,
  name: string,
): Promise<TestSection> {
  await expect(page.locator('[data-tour="sections-page"]')).toBeVisible();
  await page.locator('[data-tour="create-section-button"]').click();

  const form = page.locator('[data-tour="section-form"]');
  await form.locator('input[name="name"]').fill(name);
  await form
    .locator('textarea[name="description"]')
    .fill("Created by the journey tests");
  await expectMutation(page, "createSectionGroup", () =>
    form.getByRole("button", { name: "Create" }).click(),
  );

  // Instructors are then offered a campaign story, in a dialog that covers
  // the page.
  const campaign = page.getByRole("dialog", { name: /Campaign Narrative Setup/ });
  await campaign.getByRole("button", { name: "Skip for now" }).click();
  await expect(campaign).toBeHidden();

  const card = page
    .locator('[data-tour="section-card"]')
    .filter({ hasText: name });
  await expect(card).toBeVisible({ timeout: 30_000 });
  const code = (await card.locator('[data-tour="join-code"]').innerText()).trim();
  expect(code).toMatch(/^\S{4,}$/);

  const href = await card
    .locator('a[href*="/section/"]')
    .first()
    .getAttribute("href");
  const id = href!.match(/\/section\/([^/?#]+)/)![1];
  return { id, name, code, path: `/section/${id}` };
}

/** "2026-01-31T09:05", the local time a datetime-local input takes. */
function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-") +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/**
 * From the unit editor: assign the open unit to a section, due tomorrow (the
 * form's default). It opens for students straight away unless `opensAt` is set.
 */
export async function assignUnit(
  page: Page,
  section: TestSection,
  { opensAt }: { opensAt?: Date } = {},
): Promise<void> {
  await openEditorTab(page, "assignments");
  const panel = page.locator('[data-tour="assignment-settings"]');
  await expect(panel).toBeVisible();
  if (opensAt) {
    await panel.locator("#opens-at").fill(localDateTime(opensAt));
  }

  await panel.locator("#section-select-helper").fill(section.name);
  await page.getByRole("option").filter({ hasText: section.name }).click();
  await expectMutation(page, "createAssignment", () =>
    panel.getByRole("button", { name: /^assign/i }).click(),
  );
  await expect(
    panel.getByRole("button", {
      name: `Remove the assignment for ${section.name}`,
    }),
  ).toBeVisible();
}

// ---------------------------------------------------------------------------
// Student
// ---------------------------------------------------------------------------

/** Join a section from the user menu; joining opens the section's page. */
export async function joinSection(
  page: Page,
  section: TestSection,
): Promise<void> {
  await page.locator("#user-button").click();
  await page.locator('[data-tour="join-section-button"]').click();

  const dialog = page.locator('[data-tour="join-section-dialog"]');
  await dialog.locator("#code").fill(section.code);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expectPath(page, section.path);
}

/** On the student dashboard: the panel for one section, opened. */
export async function openSectionPanel(
  page: Page,
  section: TestSection,
): Promise<Locator> {
  const panel = page
    .locator('[data-tour="dashboard-sections"] > section')
    .filter({ hasText: section.name });
  const toggle = panel.locator('button[aria-controls^="section-content-"]');
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  return panel;
}

/** On the student dashboard: the card of a unit this student has finished. */
export async function openCompletedCard(
  page: Page,
  section: TestSection,
  unitName: string,
): Promise<Locator> {
  const panel = await openSectionPanel(page, section);
  await panel.getByRole("button", { name: /^Completed \(\d+\)$/ }).click();
  const card = panel
    .locator('[data-tour="assignment-card-completed"]')
    .filter({ hasText: unitName });
  await expect(card).toBeVisible();
  return card;
}

/**
 * On a workbook page: pick the right answer, which finishes the unit. The quiz
 * locks after as many picks as it has correct answers, so only one is made.
 */
export async function completeQuiz(page: Page): Promise<void> {
  await expect(page.locator('[data-tour="workbook"]')).toBeVisible({
    timeout: 30_000,
  });
  const quiz = page.locator('[data-tour="quiz-block"]').first();
  await quiz
    .getByRole("checkbox", { name: CORRECT_ANSWER, exact: true })
    .check({ timeout: 30_000 });

  const results = page.locator('[data-tour="results"]');
  await expect(results).toBeVisible({ timeout: 30_000 });
  await expect(results).toContainText("100%");
}

/** The signed-in student's XP total, from the XP history page. */
export async function readTotalXP(page: Page): Promise<number> {
  await openPage(page, "/xp-history");
  const total = await page
    .locator('[data-tour="xp-history-page"]')
    .getByText(/^[\d,]+ XP$/)
    .innerText();
  return Number(total.replace(/\D/g, ""));
}
