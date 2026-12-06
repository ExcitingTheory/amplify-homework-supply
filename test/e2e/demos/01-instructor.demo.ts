/**
 * Demo video 1: Instructor builds a source-led lesson with interactive blocks.
 *
 * Storyline: add prose -> insert and analyze the source PDF -> import vocabulary
 * and unique questions -> prompt vocabulary autocomplete from the gutter -> add meaning association,
 * vocabulary answer, custom answer, quiz, and AI-graded exercises -> publish and assign the lesson.
 *
 * Every pointer action goes through the demo kit, so the pointer glides and
 * clicks once. Processing waits (upload, analysis, imports, publishing) keep
 * their first moments on camera and the rest is cut.
 *
 * Output: test-results/demos/01-instructor-builds-a-lesson.mp4
 */

import { test, expect, type Locator } from "@playwright/test";
import { readFileSync } from "node:fs";
import { saveInstructorLesson } from "./instructorLesson";
import { INSTRUCTOR } from "../journeys/helpers";
import { recordDemo } from "./demoKit";
import { waitForEditorSync } from "./featureSteps";
import { recycleFailedDemoUnit, type CreatedDemoUnit } from "./demoUnitCleanup";
import { loadBiologySource, pasteLessonHtml, biologyPdfHtml } from "./biologySource";
import { trackNetworkDiagnostics } from "./networkDiagnostics";

/**
 * What to type into a question-bank search: the term the question is about
 * ("Cytology" for "What does Cytology mean?"). The bank holds every lesson's
 * questions, so typing "What..." would list other subjects' questions first.
 */
function questionSearchTerm(prompt: string): string {
  return prompt.match(/^What (?:does|is) (.+?)(?: mean)?\?$/i)?.[1] ?? prompt.slice(0, 40);
}

