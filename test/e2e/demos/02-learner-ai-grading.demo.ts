/**
 * Demo video 2: Learner completes an AI-graded exercise.
 *
 * Storyline: open the newly authored instructor workbook -> complete vocabulary
 * and custom-answer practice -> explore the AI exercise -> finish the quiz.
 *
 * Requires a successful instructor recording and its instructor-lesson.json
 * handoff, Biology 101 enrollment, and a working grading backend.
 * Never falls back to a seeded workbook.
 *
 * Every pointer action goes through the demo kit, so the pointer glides and
 * clicks once; waits for grading are trimmed out of the video.
 *
 * Output: test-results/demos/02-learner-ai-graded-exercise.mp4
 */

import { test, expect, type Locator } from "@playwright/test";
import { STUDENT_1 } from "../journeys/helpers";
import { recordDemo } from "./demoKit";
import { loadInstructorLesson, studentDefinitionFor } from "./instructorLesson";

test("Demo 2: Learner completes an AI-graded exercise", async ({ browser }) => {
  const lesson = loadInstructorLesson();
  await recordDemo(
    browser,
    {
      name: "02-learner-ai-graded-exercise",
      user: STUDENT_1,
      startPath: "/",
    },
    async (page, demo) => {
      page.on("console", (message) => {
        const text = message.text();
        if (
          (message.type() === "error" || message.type() === "warning") &&
          /UnitContext|UserSubmission|AudioWaveformPlayer|CustomAIComponent|Transcribe URL Error/i.test(
            text,
          )
        ) {
          const summary = text
            .split(/\r?\n/, 1)[0]
            .replace(/https?:\/\/\S+/g, "[URL]")
            .replace(/private\/[^\s/]+/g, "private/[identity]");
          console.log(`[demo browser error] ${summary}`);
        }
      });

      // The dashboard shows the next lesson once Emma's grades load; until
      // then an earlier, already finished lesson can sit in its place. Wait
      // for the new lesson's card off camera before the take starts.
      const card = page.getByRole("article", { name: /^Cell Biology and Photosynthesis/ }).first();
      await demo.offCamera(
        () => card.waitFor({ state: "visible", timeout: 45_000 }).catch(() => {}),
        { keepMs: 0 },
      );

      await demo.chapter(
        "Learner: AI-graded homework",
        "Answer in your own words and get instant, personalised feedback",
      );

      // Open the lesson from its card on the dashboard, the way a learner
      // would; fall back to its address if the card is not shown.
      if (await card.isVisible().catch(() => false)) {
        await demo.hover(card, { dwellMs: 900 });
        // The card's Start link (it also has Save offline, Practice and others).
        const open = card.getByRole("link", { name: /^(Start|Review|Continue|Resume)$/ }).first();
        await demo.click(open, { label: "Open the lesson" });
        // Keep the lesson loading off camera: until the unit arrives the page
        // is blank under an "Untitled Unit" header.
        await demo.offCamera(async () => {
          await page.waitForURL(/\/workbook\//, { timeout: 60_000 });
          await expect(
            page.getByRole("button", { name: /^start$/i })
              .or(page.getByRole("button", { name: /try again/i }))
              .or(page.locator('[data-testid="custom-ai-input"]'))
              .first(),
          ).toBeVisible({ timeout: 90_000 });
          await expect(page.getByText("Untitled Unit", { exact: true })).toHaveCount(0, { timeout: 30_000 });
        }, { keepMs: 300 });
      } else {
        await demo.offCamera(() => demo.goto(`/workbook/${lesson.unitId}`), { keepMs: 0 });
      }
      await page.waitForURL(/\/workbook\//, { timeout: 20_000 });
      expect(new URL(page.url()).pathname).toBe(`/workbook/${lesson.unitId}`);

      // 2. Timer gate / previous results from earlier takes
      // "Start recording" in the audio answer mode also begins with "start".
      const startButton = page.getByRole("button", { name: /^start$/i });
      const tryAgain = page.getByRole("button", { name: /try again/i });
      const inputs = page.locator('[data-testid="custom-ai-input"]');
      await expect(
        startButton.or(tryAgain).or(inputs.first()).first(),
      ).toBeVisible({ timeout: 60_000 });
      if (await startButton.isVisible()) {
        await demo.beat(1000);
        await demo.click(startButton);
        await expect(tryAgain.or(inputs.first()).first()).toBeVisible({
          timeout: 60_000,
        });
      }
      if (await tryAgain.isVisible()) {
        await demo.click(tryAgain);
      }

      await expect(page.locator('[data-tour="workbook"]')).toBeVisible({
        timeout: 20_000,
      });
      await expect(inputs.first()).toBeVisible({ timeout: 20_000 });
      await demo.beat(2500);

      await demo.chapter(
        "Match words and meanings",
        "Practise the lesson vocabulary with guided matching",
      );
      const meaningBlocks = page.locator('[data-block-type="meaning-association"]');
      // Drag each card onto its meaning in every mode the instructor left on.
      const matchEveryMode = async (meaning: Locator, expectedModes: string[]) => {
        await demo.reveal(meaning, { block: "start" });
        const progress = meaning.getByRole("progressbar", { name: /^Progress:/ });
        const tabs = meaning.getByRole("tab");
        await expect(tabs).toHaveCount(expectedModes.length);
        for (const mode of expectedModes) {
          const tab = meaning.getByRole("tab", { name: new RegExp(`^${mode}`) });
          if (await tab.getAttribute("aria-selected") !== "true") await demo.click(tab);
          await expect(tab).toHaveAttribute("aria-selected", "true");
          for (let index = 0; index < 2; index++) {
            const target = meaning.locator(
              mode === "Learn"
                ? '[data-testid="drop-target-learn"][data-is-matched="false"]:visible'
                : '[data-testid="drop-target"]:visible',
            ).first();
            await expect(target).toBeVisible();
            const wordId = await target.getAttribute("data-word-id");
            if (!wordId) throw new Error(`Missing target word ID in ${mode} mode`);
            const card = meaning.locator(
              `[data-testid="drag-box"][data-word-id=${JSON.stringify(wordId)}]:visible`,
            );
            await expect(card).toBeVisible();
            const previousProgress = Number(await progress.getAttribute("aria-valuenow"));
            await demo.drag(card, target);
            await expect.poll(async () =>
              Number(await progress.getAttribute("aria-valuenow")),
            ).toBeGreaterThan(previousProgress);
            await demo.beat(1000);
          }
        }
        await expect(progress).toHaveAttribute("aria-valuenow", "100");
      };
      await expect(meaningBlocks).toHaveCount(2);
      await matchEveryMode(meaningBlocks.first(), ["Learn", "Easy"]);

      await demo.chapter(
        "Answer vocabulary questions",
        "Define each cell structure in your own words",
      );
      const vocabularyAnswer = page.locator('[data-block-type="answer"]').first();
      // The block shows each word and asks for its definition.
      await expect(vocabularyAnswer).toContainText(/define the following word/i);
      const vocabularyInputs = vocabularyAnswer.getByTestId("answer-input");
      await expect(vocabularyInputs).toHaveCount(Object.keys(lesson.answerWordById).length);
      for (let index = 0; index < await vocabularyInputs.count(); index++) {
        const input = vocabularyInputs.nth(index);
        const wordId = await input.getAttribute("data-word-id");
        const word = wordId && lesson.answerWordById[wordId];
        if (!word) throw new Error(`No recorded vocabulary word for ${wordId}`);
        const answer = studentDefinitionFor(word);
        const panel = input.locator("xpath=ancestor::li[1]");
        await demo.reveal(panel);
        await demo.type(input, answer);
        await demo.click(panel.getByRole("button", { name: /^Submit/i }));
        await demo.offCamera(
          () => expect(input).toHaveAttribute("contenteditable", "false", { timeout: 90_000 }),
          { keepMs: 2000 },
        );
        await demo.reveal(panel);
        await demo.beat(1500);
      }

      await demo.chapter(
        "Answer a custom question",
        "Explain another idea from the reading",
      );
      const customInput = page.getByTestId("custom-answer-input").first();
      const customPanel = customInput.locator("xpath=ancestor::li[1]");
      await expect(customPanel).toContainText(lesson.customQuestionPrompt);
      await demo.reveal(customPanel);
      await demo.type(customInput, lesson.customQuestionAnswer);
      await demo.click(customPanel.getByRole("button", { name: /^Submit/i }));
      await demo.offCamera(
        () => expect(customInput).toHaveAttribute("contenteditable", "false", { timeout: 90_000 }),
        { keepMs: 2000 },
      );
      await demo.reveal(customPanel);
      await demo.beat(2000);

      // Keep the quiz until last: completing every block closes the workbook.
      await demo.chapter(
        "Answer out loud",
        "Answer the new cell-structure question in your own words",
      );
      await page.context().grantPermissions(["microphone"]);
      // The instructor allowed audio and drawing as well as typing, so the
      // learner picks how to answer from the exercise's own mode switch.
      const aiExercise = page.locator('[data-block-type="custom-ai"]').first();
      await demo.reveal(aiExercise, { block: "start" });
      const chooseMode = async (mode: "text" | "audio" | "drawing") => {
        const toggle = aiExercise.getByRole("button", { name: mode, exact: true }).first();
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await demo.click(toggle);
        await expect(toggle).toHaveAttribute("aria-pressed", "true");
        await demo.beat(1500);
      };
      await chooseMode("audio");
      // Recording shows as separate Start and Stop controls, with Stop
      // disabled until a recording is running.
      const recordButton = aiExercise
        .getByRole("button", { name: "Start recording", exact: true })
        .first();
      await expect(recordButton).toBeVisible({ timeout: 30_000 });
      const audioPanel = recordButton.locator("xpath=ancestor::li[1]");
      await demo.reveal(audioPanel);
      await demo.click(recordButton);
      const stopButton = aiExercise
        .getByRole("button", { name: "Stop recording", exact: true })
        .first();
      await expect(stopButton).toBeEnabled({ timeout: 15_000 });
      // The spoken answer runs about fifteen seconds; show the start of the
      // recording and cut the middle.
      await demo.offCamera(() => page.waitForTimeout(12_000), { keepMs: 4000 });
      await demo.beat(1500);
      await demo.click(stopButton);
      // A finished recording is uploaded and graded by the same AI route the
      // typed answers use; it submits itself, with no Submit to press. The
      // grade comes back from the submitAnswer Server Action as an RSC
      // stream, not JSON, so the check is the score the learner sees.
      const spokenScore = aiExercise.getByText(/Score:\s*\d+\/100/).first();
      await demo.offCamera(() => expect(spokenScore).toBeVisible({ timeout: 120_000 }), { keepMs: 2500 });
      await expect(
        aiExercise.getByText(/error occurred while grading/i),
        "AI grading backend failed; check OPENAI_API_KEY and server logs",
      ).toHaveCount(0);
      await demo.reveal(audioPanel);
      await demo.beat(3500);


      await demo.chapter("Draw an explanation", "Switch to drawing and sketch sunlight reaching a plant");
      await chooseMode("drawing");
      // The drawing editor is mounted only when the pointer reaches the
      // placeholder, and a panel that already holds a submitted sketch never
      // swaps it in (SketchPad returns early when imageData is set). So the
      // panel to draw in is the one still offering the hover prompt.
      const hintText = "Hover to start drawing";
      const questionPanels = aiExercise.locator("li");
      await expect(questionPanels.getByText(hintText, { exact: true }).first())
        .toBeVisible({ timeout: 60_000 });
      // Hold the panel by position, not by the prompt inside it: the prompt is
      // removed the moment the editor mounts, which would otherwise re-resolve
      // this to the other question's panel.
      let drawingIndex = -1;
      for (let index = 0; index < (await questionPanels.count()); index++) {
        if (await questionPanels.nth(index).getByText(hintText, { exact: true }).count()) {
          drawingIndex = index;
          break;
        }
      }
      expect(drawingIndex, "no question is offering the drawing prompt").toBeGreaterThanOrEqual(0);
      const drawingPanel = questionPanels.nth(drawingIndex);
      await demo.reveal(drawingPanel);
      const drawingHint = drawingPanel.getByText(hintText, { exact: true });
      // Excalidraw stacks a static and an interactive canvas; only the
      // interactive one takes pointer input, and it appears once mounted.
      const canvas = drawingPanel.locator("canvas.interactive").first();
      // Mounting is driven by the pointer arriving, and the editor is loaded
      // lazily. Glide onto the placeholder once and rest there; only if the
      // editor has not appeared does the pointer drift a little within it.
      await demo.hover(drawingHint, { dwellMs: 400 });
      for (let attempt = 0; attempt < 12 && !(await canvas.isVisible()); attempt++) {
        await canvas.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
        if (await canvas.isVisible()) break;
        const area = await drawingPanel.boundingBox();
        if (area) {
          await demo.moveTo(area.x + area.width * (0.4 + 0.2 * (attempt % 2)), area.y + area.height * 0.55);
        }
      }
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      await demo.beat(600);
      // Points are fractions of the canvas, so the sketch fits whatever size
      // the block gives it rather than assuming fixed pixels.
      const stroke = (points: number[][]) =>
        demo.stroke(canvas, points.map(([x, y]) => [x, y] as [number, number]));
      // A stem, two leaves, a sun and a ray reaching the plant.
      await stroke([[0.5, 0.85], [0.5, 0.6], [0.5, 0.4], [0.5, 0.25]]);
      await stroke([[0.5, 0.58], [0.38, 0.46], [0.32, 0.48], [0.37, 0.57], [0.5, 0.58]]);
      await stroke([[0.5, 0.47], [0.62, 0.35], [0.69, 0.37], [0.63, 0.46], [0.5, 0.47]]);
      const sun = Array.from({ length: 25 }, (_, index) => {
        const angle = (index * Math.PI) / 12;
        return [0.18 + 0.09 * Math.cos(angle), 0.22 + 0.13 * Math.sin(angle)];
      });
      await stroke(sun);
      await stroke([[0.28, 0.3], [0.45, 0.42]]);
      await demo.beat(2500);
      // Moving off the canvas is what arms the submission: the editor collapses
      // back to the sketch and starts the countdown, and only then does the
      // panel re-render with Submit enabled. Clicking it just skips the wait.
      const panelBox = await drawingPanel.boundingBox();
      if (!panelBox) throw new Error("Drawing panel has no bounds");
      await demo.moveTo(panelBox.x + panelBox.width / 2, panelBox.y + panelBox.height + 40);
      const drawingSubmit = drawingPanel.getByRole("button", { name: /^Submit/i });
      await expect(drawingSubmit).toBeEnabled({ timeout: 30_000 });
      await demo.click(drawingSubmit);
      await demo.offCamera(
        () => expect(drawingPanel.getByRole("img", { name: /sketch/i })).toBeVisible({ timeout: 90_000 }),
        { keepMs: 2000 },
      );
      await demo.reveal(drawingPanel);
      await demo.beat(5000);

      // 4. Answer anything still open by typing, and let the AI grade it.
      // Anchor on the question's <li>: inputs lose contenteditable once graded.
      await chooseMode("text");
      const panels = page.locator("li").filter({ has: inputs });
      const questionCount = await panels.count();
      for (let i = 0; i < questionCount; i++) {
        const prompt = await panels.first().locator("strong").locator("..").innerText();
        // Grading adds further list items repeating the prompt, so the panel
        // holding the answer input is the one to work in.
        const panel = page
          .locator("li")
          .filter({ has: page.getByText(prompt, { exact: true }) })
          .filter({ has: page.locator('[data-testid="custom-ai-input"]') })
          .first();
        // Other answer blocks share the input test id but are not AI-graded, so
        // only answer the ones offering a Submit.
        const submit = panel.getByRole("button", { name: /submit/i, disabled: false }).first();
        if ((await submit.count()) === 0) continue;
        const input = panel.locator('[data-testid="custom-ai-input"]').first();
        await demo.type(input, lesson.aiQuestionAnswer);
        await demo.beat(1000);

        await demo.click(submit);

        await expect(panel.getByText(/AI is grading/i)).toBeVisible({
          timeout: 10_000,
        });
        await demo.beat(1500);
        // The score is rendered in the question's result item, not the input one.
        const graded = page
          .locator("li")
          .filter({ has: page.getByText(prompt, { exact: true }) })
          .filter({ hasText: /Score:\s*\d+\/100/ })
          .first();
        await demo.offCamera(() => expect(graded).toBeVisible({ timeout: 90_000 }), { keepMs: 1500 });
        // The grader reports this message when the model call fails
        await expect(
          graded.getByText(/error occurred while grading/i),
          "AI grading backend failed; check OPENAI_API_KEY and server logs",
        ).toHaveCount(0);
        await demo.reveal(graded);
        await demo.rest();
        await demo.beat(4500); // time to read the feedback
      }


      await demo.chapter(
        "Knowledge check",
        "Match the same words again in Hard mode, without the cues",
      );
      await matchEveryMode(meaningBlocks.last(), ["Hard"]);
      await demo.beat(1500);

      await demo.chapter("Complete the quiz", "Choose the cell membrane's structure");
      const quiz = page.locator('[data-tour="quiz-block"]').first();
      await demo.reveal(quiz);
      await demo.check(quiz.getByRole("checkbox", { name: "Phospholipid bilayer" }));
      const results = page.locator('[data-tour="results"]');
      await demo.offCamera(() => expect(results).toBeVisible({ timeout: 90_000 }), { keepMs: 2000 });
      await demo.reveal(results, { block: "start" });
      await demo.beat(3500);
    },
  );
});
