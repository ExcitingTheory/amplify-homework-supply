import { test, expect, type Page } from "@playwright/test";
import { INSTRUCTOR, STUDENT, login, type TestUser } from "./helpers";
import { ADMIN, loadSeedData } from "./journeys/helpers";
import { passwordForTestUser } from "../devCredentials";

async function loginMobile(page: Page, user: TestUser, targetPath = "/") {
  await login(page, user, targetPath, { requireFreshLogin: true });
}

async function expectNoDocumentOverflow(page: Page) {
  const dimensions = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    return {
      viewportWidth,
      documentWidth: document.documentElement.scrollWidth,
      overflowingElements: Array.from(document.querySelectorAll("body *"))
        .filter(
          (element) =>
            !element.closest(".MuiModal-root") &&
            !element.closest("header") &&
            element.getBoundingClientRect().right > viewportWidth + 1,
        )
        .slice(0, 20)
        .map((element) => ({
          tag: element.tagName,
          className: element.getAttribute("class"),
          text: element.textContent?.trim().slice(0, 60),
          left: element.getBoundingClientRect().left,
          right: element.getBoundingClientRect().right,
        })),
    };
  });
  expect(
    dimensions.documentWidth,
    JSON.stringify(dimensions),
  ).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
}

async function checkPopulatedSections(page: Page) {
  await page.goto("/sections");
  const links = page.locator('a[href^="/section/"]');
  await expect(links.first()).toBeVisible();
  const sections = await links.evaluateAll((elements) =>
    elements.map((element) => ({
      path: element.getAttribute("href"),
      name: element
        .closest('[data-tour="section-card"]')
        ?.querySelector(".MuiTypography-h5")
        ?.textContent?.trim(),
    })),
  );
  expect(sections.length).toBeGreaterThan(0);
  for (const section of sections) {
    expect(section.path).toBeTruthy();
    expect(section.name).toBeTruthy();
    await page.goto(section.path!);
    await expect(page.locator('[data-tour="section-summary"]')).toBeVisible();
    await expect(page.locator('[data-tour="section-summary"] h2')).toHaveText(
      section.name!,
    );
    await expectNoDocumentOverflow(page);
  }
}