test("Demo 1: Instructor builds a lesson", async ({ browser, request }) => {
  test.setTimeout(40 * 60_000);
  const biologySource = loadBiologySource();
  let createdUnit: CreatedDemoUnit | undefined;
  try {
    await recordDemo(
      browser,
      {
        name: "01-instructor-builds-a-lesson",
        user: INSTRUCTOR,
        startPath: "/units",
      },
      async (page, demo) => {
        const reportPendingRequests = trackNetworkDiagnostics(page);
        let selectedAIQuestion: { prompt: string; answer: string } | undefined;
        let selectedCustomQuestion: { prompt: string; answer: string } | undefined;
        const completionErrors: string[] = [];
        const draftUploads: string[] = [];
        page.on("response", (response) => {
          if (createdUnit &&
              response.request().method() === "PUT" &&
              response.url().includes(`units/${createdUnit.id}/draft.json`) &&
              response.ok()) {
            const body = response.request().postData();
            if (body) draftUploads.push(body);
          }
        });
        page.on("requestfailed", (request) => {
          if (request.url().endsWith("/api/content-completion")) {
            console.log("Autocomplete request failed:", request.failure()?.errorText);
          }
        });
        page.on("console", (message) => {
          if (message.type() === "error" &&
              /AIContentCompletionPlugin|Error fetching suggestion/.test(message.text())) {
            completionErrors.push(message.text());
            console.log(message.text());
          }
          if (message.text().includes("[saveEditorContent]") ||
              message.text().includes("[Save]") ||
              message.text().includes("[Editor] component error")) {
            console.log(message.text());
          }
        });
        await demo.chapter(
          "Instructor: build a lesson",
          "Add introductory prose, a source PDF, and focused practice",
        );

        // 1. Create a unit
        await page.waitForSelector('[data-tour="units-page"]');
        await demo.beat();
        const creationResponse = page.waitForResponse(
          (response) =>
            response.url().includes("appsync-api") &&
            /\bcreateUnit\s*\(/.test(
              response.request().postDataJSON()?.query || "",
            ),
        );
        await demo.click(page.locator('[data-tour="create-unit-button"]').first(), { label: "Create unit" });
        const response = await demo.offCamera(() => creationResponse, { keepMs: 1200 });
        const result = await response.json();
        expect(result.errors).toBeUndefined();
        expect(result.data?.createUnit?.id).toBeTruthy();
        createdUnit = {
          id: result.data.createUnit.id,
          graphqlUrl: response.url(),
          authorization: response.request().headers().authorization,
        };
        const emptyGrades = await request.post(createdUnit.graphqlUrl, {
          headers: { authorization: createdUnit.authorization },
          data: {
            query: `query VerifyNewUnitGrades($unitId: ID!) {
              listGrades(filter: {unitID: {eq: $unitId}}, limit: 1) { items { id unitID } }
            }`,
            variables: { unitId: createdUnit.id },
          },
        });
        expect(emptyGrades.ok()).toBe(true);
        const gradeResult = await emptyGrades.json();
        expect(gradeResult.errors).toBeUndefined();
        expect(gradeResult.data?.listGrades?.items).toEqual([]);
        const editor = page.getByRole("textbox", { name: "Edit", exact: true });
        await demo.offCamera(async () => {
          // The new unit's page can take a while to compile on a cold dev
          // server; going straight to it with the layout parameters is the same.
          await page.waitForURL(/\/unit\/[a-f0-9-]+/, { timeout: 60_000, waitUntil: "commit" }).catch(() => {});
          await page.goto(`/unit/${createdUnit!.id}?sidebars=files&leftWidth=1100`);
          await expect(editor).toBeVisible({ timeout: 90_000 });
          // Let the collaboration sync settle first: it pulls focus into the
          // editor once, which would otherwise interrupt typing the name.
          await waitForEditorSync(page);
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
        }, { keepMs: 0 });
        const startBottomParagraph = async () => {
          // Keyboard and focus calls below avoid scrolling the editor: a plain
          // focus() jumps it to the top before the eased scroll comes back.
          await page.keyboard.press("Escape");
          const lastBlock = editor.locator(":scope > *").last();
          // Show the end of the lesson, then get to a fresh line there from the
          // keyboard: clicks on the block numbers in the gutter read as busywork.
          await demo.reveal(lastBlock);
          // Put the caret at the end of the last block that takes text. Blocks
          // after it (word cards, exercises) are reached with the arrow keys:
          // the first press selects the block below, and a press on the last
          // block opens a new line after it.
          const trailingBlocks = await editor.evaluate((element) => {
            const root = element as HTMLElement;
            root.focus({ preventScroll: true });
            const blocks = [...root.children];
            const isText = (block: Element) => block.getAttribute("contenteditable") !== "false";
            const lastText = [...blocks].reverse().find(isText);
            if (lastText) {
              const selection = root.ownerDocument.getSelection()!;
              selection.selectAllChildren(lastText);
              selection.collapseToEnd();
            }
            return lastText ? blocks.length - 1 - blocks.indexOf(lastText) : blocks.length;
          });
          await expect(editor).toBeFocused();
          // Let the editor take up the new selection before the first key.
          await page.waitForTimeout(150);
          if (trailingBlocks > 1) {
            // Arrow keys would open a line between those blocks, so add the
            // line after the last one through the editor instance Lexical
            // keeps on its root element.
            await editor.evaluate((element) => {
              type Node = { getLastChild(): Node; insertAfter(node: Node): void; selectStart(): void };
              const lexical = (element as unknown as { __lexicalEditor: {
                update(fn: () => void, options: { discrete: boolean }): void;
                _pendingEditorState: { _nodeMap: Map<string, Node> };
                _nodes: Map<string, { klass: new () => Node }>;
              } }).__lexicalEditor;
              lexical.update(() => {
                const root = lexical._pendingEditorState._nodeMap.get("root")!;
                const paragraph = new (lexical._nodes.get("paragraph")!.klass)();
                root.getLastChild().insertAfter(paragraph);
                paragraph.selectStart();
              }, { discrete: true });
            });
          } else if (trailingBlocks === 1) {
            await demo.press("ArrowDown");
            await demo.press("ArrowDown");
          } else if ((await lastBlock.innerText()).trim() !== "") {
            await demo.press("Enter");
          }
          await expect.poll(() => editor.evaluate((element) => {
            const selection = element.ownerDocument.getSelection();
            let anchor = selection?.anchorNode;
            if (!anchor || !element.contains(anchor)) return false;
            if (anchor === element) return selection!.anchorOffset === element.childNodes.length;
            while (anchor.parentNode !== element) anchor = anchor.parentNode!;
            return anchor === element.lastChild;
          }), { message: "The caret must be at the bottom before adding content" }).toBe(true);
          await expect(editor.locator(":scope > *").last()).toHaveText("");
        };
        const filesTab = page.locator('[data-tour="files-tab"]');
        const leftDrawer = filesTab.locator('xpath=ancestor::*[contains(@class,"MuiDrawer-root")][1]');
        const drawerWidth = () => leftDrawer.evaluate((element) => element.getBoundingClientRect().width);
        await expect.poll(drawerWidth).toBeGreaterThanOrEqual(1095);
        await expect.poll(drawerWidth).toBeLessThanOrEqual(1105);
        await demo.click(filesTab, { label: "Close the files panel" });
        await expect.poll(drawerWidth).toBeLessThan(100);
        await demo.beat(600);
        await demo.click(page.locator('[data-tour="unit-title"]'), { label: "Unit title" });
        const unitName = page.getByTestId("unit-name-input").locator("input");
        await expect(unitName).toBeFocused();
        await page.keyboard.press("ControlOrMeta+a");
        await demo.typeHere("Cell Biology and Photosynthesis");
        await expect(unitName).toHaveValue("Cell Biology and Photosynthesis");
        const nameSaved = page.waitForResponse((response) =>
          response.url().includes("appsync-api") &&
          /\bupdateUnit\s*\(/.test(response.request().postDataJSON()?.query || "") &&
          response.request().postDataJSON()?.variables?.input?.name != null,
        );
        await demo.click(editor, { label: "Editor", position: { x: 80, y: 24 } });
        const nameResponse = await demo.offCamera(() => nameSaved, { keepMs: 1500 });
        const nameInput = nameResponse.request().postDataJSON().variables.input;
        expect(nameInput.name).toBe("Cell Biology and Photosynthesis");
        const nameResult = await nameResponse.json();
        expect(nameResult.errors).toBeUndefined();
        expect(nameResult.data?.updateUnit?.id).toBe(createdUnit.id);
        const persistedMetadata = await request.post(createdUnit.graphqlUrl, {
          headers: { authorization: createdUnit.authorization },
          data: {
            query: "query VerifyDemoName($id: ID!) { getUnit(id: $id) { id name } }",
            variables: { id: createdUnit.id },
          },
        });
        const persistedName = await persistedMetadata.json();
        expect(persistedName.errors).toBeUndefined();
        expect(persistedName.data?.getUnit?.name).toBe("Cell Biology and Photosynthesis");
        await expect(page.locator('[data-tour="unit-title"]')).toHaveText("Cell Biology and Photosynthesis");
        await demo.click(page.getByText("Add Description", { exact: true }));
        const description = page.getByPlaceholder("Add Description", { exact: true });
        const unitDescription =
          "Explore cells and photosynthesis with a source PDF, useful vocabulary, and several ways to practise.";
        await demo.type(description, unitDescription);
        await demo.click(editor, { label: "Editor", position: { x: 80, y: 24 } });
        await expect(page.getByText(unitDescription, { exact: true })).toBeVisible();
        await demo.beat();

        await demo.chapter(
          "Introduce the lesson",
          "Set the scene in your own words before adding the reading",
        );
        const lessonIntro =
          "Every living thing is built from cells. In this lesson we read how plant cells are organised, then follow how chloroplasts capture sunlight to make food.";
        await demo.type(editor, lessonIntro);
        await demo.press("Enter");
        await expect(editor.getByText(lessonIntro, { exact: true })).toBeVisible();
        await demo.beat(2000);

        await demo.chapter(
          "Start with the source",
          "Add the biology reading first; the lesson and activities will build on it",
        );
        await demo.click(filesTab, { label: "Open the files panel" });
        await expect.poll(drawerWidth).toBeGreaterThanOrEqual(1095);
        await demo.beat(800);
        const pdfName = `cell-biology-${createdUnit.id.slice(0, 8)}.pdf`;
        const uploadedPdf = page.waitForResponse((response) =>
          response.url().includes("appsync-api") &&
          /\bcreateFile\s*\(/.test(response.request().postDataJSON()?.query || "") &&
          response.request().postDataJSON()?.variables?.input?.name === pdfName,
          { timeout: 90_000 },
        );
        const chooser = page.waitForEvent("filechooser");
        await demo.click(leftDrawer.getByRole("button", { name: "Upload Files", exact: true }), { label: "Upload Files" });
        await (await chooser).setFiles({
          name: pdfName,
          mimeType: "application/pdf",
          buffer: readFileSync(biologySource.pdfPath),
        });
        const uploadResponse = await demo.offCamera(() => uploadedPdf, { keepMs: 2500 }).catch((error: unknown) => {
          reportPendingRequests();
          throw error;
        });
        const uploadResult = await uploadResponse.json();
        expect(uploadResult.errors).toBeUndefined();
        const pdf = uploadResult.data?.createFile;
        expect(pdf?.path).toBeTruthy();
        expect(pdf?.identityId).toBeTruthy();
        await demo.chapter("Read the source PDF", "Place the original reading right after the introduction");
        await demo.click(filesTab, { label: "Close the files panel" });
        await expect.poll(drawerWidth).toBeLessThan(100);
        // Restore the caret left in the empty paragraph after the introduction;
        // clicking the editor again can move it into the middle of the text.
        await editor.evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }));
        await pasteLessonHtml(page, biologyPdfHtml({
          path: pdf.path,
          identityId: pdf.identityId,
          name: pdfName,
        }), "Cell biology source PDF");
        const pdfViewer = editor.locator(".react-pdf__Document");
        await demo.offCamera(
          () => expect(pdfViewer.locator("canvas").first()).toBeVisible({ timeout: 90_000 }),
          { keepMs: 2000 },
        );
        const introFollowedByPdf = await editor.getByText(lessonIntro, { exact: true }).evaluate(
          (intro, viewer) => Boolean(intro.compareDocumentPosition(viewer!) & Node.DOCUMENT_POSITION_FOLLOWING),
          await pdfViewer.elementHandle(),
        );
        expect(introFollowedByPdf).toBe(true);
        await demo.reveal(pdfViewer, { block: "start" });
        await demo.beat(2500);
        await demo.hover(pdfViewer, { dwellMs: 500 });
        for (let turn = 0; turn < 3; turn++) {
          await demo.scroll(500, { at: pdfViewer });
          await demo.beat(1500);
        }
        await demo.beat(1500);
        await demo.press("Escape");

        await demo.chapter(
          "Watch the analysis",
          "The uploaded PDF is analysed for vocabulary and questions on its own",
        );
        await demo.click(filesTab, { label: "Open the files panel" });
        await expect.poll(drawerWidth).toBeGreaterThanOrEqual(1095);
        await demo.beat(600);
        // Fold the image and audio groups so the documents are in view; the
        // newest file is listed first in its group.
        // Private and protected files each have their own groups.
        for (const fileType of ["images", "audio"]) {
          const expanded = leftDrawer.locator(
            `[data-testid="file-type-subheader"][data-file-type="${fileType}"][aria-expanded="true"]`,
          );
          for (let turn = 0; turn < 4 && (await expanded.count()); turn++) {
            await demo.click(expanded.first(), { label: `Fold ${fileType}` });
            await demo.beat(500);
          }
          await expect(expanded).toHaveCount(0);
        }
        const pdfRow = leftDrawer.getByTestId("file-list-item").filter({
          has: page.getByText(pdfName, { exact: true }),
        });
        const fileList = leftDrawer.getByTestId("file-list-item").first().locator("../..");
        for (let turn = 0; turn < 30 && !(await pdfRow.isVisible().catch(() => false)); turn++) {
          await demo.scroll(400, { at: fileList });
        }
        await expect(pdfRow).toBeVisible({ timeout: 60_000 });
        await demo.check(pdfRow.getByRole("checkbox"));
        // The upload already queued it for analysis, so there is nothing to
        // start: re-analysing is not offered while it runs.
        await expect(leftDrawer.getByRole("button", { name: "Re-analyze", exact: true })).toBeDisabled();
        // Ticking the file selects it, which opens the detail pane holding the
        // app's own analysis progress. Confirm it is on screen, so a silent
        // regression there shows up here rather than as dead air in the video.
        const analysisProgress = leftDrawer.getByRole("progressbar");
        await expect(analysisProgress.first()).toBeVisible({ timeout: 120_000 });
        const analysisSnackbar = page.getByTestId("document-analysis-snackbar");
        await expect(analysisSnackbar).toBeVisible();
        // Analysis takes minutes: show it starting, then cut to the result.
        await demo.beat(2500);
        let processingStatus = "";
        let processingMetadata: unknown;
        // Analysis takes minutes; a dropped connection must not abort the take.
        const queryApi = (query: string, variables: Record<string, string>) =>
          request.post(createdUnit!.graphqlUrl, {
            timeout: 60_000,
            headers: { authorization: createdUnit!.authorization },
            data: { query, variables },
          }).catch((error: Error) => {
            console.log("PDF processing poll will retry:", error.message);
            return null;
          });
        await demo.offCamera(() => expect.poll(async () => {
          const response = await queryApi(
            "query DemoProcessing($id:ID!) { getFile(id:$id) { documentID } }",
            { id: pdf.id },
          );
          if (!response) return false;
          const body = await response.json();
          expect(body.errors).toBeUndefined();
          const documentId = body.data?.getFile?.documentID;
          if (!documentId) return false;
          const statusResponse = await queryApi(
            "query DemoDocument($id:ID!){getDocument(id:$id){status metadata}}",
            { id: documentId },
          );
          if (!statusResponse) return false;
          const statusBody = await statusResponse.json();
          expect(statusBody.errors).toBeUndefined();
          processingStatus = statusBody.data?.getDocument?.status;
          processingMetadata = statusBody.data?.getDocument?.metadata;
          console.log("PDF processing:", processingStatus);
          return ["completed", "failed", "cancelled"].includes(processingStatus);
        }, {timeout:420_000,intervals:[5000]}).toBe(true), { keepMs: 0 });
        expect(processingStatus, `PDF processing metadata: ${JSON.stringify(processingMetadata)}`)
          .toBe("completed");
        const extractedTabs = leftDrawer.getByRole("tab").filter({ hasText: /^\(\d+\)$/ });
        await demo.offCamera(async () => {
          // Re-selecting the file reloads its detail pane with the finished
          // analysis; that housekeeping stays out of the video.
          // The progress notice follows the analysis live, so it may have
          // closed by itself by now.
          const closeNotice = analysisSnackbar.getByRole("button", { name: /close/i });
          if (await closeNotice.isVisible().catch(() => false)) {
            await closeNotice.click({ timeout: 5000 }).catch(() => {});
          }
          await expect(analysisSnackbar).toBeHidden({ timeout: 15_000 });
          await pdfRow.getByRole("checkbox").uncheck();
          await pdfRow.getByRole("checkbox").check();
          await expect(extractedTabs.first()).toBeVisible({ timeout: 240_000 });
          await expect(extractedTabs.first()).not.toHaveText("(0)", { timeout: 240_000 });
        }, { keepMs: 0 });
        await demo.chapter(
          "Bring key terms into practice",
          "Use the reading analysis to support a few focused exercises",
        );
        await demo.click(extractedTabs.first(), { label: "Vocabulary tab" });
        await expect(leftDrawer.getByRole("heading", { name: /Vocabulary Review/i })).toBeVisible();
        await demo.beat(1800);
        const vocabularyList = leftDrawer
          .locator('[data-tour="word-card"]')
          .first()
          .locator("xpath=ancestor::ul[1]");
        const vocabularyScroller = vocabularyList.locator("xpath=..");
        await expect(vocabularyScroller).toBeVisible();
        // The review screen selects every pending vocabulary item by default.
        // Import all of them before adding exercises that depend on the terms.
        await expect(
          leftDrawer.getByRole("button", { name: "Deselect All", exact: true }),
        ).toBeVisible();
        const vocabularyCards = vocabularyList.locator(
          '[data-tour="word-card"]',
        );
        await expect(vocabularyCards.first()).toBeVisible();
        await demo.reveal(vocabularyScroller, { block: "start" });
        await demo.beat(1200);
        // Show the extracted terms by scrolling the virtualized list, as the question step does.
        for (let page = 0; page < 3; page++) {
          const before = await vocabularyScroller.evaluate((element) => element.scrollTop);
          const atEnd = await vocabularyScroller.evaluate(
            (element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
          );
          if (atEnd) break;
          await demo.scrollElement(vocabularyScroller, 600);
          await expect
            .poll(() => vocabularyScroller.evaluate((element) => element.scrollTop))
            .toBeGreaterThan(before);
          await demo.beat(1200);
        }
        await expect(vocabularyCards.first()).toBeVisible();
        await demo.beat(1500);
        await demo.click(leftDrawer.getByRole("button", { name: "Import To Dictionary", exact: true }));
        const vocabularyImportResult = leftDrawer.getByRole("alert").filter({
          hasText: /Imported.*errors/i,
        });
        await demo.offCamera(() => expect(vocabularyImportResult).toBeVisible({ timeout: 240_000 }), { keepMs: 2000 });
        const vocabularySummary = await vocabularyImportResult.innerText();
        const vocabularyCounts =
          /Imported (\d+) new words, (\d+) already existed, (\d+) errors/i.exec(
            vocabularySummary,
          );
        expect(vocabularyCounts, vocabularySummary).not.toBeNull();
        expect(Number(vocabularyCounts?.[1]) + Number(vocabularyCounts?.[2])).toBeGreaterThan(0);
        expect(Number(vocabularyCounts?.[3])).toBe(0);
        await demo.beat(2500);
        await demo.chapter("Pick questions for the bank", "Import distinct questions about cell structures and pigments");
        await demo.click(extractedTabs.nth(1), { label: "Questions tab" });
        await expect(extractedTabs.nth(1)).not.toHaveText("(0)", { timeout: 240_000 });
        await expect(leftDrawer.getByRole("heading", { name: /Questions Review/i })).toBeVisible();
        await demo.beat(4000);
        await expect(
          leftDrawer.getByRole("button", { name: "Deselect All", exact: true }),
        ).toBeVisible();
        const questionList = leftDrawer
          .getByRole("checkbox", { name: /^Select Question\b/ })
          .first()
          .locator("xpath=ancestor::ul[1]");
        await expect(questionList).toBeVisible();
        const questionScroller = questionList.locator("xpath=..");
        const questionRows = questionList.getByRole("listitem");
        // The AI-graded exercise is about chloroplasts: the learner demo
        // answers it out loud with test/mocks/biology-spoken-answer.wav (which
        // explains chloroplasts) and sketches sunlight reaching a plant, so a
        // question about any other term would be graded as off-topic on
        // camera. The short-answer question is any other distinct term.
        const isChloroplastQuestion = (prompt: string) => /\bchloroplasts?\b/i.test(prompt);
        // An extracted answer can stop mid-sentence where the PDF's line
        // wrapped ("...They contain chlorophyll and"). The AI question's
        // answer is typed into the grading criteria and, in demo 2, by the
        // learner, so it is cut back to its last whole sentence.
        const wholeSentences = (answer: string) => {
          const text = answer.trim();
          if (!/(?:,|\b(?:and|or|but|the|a|an|of|to|in|with|that|which))$/i.test(text)) return text;
          const end = text.lastIndexOf(". ");
          return end > 0 ? text.slice(0, end + 1) : text;
        };
        let customPick: { prompt: string; answer: string } | undefined;
        let aiPick: { prompt: string; answer: string } | undefined;
        // A fallback is only expanded if it is needed, so no extra click.
        let fallbackPrompt: string | undefined;
        const seenPrompts = new Set<string>();
        const readAnswer = async (row: Locator) => {
          await demo.click(row.getByRole("button", { name: /expand/i }), { label: "Expand question" });
          const answer = (await row.getByRole("textbox", { name: "Answer" }).innerText()).trim();
          expect(answer.length).toBeGreaterThan(0);
          return answer;
        };
        for (let pageIndex = 0; pageIndex < 40 && !(customPick && aiPick); pageIndex++) {
          const rowCount = await questionRows.count();
          for (let rowIndex = 0; rowIndex < rowCount && !(customPick && aiPick); rowIndex++) {
            const row = questionRows.nth(rowIndex);
            // The list is virtualized: expanding a question re-renders it, so
            // a row counted a moment ago may be gone. Skip it; the next pass
            // after scrolling reads whatever is rendered there.
            const promptField = row.locator('[contenteditable="true"]').first();
            if ((await promptField.count()) === 0) continue;
            const prompt = (
              await promptField.innerText({ timeout: 2_000 }).catch(() => "")
            ).trim();
            if (
              !prompt ||
              seenPrompts.has(prompt) ||
              /photosynthesis|basic structure of the cell membrane/i.test(prompt)
            ) {
              continue;
            }
            seenPrompts.add(prompt);
            // Found by its prompt, not its index, which a re-render can move.
            const rowFor = (text: string) => questionRows.filter({ hasText: text }).first();
            if (!aiPick && isChloroplastQuestion(prompt)) {
              aiPick = { prompt, answer: wholeSentences(await readAnswer(rowFor(prompt))) };
            } else if (!customPick && !isChloroplastQuestion(prompt)) {
              customPick = { prompt, answer: await readAnswer(rowFor(prompt)) };
            } else if (!fallbackPrompt && !isChloroplastQuestion(prompt)) {
              fallbackPrompt = prompt;
            }
          }
          if (customPick && aiPick) break;
          const atEnd = await questionScroller.evaluate(
            (element) => element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
          );
          if (atEnd) break;
          const before = await questionScroller.evaluate((element) => element.scrollTop);
          await demo.scrollElement(questionScroller, 600);
          await expect
            .poll(() => questionScroller.evaluate((element) => element.scrollTop))
            .toBeGreaterThan(before);
          await demo.beat(500);
        }
        if (!aiPick && fallbackPrompt) {
          console.warn(
            "[demo] No chloroplast question was extracted; the spoken answer in demo 2 will not match the AI question",
          );
          // It was near the top; the virtualized list renders it again there.
          const top = await questionScroller.evaluate((element) => element.scrollTop);
          if (top > 0) await demo.scrollElement(questionScroller, -top);
          const fallbackRow = questionRows.filter({ hasText: fallbackPrompt }).first();
          await expect(fallbackRow).toBeVisible({ timeout: 10_000 });
          aiPick = { prompt: fallbackPrompt, answer: wholeSentences(await readAnswer(fallbackRow)) };
        }
        const selectedQuestions = [customPick, aiPick].filter(
          (question): question is { prompt: string; answer: string } => !!question,
        );
        if (selectedQuestions.length !== 2) {
          throw new Error("The PDF analysis did not provide two distinct questions for the short-answer and AI exercises");
        }
        [selectedCustomQuestion, selectedAIQuestion] = selectedQuestions;
        await demo.beat(3000);
        await demo.click(leftDrawer.getByRole("button", { name: "Import to Question Bank", exact: true }));
        const questionImportResult = leftDrawer.getByRole("alert").filter({
          hasText: /Imported.*errors/i,
        });
        await demo.offCamera(() => expect(questionImportResult).toBeVisible({ timeout: 240_000 }), { keepMs: 2000 });
        const questionSummary = await questionImportResult.innerText();
        const questionCounts =
          /Imported (\d+) new questions, (\d+) already existed, (\d+) errors/i.exec(
            questionSummary,
          );
        expect(questionCounts, questionSummary).not.toBeNull();
        expect(Number(questionCounts?.[1]) + Number(questionCounts?.[2])).toBeGreaterThan(0);
        expect(Number(questionCounts?.[3])).toBe(0);
        await demo.beat(3500);
        await demo.click(filesTab, { label: "Close the files panel" });
        await expect.poll(drawerWidth).toBeLessThan(100);
        const importedDraft = page.waitForResponse((response) =>
          response.request().method() === "PUT" &&
          response.url().includes(`units/${createdUnit?.id}/draft.json`) &&
          response.ok(),
          { timeout: 60_000 },
        );
        await demo.click(page.getByTestId("save-button"), { label: "Save" });
        // The editor reloads the saved draft so the imported terms are live;
        // the reload itself is cut from the video.
        await demo.offCamera(async () => {
          await importedDraft;
          await page.reload();
          await expect(editor).toBeVisible({ timeout: 90_000 });
          await expect(editor.locator(".react-pdf__Document").locator("canvas").first())
            .toBeVisible({ timeout: 90_000 });
          // The files panel may or may not reopen after the reload.
          await page.waitForTimeout(1500);
          if ((await drawerWidth()) >= 100) await filesTab.click();
          await expect.poll(drawerWidth).toBeLessThan(100);
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
        }, { keepMs: 800 });

        // Continue below the PDF with a vocabulary-focused paragraph.
        await startBottomParagraph();
        await demo.chapter(
          "Explain useful vocabulary",
          "Ask autocomplete for an explanation and vocabulary cards from the gutter",
        );
        const completionPrompt =
          "Explain the nucleus and ribosomes briefly, and include word cards for Nucleus and Ribosomes.";
        const paragraph = editor.locator(":scope > *").last();
        // Bring the line near the top first. The suggestion grows below it
        // as it streams, and the browser jumps the page to keep the caret in
        // view once it reaches the bottom edge; with room below, it never does.
        await demo.reveal(paragraph, { block: "start" });
        await demo.hover(paragraph, { dwellMs: 500 });
        const gutter = page.locator(".editor-comment-gutter-item").last();
        await demo.click(gutter.getByRole("button", { name: "AI autocomplete", exact: true }));
        await demo.click(page.getByRole("menuitem", { name: "AI autocomplete", exact: true }));
        const promptInput = page.getByPlaceholder("Enter description...", { exact: true });
        await demo.type(promptInput, completionPrompt);
        page.on("request", (request) => {
          if (request.url().endsWith("/api/content-completion")) {
            console.log("Autocomplete prompt:", request.postDataJSON()?.prompt);
          }
        });
        const completionResponse = page.waitForResponse(
          (response) =>
            response.url().endsWith("/api/content-completion") &&
            response.request().method() === "POST" &&
            response.request().postDataJSON()?.prompt ===
              `Create the next lesson content according to this instruction:\n\n${completionPrompt}`,
          { timeout: 60_000 },
        );
        await demo.click(page.getByRole("button", { name: "Generate", exact: true }));
        const completionResult = await demo.offCamera(() => completionResponse, { keepMs: 4000 });
        expect(completionResult.ok()).toBe(true);
        expect(await completionResult.finished()).toBeNull();
        const completionMarkdown = await completionResult.text();
        console.log(`Vocabulary completion:\n${completionMarkdown}`);
        expect(completionMarkdown, "Autocomplete must suggest vocabulary word cards")
          .toMatch(/:::word[\[{]/);
        const ghostText = editor.locator('span[contenteditable="false"][spellcheck="false"]')
          .filter({ hasText: /Tab.*accept/i }).first();
        await demo.offCamera(() => expect(ghostText).toBeVisible({ timeout: 60_000 }), { keepMs: 3000 });
        await demo.reveal(ghostText, { block: "start" });
        await expect(ghostText).toHaveCSS("font-style", "italic");
        const ghostOpacity = Number(await ghostText.evaluate(
          (element) => getComputedStyle(element).opacity,
        ));
        expect(ghostOpacity).toBeGreaterThan(0);
        expect(ghostOpacity).toBeLessThan(1);
        const completion = (await ghostText.locator(".ai-suggestion-markdown").innerText()).trim();
        expect(completion.length).toBeGreaterThan(0);
        await demo.rest();
        await demo.beat(2500);
        await demo.press("Tab");
        await expect(ghostText).toHaveCount(0);
        await expect(editor).not.toContainText(completionPrompt);
        const vocabularyBlocks = editor.locator('[data-block-type="word-block"]');
        await expect(
          vocabularyBlocks.first(),
          `Autocomplete must insert its vocabulary cards: ${completionErrors.join("\n")}`,
        ).toBeVisible();
        await expect(vocabularyBlocks.filter({ hasText: /Nucleus/i }).first()).toBeVisible();
        await expect(vocabularyBlocks.filter({ hasText: /Ribosomes/i }).first()).toBeVisible();
        await demo.beat(2000);

        const selectWordForExercise = async (input: Locator, word: string) => {
          await demo.type(input, word);
          const existingWord = page.getByRole("option", {
            name: new RegExp(`^${word}$`, "i"),
          }).first();
          await expect(
            existingWord,
            `${word} must be imported before creating dependent exercises`,
          ).toBeVisible();
          await demo.click(existingWord);
        };

        await demo.chapter(
          "Connect words and meanings",
          "Add a meaning-association exercise if autocomplete did not suggest one",
        );
        const meaningAssociations = page.locator(
          '[data-block-type="meaning-association"]:not([inert] *)',
        );
        if (!(await meaningAssociations.count())) {
          await startBottomParagraph();
          await demo.click(page.locator('button[aria-controls="insert-node-menu"]'), { label: "Insert" });
          await demo.click(page.getByRole("menuitem", { name: /Meaning Association/i }));
        }
        const meaningAssociation = meaningAssociations.last();
        await expect(meaningAssociation).toBeVisible();
        await expect.poll(() => editor
          .locator('[data-block-type="word-block"]:not([inert] *), [data-block-type="meaning-association"]:not([inert] *)')
          .evaluateAll((blocks) => {
            const kinds = blocks.map((block) => block.getAttribute("data-block-type"));
            return kinds.lastIndexOf("word-block") < kinds.indexOf("meaning-association");
          }),
        ).toBe(true);
        const meaningWord = meaningAssociation.getByRole("combobox").first();
        const meaningWords = ["Nucleus", "Ribosomes"];
        for (const word of meaningWords) {
          const wordCell = meaningAssociation.getByRole("gridcell", {
            name: new RegExp(`^${word}$`, "i"),
          });
          if (!(await wordCell.count())) {
            await selectWordForExercise(meaningWord, word);
          }
          await expect(wordCell).toBeVisible();
          await demo.beat(1500);
        }
        // Learn and Easy here; Hard comes back at the end as a knowledge check.
        const setMeaningModes = async (block: Locator, wanted: Array<"Learn" | "Easy" | "Hard">) => {
          await demo.click(block.getByRole("button", { name: "Configure", exact: true }));
          const menu = page.getByRole("menu").filter({ hasText: /Practice Modes/i });
          await expect(menu).toBeVisible();
          // Turn the wanted modes on first: the last mode left on cannot be
          // turned off, so switching off before on could get stuck.
          const modeItem = (mode: string) => menu.getByRole("menuitem", { name: new RegExp(`^${mode}\\b`) });
          const isOn = (mode: string) => modeItem(mode).evaluate((item) => item.classList.contains("Mui-selected"));
          for (const mode of ["Learn", "Easy", "Hard"] as const) {
            if (wanted.includes(mode) && !(await isOn(mode))) {
              await demo.click(modeItem(mode));
              await expect.poll(() => isOn(mode)).toBe(true);
            }
          }
          for (const mode of ["Learn", "Easy", "Hard"] as const) {
            if (!wanted.includes(mode) && (await isOn(mode))) {
              await demo.click(modeItem(mode));
              await expect.poll(() => isOn(mode)).toBe(false);
            }
          }
          await demo.beat(1200);
          await demo.press("Escape");
          await expect(menu).toBeHidden();
        };
        await setMeaningModes(meaningAssociation, ["Learn", "Easy"]);

        await demo.chapter(
          "Build a vocabulary answer",
          "Choose a pair of useful cell terms for short-answer practice",
        );
        const shortAnswers = page.locator('[data-block-type="answer"]:not([inert] *)');
        if (!(await shortAnswers.count())) {
          await startBottomParagraph();
          await demo.click(page.locator('button[aria-controls="insert-node-menu"]'), { label: "Insert" });
          await demo.click(page.getByRole("menuitem", { name: /Short Answer.*Vocabulary/i }));
        }
        const shortAnswer = shortAnswers.last();
        await expect(shortAnswer).toBeVisible();
        await expect(
          shortAnswer.getByRole("heading", {
            name: /Short Answer Exercise by Definition/i,
          }),
        ).toBeVisible();
        const addWord = shortAnswer.getByRole("combobox").first();
        const answerWords = ["Mitochondria", "Cell wall"];
        const answerWordById: Record<string, string> = {};
        for (const word of answerWords) {
          const wordRow = shortAnswer.getByRole("row").filter({
            has: page.getByRole("gridcell", {
              name: new RegExp(`^${word}$`, "i"),
            }),
          });
          if (!(await wordRow.count())) {
            await selectWordForExercise(addWord, word);
          }
          await expect(wordRow).toBeVisible();
          const wordId = await wordRow.getAttribute("data-id");
          if (!wordId) throw new Error(`Missing word ID for ${word}`);
          answerWordById[wordId] = word;
          await demo.beat(1500);
        }

        await demo.chapter(
          "Add a custom question",
          "Choose a question from the imported bank for short-answer practice",
        );
        await startBottomParagraph();
        await demo.click(page.locator('button[aria-controls="insert-node-menu"]'), { label: "Insert" });
        await demo.click(page.getByRole("menuitem", { name: /Short Answer.*Custom/i }));
        const customQuestion = selectedCustomQuestion;
        if (!customQuestion) throw new Error("The imported custom question was not captured");
        const customBlock = page.locator('[data-block-type="custom-answer"]:not([inert] *)').last();
        const customSearch = customBlock.getByRole("combobox", { name: "Add a new question" });
        const customOption = page.getByRole("option").filter({ hasText: customQuestion.prompt }).first();
        await demo.type(customSearch, questionSearchTerm(customQuestion.prompt));
        // A newly imported question can take a moment to reach search; any
        // retyping while it catches up is kept off camera.
        await demo.offCamera(() => expect(async () => {
          if (!(await customOption.isVisible())) {
            await customSearch.fill("");
            await customSearch.fill(questionSearchTerm(customQuestion.prompt));
          }
          await expect(customOption).toBeVisible({ timeout: 8_000 });
        }).toPass({ timeout: 180_000, intervals: [3_000] }), { keepMs: 2500 });
        await demo.click(customOption);
        await expect(customBlock.getByRole("gridcell", { name: customQuestion.prompt, exact: true }))
          .toBeVisible();

        await demo.chapter(
          "Make a multiple-choice quiz",
          "Build a quick check about the structure of plant cells",
        );
        await startBottomParagraph();
        const quizPrompt = "What is the basic structure of the cell membrane?";
        await demo.typeHere(quizPrompt);
        await demo.press("Enter");
        await demo.click(page.locator('button[aria-controls="insert-node-menu"]'), { label: "Insert" });
        await demo.click(page.getByRole("menuitem", { name: /Multiple Choice Quiz/i }));
        const quizBlock = page.locator('[data-tour="quiz-block"]').last();
        await expect(quizBlock).toBeVisible();
        await demo.click(quizBlock.getByRole("button", { name: /^Edit$/i }));
        const quizAnswers = ["Phospholipid bilayer", "Cellulose", "DNA"];
        for (const [index, answer] of quizAnswers.entries()) {
          await demo.click(quizBlock.getByTestId("quiz-add-answer"), { label: "Add answer" });
          await demo.type(quizBlock.getByRole("textbox").nth(index), answer);
        }
        const correctQuizAnswer = quizBlock
          .locator('[data-tour="correct-checkbox"]')
          .first()
          .getByRole("checkbox");
        await demo.check(correctQuizAnswer);
        await demo.click(quizBlock.getByRole("button", { name: /^Done$/i }));
        await expect(
          quizBlock.getByText("Phospholipid bilayer", { exact: true }),
        ).toBeVisible();

        await demo.chapter(
          "Add a unique AI-graded question",
          "Use a fresh cell-structure question from the imported bank",
          2800,
        );
        await startBottomParagraph();
        await demo.click(page.locator('button[aria-controls="insert-node-menu"]'), { label: "Insert" });
        await demo.click(page.getByRole("menuitem", { name: /AI-Graded Exercise/i }));

        const aiQuestion = selectedAIQuestion;
        if (!aiQuestion) throw new Error("The imported AI question was not captured");
        const aiBlock = page.locator('[data-block-type="custom-ai"]').last();
        const criteria = page.getByPlaceholder(
          /Describe how the AI should grade/i,
        );
        await expect(criteria).toBeVisible({ timeout: 10_000 });
        await demo.reveal(criteria);
        await demo.beat();
        await demo.type(
          criteria,
          `Award full credit for an accurate answer to: ${aiQuestion.prompt} Expected answer: ${aiQuestion.answer} Give partial credit for a correct but incomplete explanation.`,
        );
        await criteria.blur();
        await demo.beat(1500);

        const search = aiBlock.getByPlaceholder(/Search and add questions/i);
        const selectedQuestionOption = page
          .getByRole("option")
          .filter({ hasText: aiQuestion.prompt })
          .first();
        await demo.type(search, questionSearchTerm(aiQuestion.prompt));
        await demo.offCamera(() => expect(async () => {
          if (!(await selectedQuestionOption.isVisible())) {
            await search.fill("");
            await search.fill(questionSearchTerm(aiQuestion.prompt));
          }
          await expect(selectedQuestionOption).toBeVisible({ timeout: 8_000 });
        }).toPass({ timeout: 180_000, intervals: [3_000] }), { keepMs: 2500 });
        const uniquePrompt = await selectedQuestionOption.innerText();
        expect(uniquePrompt).toBe(aiQuestion.prompt);
        await demo.click(selectedQuestionOption);
        const questionCountHeading = aiBlock.getByRole("heading", {
          name: /^Questions \(\d+\)$/,
        });
        await expect(questionCountHeading).toHaveText("Questions (1)");

        // The AI-graded exercise accepts more than typing: the instructor
        // chooses which input modes learners may answer with.
        await demo.chapter(
          "Let learners answer their own way",
          "Allow a spoken or drawn response as well as typing",
        );
        await demo.reveal(aiBlock, { block: "start" });
        const inputModes = aiBlock.getByRole("group", { name: /Allowed input modes/i });
        await expect(inputModes).toBeVisible();
        for (const mode of ["Audio", "Drawing"] as const) {
          const toggle = inputModes.getByRole("button", { name: mode, exact: true });
          await demo.click(toggle);
          // The toggle group reflects the saved value, so a pressed button
          // confirms the mode reached the block rather than just the click.
          await expect(toggle).toHaveAttribute("aria-pressed", "true");
          await demo.beat(2000);
        }
        await demo.beat(1500);

        await demo.chapter(
          "Check what stuck",
          "Copy the matching exercise to the end and keep only Hard mode",
        );
        // Select the matching block from its drag handle, copy it, and paste
        // it on a new line at the end; the keys show on screen.
        const firstMeaning = meaningAssociations.first();
        await demo.reveal(firstMeaning, { block: "start" });
        await demo.hover(firstMeaning, { dwellMs: 400 });
        const dragHandle = page.locator(".draggable-block-menu:not([hidden])").first();
        await expect(dragHandle).toBeVisible();
        await demo.click(dragHandle, { label: "Select the block" });
        await demo.shortcut("ControlOrMeta+C", "Copy");
        await startBottomParagraph();
        const meaningCountBefore = await meaningAssociations.count();
        await demo.shortcut("ControlOrMeta+V", "Paste");
        await expect(meaningAssociations).toHaveCount(meaningCountBefore + 1);
        const knowledgeCheck = meaningAssociations.last();
        await demo.reveal(knowledgeCheck, { block: "start" });
        for (const word of meaningWords) {
          await expect(knowledgeCheck.getByRole("gridcell", { name: new RegExp(`^${word}$`, "i") })).toBeVisible();
        }
        await setMeaningModes(knowledgeCheck, ["Hard"]);
        await demo.beat(1500);

        await demo.chapter("Publish the lesson", "Make the completed unit available to learners");
        await startBottomParagraph();
        await demo.typeHere("Review the reading, practise the vocabulary, and explain how chlorophyll captures light for photosynthesis.");
        await demo.click(page.getByTestId("save-button"), { label: "Save" });
        await demo.offCamera(() => expect.poll(() => draftUploads.at(-1), {
          message: "The final lesson text must reach its saved S3 draft",
          timeout: 90_000,
        }).toContain("Review the reading, practise the vocabulary"), { keepMs: 1500 });
        const savedDraft = JSON.parse(draftUploads.at(-1)!);
        expect(draftUploads.at(-1)).not.toContain(completionPrompt);
        interface SavedNode {
          type: string;
          children?: SavedNode[];
          ids?: string[];
          wordIDs?: string[];
          allowedInput?: string[];
          enabledModes?: string[];
        }
        const aiExercises: SavedNode[] = [];
        const vocabularyAnswers: SavedNode[] = [];
        const meaningBlocks: SavedNode[] = [];
        const exerciseOrder: string[] = [];
        const collectExercises = (node: SavedNode) => {
          if (["word-block", "meaning-association", "answer", "custom-answer", "quiz", "custom-ai"].includes(node.type)) {
            exerciseOrder.push(node.type);
          }
          if (node.type === "custom-ai") aiExercises.push(node);
          if (node.type === "answer") vocabularyAnswers.push(node);
          if (node.type === "meaning-association") meaningBlocks.push(node);
          node.children?.forEach(collectExercises);
        };
        collectExercises(savedDraft.root);
        // The explanation brings at least the Nucleus and Ribosomes cards; any
        // other listed word it defines becomes a card too.
        const leadingCards = exerciseOrder.findIndex((type) => type !== "word-block");
        expect(leadingCards, "The explanation must bring its word cards first").toBeGreaterThanOrEqual(2);
        expect(exerciseOrder.slice(leadingCards), "The saved lesson must preserve the demonstrated activity order").toEqual([
          "meaning-association", "answer", "custom-answer", "quiz", "custom-ai", "meaning-association",
        ]);
        // Practice early with Learn and Easy; the pasted copy at the end is the
        // Hard-only knowledge check on the same words, graded as its own block.
        expect(meaningBlocks.map((node) => node.enabledModes)).toEqual([["learn", "easy"], ["hard"]]);
        // Its grade is keyed by its words and modes, so it never shares the
        // first block's progress.
        expect(meaningBlocks[1].wordIDs).toEqual(meaningBlocks[0].wordIDs);
        expect(vocabularyAnswers[0]?.wordIDs?.length).toBe(answerWords.length);
        expect(vocabularyAnswers[0]?.wordIDs?.every((id) => answerWordById[id])).toBe(true);
        // The exercise keeps its questions and now accepts spoken and drawn
        // answers as well as typed ones.
        expect(aiExercises.some((node) =>
          node.ids?.length &&
          ["text", "audio", "drawing"].every((mode) => node.allowedInput?.includes(mode)),
        )).toBe(true);
        // Let the last edits reach the server before publishing.
        await demo.offCamera(async () => {
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          await page.waitForTimeout(1500);
        }, { keepMs: 0 });
        const published = page.waitForResponse((response) =>
          response.url().includes("appsync-api") &&
          /\bpublishUnit\s*\(/.test(response.request().postDataJSON()?.query || ""),
          { timeout: 120_000 },
        );
        await demo.click(page.getByRole("combobox", { name: /^Status\b/ }), { label: "Status" });
        await demo.click(page.getByRole("option", { name: "Published", exact: true }));
        const publishBody = await (await demo.offCamera(() => published, { keepMs: 1500 })).json();
        expect(publishBody.errors).toBeUndefined();
        const publishResult = typeof publishBody.data?.publishUnit === "string"
          ? JSON.parse(publishBody.data.publishUnit) : publishBody.data?.publishUnit;
        expect(publishResult?.success).toBe(true);
        await expect(page.getByRole("combobox", { name: /^Status\b/ })).toHaveText(/Published/);
        await demo.beat(2500);

        await demo.chapter("Create a class assignment", "Open the published lesson now for Biology 101");
        await demo.click(page.locator('[data-tour="assignments-tab"]'), { label: "Assignments tab" });
        await expect.poll(drawerWidth).toBeGreaterThanOrEqual(300);
        await demo.beat(800);
        const openDate = await page.evaluate(() => {
          // Open the lesson an hour ago so it is immediately available. The
          // assignment's end is anchored to the end of whichever day is picked,
          // so an hour ago must not fall into yesterday: just after midnight
          // that would set a deadline that has already passed.
          const now = new Date();
          const date = new Date(now.getTime() - 60 * 60_000);
          if (date.getDate() !== now.getDate()) {
            // Clamp to the start of today, not of the day an hour ago.
            date.setTime(now.getTime());
            date.setHours(0, 0, 0, 0);
          }
          const pad = (value: number) => String(value).padStart(2, "0");
          return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
        });
        const openField = page.locator('[data-tour="due-date-picker"] input');
        await demo.click(openField, { label: "Opens" });
        await openField.fill(openDate);
        await demo.beat(500);
        const section = page.getByRole("combobox", { name: "Section", exact: true });
        await demo.type(section, "Biology 101");
        await demo.click(page.getByRole("option", { name: /Biology 101 - Period 3/ }));
        await expect(page.getByText("Assignment Preview", { exact: true })).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Assign Button", exact: true }),
        ).toBeVisible();
        const assignmentCreated = page.waitForResponse((response) =>
          response.url().includes("appsync-api") &&
          /\bcreateAssignment\s*\(/.test(response.request().postDataJSON()?.query || "") &&
          response.request().postDataJSON()?.variables?.input?.unitID === createdUnit?.id,
          { timeout: 60_000 },
        );
        await demo.click(page.getByRole("button", { name: "Assign Button", exact: true }), { label: "Assign" });
        const assignmentResponse = await demo.offCamera(() => assignmentCreated, { keepMs: 1500 });
        const assignmentInput = assignmentResponse.request().postDataJSON().variables.input;
        expect(new Date(assignmentInput.availableFrom).getTime()).toBeLessThanOrEqual(Date.now());
        expect(new Date(assignmentInput.availableUntil).getTime()).toBeGreaterThan(Date.now());
        const assignmentBody = await assignmentResponse.json();
        expect(assignmentBody.errors).toBeUndefined();
        expect(assignmentBody.data?.createAssignment?.id).toBeTruthy();
        if (!createdUnit) throw new Error("Created unit was not tracked");
        if (!selectedAIQuestion) throw new Error("AI-graded question was not captured");
        if (!selectedCustomQuestion) throw new Error("Custom question was not captured");
        saveInstructorLesson({
          unitId: createdUnit.id,
          assignmentId: assignmentBody.data.createAssignment.id,
          sectionId: assignmentBody.data.createAssignment.sectionID,
          aiQuestionPrompt: selectedAIQuestion.prompt,
          aiQuestionAnswer: selectedAIQuestion.answer,
          customQuestionPrompt: selectedCustomQuestion.prompt,
          customQuestionAnswer: selectedCustomQuestion.answer,
          answerWordById,
        });
        await expect(page.getByRole("alert").filter({ hasText: /Assignment Success|Assignment created successfully/ })).toBeVisible();
        await demo.beat(4000);
      },
    );
  } catch (error) {
    if (createdUnit) {
      try {
        await recycleFailedDemoUnit(request, createdUnit);
        console.log(`Recycled failed demo unit ${createdUnit.id}`);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `Instructor demo failed; unit ${createdUnit.id} could not be recycled`,
        );
      }
    }
    throw error;
  }
});