async function checkPopulatedSquads(page: Page) {
  const lexicalErrors: string[] = [];
  page.on("pageerror", (error) => {
    if (/Lexical.*#38/i.test(error.message)) lexicalErrors.push(error.message);
  });
  await page.goto("/squads");
  const links = page.locator('a[href^="/squad/"]');
  await expect(links.first()).toBeVisible();
  const paths = await links.evaluateAll((elements) =>
    elements
      .map((element) => element.getAttribute("href"))
      .filter((href): href is string => Boolean(href)),
  );
  expect(paths.length).toBeGreaterThan(0);
  for (const path of new Set(paths)) {
    await page.goto(path);
    await expect(page.getByText("Members", { exact: true })).toBeVisible();
    await expectNoDocumentOverflow(page);
    expect(lexicalErrors).toEqual([]);
  }
}

async function openGradebookWithBlockedUpdates(page: Page) {
  await page.clock.install();
  const grade = loadSeedData().grades.find((item) => item.complete);
  expect(grade).toBeDefined();
  await loginMobile(page, INSTRUCTOR);
  await page.getByRole("alert").filter({ hasText: "Welcome to Homework Supply" })
    .getByRole("button", { name: "Close" }).click();
  const updates: Array<Record<string, unknown>> = [];
  await page.route("**/graphql", async (route) => {
    const body = route.request().postDataJSON();
    if (typeof body?.query === "string" && /\{\s*updateSection\s*\(/.test(body.query)) {
      updates.push(body.variables.input);
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await page.goto(`/section/${grade!.sectionID}`);
  await page.getByRole("tab", { name: "Gradebook" }).click();
  return { sectionId: grade!.sectionID, updates };
}

test.describe("Mobile readiness", () => {
  test.describe("initial canvas before scripts", () => {
    test.use({ javaScriptEnabled: false });

    for (const { cookie, system, expected } of [
      { cookie: "dark", system: "light", expected: "rgb(18, 18, 18)" },
      { cookie: "light", system: "dark", expected: "rgb(255, 255, 255)" },
      { cookie: undefined, system: "dark", expected: "rgb(18, 18, 18)" },
      { cookie: undefined, system: "light", expected: "rgb(255, 255, 255)" },
      { cookie: "system", system: "dark", expected: "rgb(18, 18, 18)" },
      { cookie: "system", system: "light", expected: "rgb(255, 255, 255)" },
      { cookie: "invalid", system: "dark", expected: "rgb(18, 18, 18)" },
    ] as const) {
      test(`cookie ${cookie ?? "none"}, system ${system}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: system });
        if (cookie) {
          await page.context().addCookies([{
            name: "mui-color-scheme",
            value: cookie,
            url: process.env.BASE_URL || "https://localhost:3000",
          }]);
        }
        const response = await page.request.get("/offline");
        expect(response.ok()).toBe(true);
        const html = await response.text();
        const endOfHead = html.indexOf("</head>");
        expect(endOfHead).toBeGreaterThan(0);

        await page.setContent(`${html.slice(0, endOfHead + 7)}<body></body></html>`);
        const backgrounds = await page.evaluate(() => ({
          html: getComputedStyle(document.documentElement).backgroundColor,
          body: getComputedStyle(document.body).backgroundColor,
        }));
        expect(backgrounds).toEqual({ html: expected, body: expected });
      });
    }
  });

  test("dark canvas is initialized before hydration", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("mui-mode", "dark"));
    await page.route("**/_next/static/**/*.js", (route) => route.abort());
    await page.goto("/offline", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute(
      "data-mui-color-scheme",
      "dark",
    );
    const backgrounds = await page.evaluate(() => ({
      html: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
    }));
    expect(backgrounds).toEqual({
      html: "rgb(18, 18, 18)",
      body: "rgb(18, 18, 18)",
    });
  });

  test("dark canvas persists through hydration", async ({ page }) => {
    const hydrationErrors: string[] = [];
    page.on("pageerror", (error) => {
      if (/hydrat/i.test(error.message)) hydrationErrors.push(error.message);
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.context().addCookies([{
      name: "mui-color-scheme",
      value: "dark",
      url: process.env.BASE_URL || "https://localhost:3000",
    }]);
    await page.addInitScript(() => localStorage.setItem("mui-mode", "dark"));
    await page.goto("/offline");
    await expect(page.getByRole("tab", { name: "Sign In" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-mui-color-scheme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(18, 18, 18)");
    expect(hydrationErrors).toEqual([]);
  });

  test("system mode follows the current device preference", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => localStorage.setItem("mui-mode", "system"));
    await page.goto("/offline");
    await expect(page.getByRole("tab", { name: "Sign In" })).toBeVisible();
    await expect.poll(async () =>
      (await page.context().cookies()).find((cookie) => cookie.name === "mui-color-scheme")?.value,
    ).toBe("system");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-mui-color-scheme", "dark");
    await page.reload();
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(18, 18, 18)");
  });

  test("fresh role login rejects an existing session", async ({ page }) => {
    await loginMobile(page, STUDENT);
    await expect(loginMobile(page, INSTRUCTOR)).rejects.toThrow(
      "Expected a fresh sign-in form",
    );
  });

  test("peer review rejects a partially unauthorized room", async ({ page }, testInfo) => {
    const roomId = process.env.MOBILE_REVIEW_ROOM_ID;
    test.skip(!roomId || testInfo.project.name !== "chromium", "Requires the disposable room and invited test learner");
    const username = "student2@example.com";
    await loginMobile(page, { username, password: passwordForTestUser(username) });
    const roomResponse = page.waitForResponse((response) =>
      response.url().includes("/graphql") &&
      response.request().postData()?.includes("getHomeworkRoom") === true,
    );
    await page.goto(`/review/${roomId}`);
    const result = await (await roomResponse).json();
    expect(result.errors?.length).toBeGreaterThan(0);
    await expect(page.getByText("Failed to load review room", { exact: true })).toBeVisible();
    await expect(page.getByText("In Progress", { exact: true })).not.toBeVisible();
    await expect(page.getByPlaceholder(/type a message/i)).not.toBeVisible();
  });

  test("squad leader editor loads without saving on mount", async ({ page }) => {
    await page.clock.install();
    await loginMobile(page, STUDENT);
    const squad = loadSeedData().squads.find((item) => item.name === "Dragon Scholars");
    expect(squad).toBeDefined();
    let updates = 0;
    await page.route("**/graphql", async (route) => {
      const body = route.request().postDataJSON();
      if (body?.variables?.action === "updateSquadProfile") {
        updates += 1;
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await page.goto(`/squad/${squad!.id}`);
    await expect(page.getByRole("textbox", { name: /squad description/i })).toBeVisible();
    await page.clock.runFor(2000);
    expect(updates).toBe(0);
    await expectNoDocumentOverflow(page);
  });

  test.describe("Instructor mobile readiness", () => {
    test("populated section details contain overflow", async ({ page }) => {
      await loginMobile(page, INSTRUCTOR);
      await checkPopulatedSections(page);
    });

    test("populated squad details contain overflow", async ({ page }) => {
      await loginMobile(page, INSTRUCTOR);
      await checkPopulatedSquads(page);
    });

    test("section settings fit on mobile", async ({ page }) => {
      await loginMobile(page, INSTRUCTOR, "/sections");
      const sectionLink = page.locator('a[href^="/section/"]').first();
      await expect(sectionLink).toBeVisible();
      const sectionPath = await sectionLink.getAttribute("href");
      expect(sectionPath).toBeTruthy();

      await page.goto(`${sectionPath}/settings/ai`);
      await expect(
        page.getByText("Section AI Settings", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("Loading section...", { exact: true }),
      ).not.toBeVisible();
      await expectNoDocumentOverflow(page);

      await page.goto(`${sectionPath}/settings/gamification`);
      await expect(
        page.getByText("Gamification Settings", { exact: true }),
      ).toBeVisible();
      await expectNoDocumentOverflow(page);
    });

    test("section student profiles fit on mobile", async ({ page }) => {
      await loginMobile(page, INSTRUCTOR, "/sections");
      const sectionLink = page.locator('a[href^="/section/"]').first();
      await expect(sectionLink).toBeVisible();
      const sectionPath = await sectionLink.getAttribute("href");
      expect(sectionPath).toBeTruthy();
      await page.goto(`${sectionPath}/students`);
      await expect(
        page.getByText("Section profiles", { exact: true }),
      ).toBeVisible();
      await expectNoDocumentOverflow(page);
      const profile = page.getByRole("link", { name: "Open profile" }).first();
      await expect(profile).toBeVisible();
      await profile.click();
      await expect(page).toHaveURL(/\/section\/[^/]+\/student\/[^/?]+/);
      await expect(
        page.getByRole("link", { name: "Back to section roster" }),
      ).toBeVisible();
      await expectNoDocumentOverflow(page);
    });

    test("instructor grade detail fits on mobile", async ({ page }) => {
      const grade = loadSeedData().grades.find((item) => item.complete);
      expect(grade).toBeDefined();
      await loginMobile(page, INSTRUCTOR);
      await page.goto(`/instructor/grade/${grade!.id}`);
      await expect(
        page.getByRole("textbox", { name: /graded workbook/i }),
      ).toBeVisible();
      await expectNoDocumentOverflow(page);
      if (page.viewportSize()!.width < 600) {
        await page
          .getByRole("button", { name: "History", exact: true })
          .click();
        await expect(
          page.getByRole("tab", { name: "History" }),
        ).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Escape");
      } else {
        await page.getByRole("tab", { name: "History" }).click();
        await expect(
          page.getByRole("tab", { name: "History" }),
        ).toHaveAttribute("aria-selected", "true");
      }
      await expectNoDocumentOverflow(page);
    });

    test("AI grade review displays saved work without answer controls", async ({ page }) => {
      const gradeId = process.env.MOBILE_AI_GRADE_ID;
      test.skip(!gradeId, "Requires a seeded AI grade");
      await loginMobile(page, INSTRUCTOR);
      const mutations: string[] = [];
      await page.route("**/graphql", async (route) => {
        const body = route.request().postDataJSON();
        if (typeof body?.query === "string" && /mutation\s/.test(body.query)) {
          mutations.push(body.query.match(/mutation[\s\S]*?\{\s*(\w+)/)?.[1] ?? "unknown");
          await route.abort();
        } else {
          await route.continue();
        }
      });
      await page.goto(`/instructor/grade/${gradeId}`);
      const block = page.locator('[data-block-type="custom-ai"]');
      await expect(block).toBeVisible();
      await expect(block).toContainText("What is the main product of photosynthesis?");
      await expect(block).toContainText("Glucose and oxygen");
      await expect(block.locator("input, textarea, button, [contenteditable=true]")).toHaveCount(0);
      await expectNoDocumentOverflow(page);
      expect(mutations).toEqual([]);
    });

    test("localized AI grade review fits with enlarged text", async ({ page }, testInfo) => {
      const gradeId = process.env.MOBILE_AI_GRADE_ID;
      test.skip(
        !gradeId || !testInfo.project.name.startsWith("mobile-"),
        "Requires a seeded AI grade and a mobile viewport",
      );
      await loginMobile(page, INSTRUCTOR);
      const mutations: string[] = [];
      await page.route("**/graphql", async (route) => {
        const body = route.request().postDataJSON();
        if (typeof body?.query === "string" && /mutation\s/.test(body.query)) {
          mutations.push(body.query.match(/mutation[\s\S]*?\{\s*(\w+)/)?.[1] ?? "unknown");
          await route.abort();
        } else {
          await route.continue();
        }
      });
      for (const locale of ["de", "es", "fr", "ja", "zh"]) {
        await page.goto(`/${locale}/instructor/grade/${gradeId}`);
        const block = page.locator('[data-block-type="custom-ai"]');
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(block).toContainText("Glucose and oxygen");
        const fontSize = await page.evaluate(() => {
          const root = document.documentElement;
          const original = parseFloat(getComputedStyle(root).fontSize);
          root.style.fontSize = "200%";
          return { original, enlarged: parseFloat(getComputedStyle(root).fontSize) };
        });
        expect(fontSize.enlarged).toBe(fontSize.original * 2);
        await expect(block).toBeVisible();
        await expectNoDocumentOverflow(page);
      }
      expect(mutations).toEqual([]);
    });

    test("section grade review loads without unsolicited updates", async ({ page }) => {
      await page.clock.install();
      const grade = loadSeedData().grades.find((item) => item.complete);
      expect(grade).toBeDefined();
      await loginMobile(page, INSTRUCTOR);
      await page.getByRole("alert").filter({ hasText: "Welcome to Homework Supply" })
        .getByRole("button", { name: "Close" }).click();
      const mutations: string[] = [];
      let loadedGrade = false;
      await page.route("**/graphql", async (route) => {
        const body = route.request().postDataJSON();
        if (typeof body?.query === "string" && body.query.includes("getGrade")) {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          const result = await response.json();
          expect(result.errors).toBeUndefined();
          if (result.data?.getGrade) {
            result.data.getGrade.reviewedAt = "2026-01-01T00:00:00.000Z";
            loadedGrade = true;
          }
          await route.fulfill({ response, json: result });
        } else if (
          typeof body?.query === "string" &&
          /mutation\s/.test(body.query) &&
          !/\{\s*openCollabSession\s*\(/.test(body.query)
        ) {
          mutations.push(body.query.match(/mutation[\s\S]*?\{\s*(\w+)/)?.[1] ?? "unknown");
          await route.abort();
        } else {
          await route.continue();
        }
      });
      await page.goto(`/section/${grade!.sectionID}`);
      await page.getByRole("tab", { name: "Gradebook" }).click();
      const cell = page.getByRole("cell").filter({
        has: page.getByRole("button", { name: "Open grade review" }),
      }).first();
      await cell.getByRole("button", { name: "View student work" }).click();
      await expect(page.getByRole("button", { name: "Override", exact: true })).toBeEnabled();
      await expect(page.getByRole("textbox", { name: /graded workbook/i })).toBeVisible();
      await page.clock.runFor(1000);
      expect(loadedGrade).toBe(true);
      expect(mutations).toEqual([]);
      await expectNoDocumentOverflow(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Override", exact: true })).not.toBeVisible();
    });

    test("a grade aggregation edit schedules a section update", async ({ page }) => {
      const { sectionId, updates } = await openGradebookWithBlockedUpdates(page);
      const select = page.getByRole("combobox", { name: "Default grade" });
      await expect(select).toBeVisible();
      await page.clock.runFor(1000);
      expect(updates).toEqual([]);
      const target = (await select.textContent())?.trim() === "Highest" ? "Lowest" : "Highest";
      await select.click();
      await page.getByRole("option", { name: target, exact: true }).click();
      await page.clock.runFor(600);
      await expect.poll(() => updates.length).toBeGreaterThan(0);
      for (const update of updates) {
        expect(Object.keys(update).sort()).toEqual(
          ["_version", "gradeAggregationMethod", "gradeAggregationOverrides", "id"].sort(),
        );
        expect(update).toMatchObject({
          id: sectionId,
          gradeAggregationMethod: target === "Highest" ? "MAX" : "MIN",
        });
      }
    });

    test("a curve edit schedules a section update", async ({ page }) => {
      const { sectionId, updates } = await openGradebookWithBlockedUpdates(page);
      const curve = page.getByRole("button", { name: /^Curve:/ });
      await expect(curve).toBeVisible();
      await page.clock.runFor(1000);
      expect(updates).toEqual([]);
      const linear = !(await curve.textContent())?.includes("Linear Adjustment");
      await curve.click();
      await page.getByRole("radio", {
        name: linear ? "Linear Adjustment (75% avg)" : "Scale to Top Score (100%)",
      }).check();
      await page.getByRole("checkbox", { name: "All Assignments" }).check();
      await page.getByRole("button", { name: "Apply Curve" }).click();
      await page.clock.runFor(600);
      await expect.poll(() => updates.length).toBeGreaterThan(0);
      for (const update of updates) {
        expect(Object.keys(update).sort()).toEqual(["_version", "curveSettings", "id"].sort());
        expect(update).toMatchObject({
          id: sectionId,
          curveSettings: expect.arrayContaining([
            expect.objectContaining({ method: linear ? "linear-adjustment" : "scale-to-top" }),
          ]),
        });
      }
    });

    test("a grade override edit schedules a section update", async ({ page }) => {
      const { sectionId, updates } = await openGradebookWithBlockedUpdates(page);
      const cell = page.getByRole("cell").filter({
        has: page.getByRole("button", { name: "Open grade review" }),
      }).first();
      await expect(cell).toBeVisible();
      await page.clock.runFor(1000);
      expect(updates).toEqual([]);
      await cell.getByLabel("Click to override grade").click();
      await cell.getByRole("textbox", { name: "Grade override" }).fill("67");
      await page.clock.runFor(2000);
      await expect.poll(() => updates.length).toBeGreaterThan(0);
      for (const update of updates) {
        expect(Object.keys(update).sort()).toEqual(["_version", "gradeOverrides", "id"].sort());
        expect(update).toMatchObject({ id: sectionId });
        expect(update.gradeOverrides).toEqual(expect.stringContaining('"score":67'));
      }
    });

    test("font size controls have mobile touch targets", async ({ page }) => {
      await loginMobile(page, INSTRUCTOR, "/units");
      const unit = page.locator('a[href^="/unit/"]').first();
      await expect(unit).toBeVisible();
      await unit.click();
      await expect(page).toHaveURL(/\/unit\/[^/?]+/);

      const mobile = page.viewportSize()!.width < 600;
      const titleAndDescription = await page
        .locator('[data-tour="unit-title"]')
        .evaluate((title) => {
          const titleBox = title.parentElement?.getBoundingClientRect();
          const descriptionBox =
            title.parentElement?.nextElementSibling?.getBoundingClientRect();
          return {
            titleCenter: titleBox && titleBox.top + titleBox.height / 2,
            titleBottom: titleBox?.bottom,
            descriptionTop: descriptionBox?.top,
            descriptionCenter:
              descriptionBox && descriptionBox.top + descriptionBox.height / 2,
            descriptionWidth: descriptionBox?.width,
          };
        });
      if (mobile) {
        const height = await page
          .locator('[data-tour="editor-toolbar"]')
          .evaluate(
            (toolbar) =>
              toolbar
                .closest("header")
                ?.parentElement?.closest("header")
                ?.getBoundingClientRect().height,
          );
        expect(height).toBeDefined();
        expect(height!).toBeLessThanOrEqual(160);
        expect(titleAndDescription.descriptionWidth).toBeGreaterThan(0);
        expect(
          Math.abs(
            titleAndDescription.titleCenter! -
              titleAndDescription.descriptionCenter!,
          ),
        ).toBeLessThanOrEqual(1);
      } else {
        expect(titleAndDescription.descriptionTop!).toBeGreaterThanOrEqual(
          titleAndDescription.titleBottom!,
        );
      }
      for (const name of ["Increase font size", "Decrease font size"]) {
        const button = page.getByRole("button", { name, exact: true });
        await expect(button).toBeVisible();
        if (mobile) {
          const bounds = await button.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.width).toBeGreaterThanOrEqual(44);
          expect(bounds!.height).toBeGreaterThanOrEqual(44);
        }
      }
      const input = page.getByLabel("Formatting options for font size");
      const initialSize = Number(await input.inputValue());
      const increase = page.getByRole("button", {
        name: "Increase font size",
        exact: true,
      });
      const decrease = page.getByRole("button", {
        name: "Decrease font size",
        exact: true,
      });
      if (mobile) await increase.tap();
      else await increase.click();
      await expect(input).toHaveValue(String(initialSize + 1));
      if (mobile) await decrease.tap();
      else await decrease.click();
      await expect(input).toHaveValue(String(initialSize));
    });

    test("instructor routes contain overflow", async ({ page }) => {
      await loginMobile(page, INSTRUCTOR);

      for (const [route, selector] of [
        ["/sections", '[data-tour="sections-page"]'],
        ["/squads", '[data-tour="squads-page"]'],
        ["/recycle-bin", "text=Recycle Bin"],
      ]) {
        await page.goto(route);
        await expect(page).toHaveURL(new RegExp(`${route}$`));
        await expect(page.locator(selector).first()).toBeVisible();
        await expectNoDocumentOverflow(page);
      }
    });
  });

  test("admin routes contain overflow", async ({ page }) => {
    await loginMobile(page, ADMIN);

    for (const [route, label] of [
      ["/admin", "Admin"],
      ["/admin/assignments", "Assignments"],
      ["/admin/files", "File List Maintenance"],
      ["/admin/questions", "Question Bank Maintenance"],
      ["/admin/words", "Word List Maintenance"],
      ["/admin/moderation", "Content Moderation"],
      ["/admin/analytics", "Platform Analytics"],
      ["/admin/drills", "Practice Drills"],
      ["/admin/review-rooms", "Review Rooms"],
      ["/admin/archives", "Archives (Admin)"],
    ]) {
      await page.goto(route);
      await expect(page).toHaveURL(new RegExp(`${route}$`));
      await expect(
        page.getByText(label, { exact: true }).first(),
      ).toBeVisible();
      if (
        [
          "/admin/assignments",
          "/admin/files",
          "/admin/questions",
          "/admin/words",
        ].includes(route)
      ) {
        await expect(page.locator("tbody tr").first()).toBeVisible({
          timeout: 30_000,
        });
      }
      await expectNoDocumentOverflow(page);
    }
  });

  test("admin drill filters work with keyboard on mobile", async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.startsWith("mobile-"), "Checks mobile viewport widths");
    await loginMobile(page, ADMIN);
    const mutations: string[] = [];
    await page.route("**/graphql", async (route) => {
      const body = route.request().postDataJSON();
      if (typeof body?.query === "string" && /mutation\s/.test(body.query)) {
        mutations.push(body.query.match(/mutation[\s\S]*?\{\s*(\w+)/)?.[1] ?? "unknown");
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await page.goto("/admin/drills");
    const rows = page.locator("tbody tr");
    await expect(rows.first()).toBeVisible();
    const search = page.getByPlaceholder("Search student, unit, section, room code…");
    await search.fill("mobile-readiness-no-matching-drill");
    await expect(page.getByText("No drills match these filters.")).toBeVisible();
    await search.fill("");
    await expect(rows.first()).toBeVisible();

    const status = page.getByRole("combobox", { name: "Status" });
    await status.focus();
    await status.fill("In progress");
    const options = page.getByRole("listbox");
    await expect(options).toBeVisible();
    const bounds = await options.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    await status.press("Enter");
    await expect(status).toHaveValue("In progress");
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) {
      await expect(row).toContainText("In progress");
    }
    await expectNoDocumentOverflow(page);
    const fontSize = await page.evaluate(() => {
      const root = document.documentElement;
      const original = parseFloat(getComputedStyle(root).fontSize);
      root.style.fontSize = "200%";
      return { original, enlarged: parseFloat(getComputedStyle(root).fontSize) };
    });
    expect(fontSize.enlarged).toBe(fontSize.original * 2);
    await expect(status).toHaveValue("In progress");
    await expectNoDocumentOverflow(page);
    expect(mutations).toEqual([]);
  });

  test("admin can view a seeded learner profile on mobile", async ({
    page,
  }) => {
    const student = loadSeedData().users.student1;
    await loginMobile(page, ADMIN);
    await page.goto(`/profile/${student.sub}`);
    await expect(page.locator('[data-tour="profile-page"]')).toBeVisible();
    await expectNoDocumentOverflow(page);
  });

  test.describe("Learner mobile readiness", () => {
    test("active peer review layout fits the workbook and chat", async ({ page }) => {
      const roomId = process.env.MOBILE_REVIEW_ROOM_ID;
      test.skip(!roomId, "Requires an authorized disposable review room owned by the learner");
      const welcome = page.getByRole("alert").filter({ hasText: "Welcome to Homework Supply" });
      if (await welcome.isVisible()) {
        await welcome.getByRole("button", { name: "Close" }).click();
      }
      await page.route("**/graphql", async (route) => {
        const body = route.request().postDataJSON();
        if (
          typeof body?.query === "string" &&
          /mutation\s/.test(body.query) &&
          !/\{\s*(?:openCollabSession|bindPeerReviewStorageIdentity)\s*\(/.test(body.query)
        ) {
          await route.abort();
          throw new Error(
            `Unexpected mutation during read-only peer review check: ${body.query.match(/mutation[\s\S]*?\{\s*(\w+)/)?.[1] ?? "unknown"}`,
          );
        }
        await route.continue();
      });
      const roomResponse = page.waitForResponse((response) =>
        response.url().includes("/graphql") &&
        response.request().postData()?.includes("getHomeworkRoom") === true,
      );
      const gradeResponse = page.waitForResponse((response) =>
        response.url().includes("/graphql") &&
        response.request().postData()?.includes("getGrade") === true,
      );
      await page.goto(`/review/${roomId}`);
      const result = await (await roomResponse).json();
      expect(result.errors).toBeUndefined();
      expect(result.data?.getHomeworkRoom?.id).toBe(roomId);
      const gradeResult = await (await gradeResponse).json();
      expect(gradeResult.errors).toBeUndefined();
      expect(gradeResult.data?.getGrade?.id).toBe(result.data.getHomeworkRoom.gradeId);
      await expect(page.getByText("In Progress", { exact: true })).toBeVisible();
      const workbook = page.locator('[data-tour="workbook"]');
      const chat = page.getByPlaceholder(/type a message/i);
      await expect(workbook).toBeVisible();
      if (process.env.MOBILE_REVIEW_CONTENT_TEXT) {
        await expect(workbook).toContainText(process.env.MOBILE_REVIEW_CONTENT_TEXT);
      }
      await expect(chat).toBeVisible();
      await expectNoDocumentOverflow(page);
      const workbookBounds = await workbook.boundingBox();
      const initialChatBounds = await chat.boundingBox();
      expect(workbookBounds).not.toBeNull();
      expect(initialChatBounds).not.toBeNull();
      if (page.viewportSize()!.width < 900) {
        expect(initialChatBounds!.y).toBeGreaterThan(workbookBounds!.y);
      } else {
        expect(initialChatBounds!.x).toBeGreaterThan(workbookBounds!.x);
      }
      await chat.scrollIntoViewIfNeeded();
      const chatBounds = await chat.boundingBox();
      expect(chatBounds).not.toBeNull();
      expect(chatBounds!.x).toBeGreaterThanOrEqual(0);
      expect(chatBounds!.x + chatBounds!.width).toBeLessThanOrEqual(
        page.viewportSize()!.width + 1,
      );
    });

    test("drill library and configuration fit on mobile", async ({ page }) => {
      const session = loadSeedData().practiceSessions[0];
      expect(session).toBeDefined();
      await page.goto(`/drill/${session.unitID}`);
      const generate = page.getByRole("button", { name: "Generate new drill" });
      await expect(generate).toBeVisible();
      await expectNoDocumentOverflow(page);
      await generate.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
    });

    test("drill with missing saved blocks shows an error on mobile", async ({
      page,
    }) => {
      const session = loadSeedData().practiceSessions.find(
        (item) => !item.complete,
      );
      expect(session).toBeDefined();
      await page.goto(`/drill/${session!.unitID}?sessionId=${session!.id}`);
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "This drill session has no saved blocks" }),
      ).toBeVisible();
      await expectNoDocumentOverflow(page);
    });

    test("active drill with a representative saved quiz fits on mobile", async ({
      page,
    }) => {
      const session = loadSeedData().practiceSessions.find(
        (item) => !item.complete,
      );
      expect(session).toBeDefined();
      let loadedFixture = false;
      await page.route("**/graphql", async (route) => {
        const body = route.request().postDataJSON();
        if (
          typeof body?.query === "string" &&
          body.query.includes("getPracticeSession") &&
          body.variables?.id === session!.id
        ) {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          const result = await response.json();
          expect(result.errors).toBeUndefined();
          expect(result.data?.getPracticeSession).toBeTruthy();
          result.data.getPracticeSession.generatedContent = JSON.stringify([
            {
              type: "quiz",
              instruction: "What is the powerhouse of the cell?",
              sourceItemId: "mobile-fixture-question",
              sourceType: "questions",
              choices: [
                { choice: "Mitochondria", correct: true },
                { choice: "Nucleus", correct: false },
              ],
            },
          ]);
          loadedFixture = true;
          await route.fulfill({ response, json: result });
        } else if (
          typeof body?.query === "string" &&
          /mutation\s/.test(body.query) &&
          !/\{\s*openCollabSession\s*\(/.test(body.query)
        ) {
          await route.abort();
          throw new Error(
            `Unexpected mutation during read-only drill check: ${body.query.match(/mutation[\s\S]*?\{\s*(\w+)/)?.[1] ?? "unknown"}`,
          );
        } else {
          await route.continue();
        }
      });
      await page.goto(`/drill/${session!.unitID}?sessionId=${session!.id}`);
      await expect(page.getByText("What is the powerhouse of the cell?")).toBeVisible();
      await expect(page.getByRole("checkbox", { name: "Mitochondria" })).toBeVisible();
      expect(loadedFixture).toBe(true);
      await expectNoDocumentOverflow(page);
    });

    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(
        testInfo.tags.includes("@mobile-only") && !testInfo.project.name.startsWith("mobile-"),
        "Requires a mobile project",
      );
      await loginMobile(page, STUDENT);
    });

    test("learner profile route enforces its visibility", async ({ page }) => {
      const { student1, instructor1 } = loadSeedData().users;
      await page.goto(`/profile/${student1.sub}`);
      await expect(page.locator('[data-tour="profile-page"]')).toBeVisible();
      await expectNoDocumentOverflow(page);
      await page.goto(`/profile/${instructor1.sub}`);
      await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
      await expect(
        page.locator('[data-tour="profile-page"]'),
      ).not.toBeVisible();
    });

    test("populated section details contain overflow", async ({ page }) => {
      await checkPopulatedSections(page);
    });

    test("populated squad details contain overflow", async ({ page }) => {
      await checkPopulatedSquads(page);
    });

    test("completed workbook review fits and its panels work", { tag: "@mobile-only" }, async ({
      page,
    }) => {
      await page.goto("/");
      const sectionToggles = page.locator(
        '[data-tour="dashboard-sections"] button[aria-controls^="section-content-"]',
      );
      await expect(sectionToggles.first()).toBeVisible();
      for (const toggle of await sectionToggles.all()) {
        if ((await toggle.getAttribute("aria-expanded")) !== "true") {
          await toggle.click();
        }
      }
      const completed = page
        .getByRole("button", { name: /^Completed \(\d+\)$/ })
        .first();
      await expect(completed).toBeVisible();
      await completed.click();
      const review = page
        .locator('[data-tour="assignment-card-completed"]')
        .getByRole("link", { name: "Review", exact: true })
        .first();
      await expect(review).toBeVisible();
      await review.click();
      await expect(page).toHaveURL(/\/workbook\/[^/]+$/);
      await page
        .getByRole("button", { name: "Review Answers", exact: true })
        .click();
      await page.getByRole("link", { name: "Review my answers" }).click();
      await expect(page).toHaveURL(/\/workbook\/[^/]+\/review$/);
      await expect(
        page.getByRole("textbox", { name: /graded workbook/i }),
      ).toBeVisible();
      await expectNoDocumentOverflow(page);
      await page.getByRole("button", { name: "History", exact: true }).click();
      const drawer = page
        .getByRole("presentation")
        .filter({
          has: page.getByRole("tab", { name: "History", exact: true }),
        })
        .last();
      await expect(
        drawer.getByRole("tab", { name: "History" }),
      ).toHaveAttribute("aria-selected", "true");
      await drawer.getByRole("tab", { name: "Answers" }).click();
      await expect(
        drawer.getByRole("tab", { name: "Answers" }),
      ).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Escape");
      await expect(drawer).not.toBeVisible();
      await expectNoDocumentOverflow(page);
    });

    test("profile and settings routes contain overflow", async ({ page }) => {
      await page.goto("/profile");
      await expect(page).toHaveURL(/\/profile\/[^/?]+/);
      await expect(page.locator('[data-tour="profile-page"]')).toBeVisible();
      await expectNoDocumentOverflow(page);

      await page.goto("/settings");
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.locator('[data-tour="settings-page"]')).toBeVisible();
      await expectNoDocumentOverflow(page);
    });

    test("settings profile form is keyboard accessible", async ({ page }) => {
      await page.goto("/settings");
      const summary = page.getByRole("button", { name: "Profile Information" });
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(summary).toHaveAttribute("aria-expanded", "false");
      await page.keyboard.press("Space");
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("textbox", { name: "Email" })).toBeFocused();
      await expectNoDocumentOverflow(page);
    });

    test("common learner routes contain overflow", async ({ page }) => {
      for (const [route, selector] of [
        ["/sections", '[data-tour="sections-page"]'],
        ["/squads", '[data-tour="squads-page"]'],
        ["/units", '[data-tour="units-page"]'],
        ["/xp-history", '[data-tour="xp-history-page"]'],
        ["/offline", '[data-tour="offline-page"]'],
      ]) {
        await page.goto(route);
        await expect(page).toHaveURL(new RegExp(`${route}$`));
        await expect(page.locator(selector)).toBeVisible();
        await expectNoDocumentOverflow(page);
      }
    });

    test("notification menu remains touchable", { tag: "@mobile-only" }, async ({ page }) => {
      await expect(page.getByText("Welcome to Homework Supply")).toBeVisible();
      await page.getByRole("button", { name: "Menu", exact: true }).click();
      const notificationButton = page.locator(
        'button[aria-label*="notification" i]:visible',
      );
      await expect(notificationButton).toBeVisible();
      await notificationButton.tap();

      await expect(
        page.getByRole("heading", { name: "Notifications", exact: true }),
      ).toBeVisible();
    });

    test("German settings do not expand the document", async ({ page }) => {
      await page.goto("/de/settings");
      await expect(page).toHaveURL(/\/de\/settings$/);
      await expect(page.locator('[data-tour="settings-page"]')).toBeVisible();
      await expectNoDocumentOverflow(page);
    });

    test("localized settings fit on mobile", async ({ page }, testInfo) => {
      test.skip(
        !testInfo.project.name.startsWith("mobile-"),
        "Checks mobile viewport widths",
      );
      for (const locale of ["de", "es", "fr", "ja", "zh"]) {
        await page.goto(`/${locale}/settings`);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator('[data-tour="settings-page"]')).toBeVisible();
        await expectNoDocumentOverflow(page);
      }
    });

    test("localized settings fit with enlarged root text", async ({ page }) => {
      for (const locale of ["de", "es", "fr", "ja", "zh"]) {
        await page.goto(`/${locale}/settings`);
        await expect(page.locator('[data-tour="settings-page"]')).toBeVisible();
        const fontSize = await page.evaluate(() => {
          const root = document.documentElement;
          const original = parseFloat(getComputedStyle(root).fontSize);
          root.style.fontSize = "200%";
          return {
            original,
            enlarged: parseFloat(getComputedStyle(root).fontSize),
          };
        });
        expect(fontSize.enlarged).toBe(fontSize.original * 2);
        await expectNoDocumentOverflow(page);
      }
    });

    test("navigation remains usable at 200% pinch zoom", async ({
      page,
    }, testInfo) => {
      test.skip(
        !testInfo.project.name.startsWith("mobile-"),
        "Requires mobile touch emulation",
      );
      await page.goto("/settings");
      await expect(page.locator('[data-tour="settings-page"]')).toBeVisible();
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setPageScaleFactor", {
        pageScaleFactor: 2,
      });
      await expect
        .poll(() => page.evaluate(() => window.visualViewport?.scale))
        .toBe(2);
      await page.getByRole("button", { name: "Menu", exact: true }).tap();
      await expect(
        page.getByRole("link", { name: "Sections", exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("link", { name: "Sections", exact: true }),
      ).not.toBeVisible();
    });

    test("rotation retains a contained layout", async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 320 });
      await page.goto("/profile");
      await expect(page).toHaveURL(/\/profile\/[^/?]+/);
      await expect(page.locator('[data-tour="profile-page"]')).toBeVisible();
      await expectNoDocumentOverflow(page);
    });
  });
});
