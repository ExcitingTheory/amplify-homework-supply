# Demo recordings

Scripted Playwright walkthroughs that record product videos to
`test-results/demos/<framing>/<theme>/`. They are not assertions-first tests: each `*.demo.ts`
drives the app the way a person would while `demoKit.ts` records it.

## Run

Prerequisites: the dev server (`npm run dev`), a deployed and seeded sandbox
(`npx ampx sandbox`, then `npm run sandbox:seed`), `.env.test`, and `ffmpeg`
with libx264 on your `PATH`.

```bash
set -a; . ./.env.test; set +a
npx playwright test --config=test/e2e/demos/playwright.demo.config.ts                # everything
npx playwright test --config=test/e2e/demos/playwright.demo.config.ts --grep "Demo 3" # one video
node test/e2e/demos/cutFeatureClips.mjs   # feature clips 2, 5, 6, 11 from demos 1 and 2
```

### Matching light and dark suites

`DEMO_THEME=light` (default) or `DEMO_THEME=dark` selects both the browser
color preference and the app's saved MUI mode before navigation. Other values
fail immediately. Videos, timelines, failure captures, Playwright output and
the instructor-to-learner handoff are isolated under the theme directory.
`DEMO_OUTPUT_ROOT` optionally changes their parent directory. `DEMO_FRAMING`
selects `desktop` (1920x1080, default) or `mobile` (430x932); invalid values fail
immediately. The CommonJS recording settings work with both Playwright's
transformed TypeScript helpers and the native ESM suite runner.

After the workbook fixes have been deployed, run against the shared demo:

```bash
BASE_URL=https://demo.homework.supply DEMO_THEME=light node --env-file=.env.test test/e2e/demos/recordSuite.mjs --list
BASE_URL=https://demo.homework.supply DEMO_THEME=light node --env-file=.env.test test/e2e/demos/recordSuite.mjs
# Retire the light run's assigned lesson before creating the dark run's lesson.
BASE_URL=https://demo.homework.supply DEMO_THEME=dark node --env-file=.env.test test/e2e/demos/recordSuite.mjs
```

The runner preserves the dependency order below, stops on a failed stage, and
cuts derived feature clips only after every recording passes. `--list` performs
discovery only: it does not open browsers or change demo data. Other Playwright
flags, such as `--headed`, are forwarded to each stage.

These are real backend writes and AI calls: obtain permission before running
on a shared environment. Do not deploy, reseed, or use a sandbox-targeted
retirement script against the live demo. Retire only the lesson identified by
the selected theme's `instructor-lesson.json`, using the matching environment.
The runner does not retire lessons automatically.

For a mobile learner take, run demos 1 and 2 with `DEMO_FRAMING=mobile` and
the same theme so they share that framing's instructor handoff. The full suite
is desktop-only: side-by-side coauthoring explicitly rejects mobile framing.
Mobile sign-in checks the attached user control, which the responsive header
may hide.

All source browsers use the selected viewport at device scale 1. The coauthoring recording
uses two full-width browsers, scaled to fit side by side and letterboxed in the
1920x1080 output, rather than switching either browser to a narrow layout.
Timelines include the requested theme and source viewport for verification;
also visually check the rendered theme, including the drawing editor.

Run one recording at a time: two runs at once share the frame folder.
`test-results/demos/run.sh "<grep>" <log>` does that with a lock, and the
`chain*.sh` scripts beside it are the full sequences used.

**After reseeding, delete `test-results/demos/.auth/`.** Sign-ins are saved
there between runs, and a saved ID token still lists the old sections'
groups, so learners' dashboards come up without their classes.

Order matters for the learner videos, because they use the lesson demo 1
assigns: **demo 1 → v09, v10, v14 → demo 2**. Demo 1 gives the AI-graded
exercise its chloroplast question on purpose: demo 2 answers it out loud with
`test/mocks/biology-spoken-answer.wav`, which explains chloroplasts, and
sketches sunlight reaching a plant. Demo 1 makes a new lesson each time,
so before recording it again, retire the last one (remove its assignment and
move the unit to the recycle bin; `instructor-lesson.json` names it, and
`npx tsx test-results/diag4/retire-lesson.mts` does both), or learners see two
"Cell Biology and Photosynthesis" cards. The others leave the
seeded data as they found it (v03 undoes its insert, v07 removes the
assignment it makes, v01/v04/v08 recycle their units), so they can run any
time.

The Thoth Tarot course that the seed used to create for Maria and Emma was
removed from the sandbox on Nov 28, and the seed no longer creates it unless
`SEED_THOTH_MODE` asks for it (`npm run sandbox:seed:thoth`). Videos recorded
after that show no tarot content without any hiding, so the old
`thoth-visibility.sh` / `record-hidden.sh` step is no longer needed.

| File | Video | Signed in as | Status (Nov 28) |
| --- | --- | --- | --- |
| `01-instructor.demo.ts` | Instructor builds a lesson (writes `instructor-lesson.json` for demo 2) | Maria (instructor1) | Recorded |
| `02-learner-ai-grading.demo.ts` | Learner completes the AI-graded lesson from demo 1 | Emma (student1) | Recorded |
| `03-admin-tour.demo.ts` | Admin tours the platform tools | admin | Recorded |
| `v01-ghost-text.demo.ts` | Ghost text in the editor | Maria | Recorded |
| `v03-sage.demo.ts` | Sage writes a quiz; Insert puts it at the end of the lesson | Maria | Recorded |
| `v04-coauthoring.demo.ts` | Two teachers co-authoring, side by side | Maria + James | Recorded |
| `v07-scheduling.demo.ts` | Scheduling Japanese Numbers (seeded, assigned to no class) for one student of Japanese 101 | Maria | Recorded |
| `v08-community-fork.demo.ts` | Forking Maria's Photosynthesis lesson from the community | James (instructor2) | Recorded |
| `v09-learner-dashboard.demo.ts` | One-click sign-in and the learner dashboard | Emma | Recorded |
| `v10-kai-tutor.demo.ts` | Asking Kai, the AI tutor | Emma | Recorded |
| `v12-xp-badges.demo.ts` | Level, XP history and badges | Emma | Recorded |
| `v13-game-layer.demo.ts` | Squad, Japanese 101 skill tree, boss battle | Emma | Recorded |
| `v14-offline.demo.ts` | Save demo 1's lesson offline, answer one prompt, lose the connection, answer the next, synced when back | Aiko (student3) | Recorded |

The probes and scratch runs used while recording (`zz-*.demo.ts`) are kept
in `test-results/probes/` with a `.bak` suffix, so Playwright does not pick
them up; rename one back into this folder to run it.

Demo 2 as delivered had 6.7 s of lesson loading trimmed out after recording
(its timeline was shifted to match); the script now keeps that wait off camera
itself.

The `v` numbers follow the "Feature Video Scripts" doc. Videos 2, 5, 6 and 11
are cut from demos 1 and 2 by chapter (`cutFeatureClips.mjs`), with v11b, the
spoken answer, as a second clip for video 11.

## What keeps the videos smooth

- **One pointer, always on screen.** `demoCursor.ts` draws a pointer that the
  page animates itself, one step per display frame, along a gently curved path
  with a minimum-jerk speed profile. Real mouse events follow the same path so
  hover states still happen. Playwright's own action overlay (a pointer that
  pops in for each action, plus code captions) is not used.
- **One click per action.** Every click, check, drag and hover goes through
  `demo.click()` and friends. They ease the target into view, wait for it to
  stop moving, glide to it, rest briefly and press once. Do not call
  `locator.click()`, `scrollIntoViewIfNeeded()`, `dragTo()` or `page.mouse`
  directly in a demo: they jump.
- **Eased scrolling.** `demo.reveal()` frames the active panel, even if it is
  already visible but off-center. Call it on the whole question before input
  and after feedback expands, not just its score or Submit button. Pointer
  actions scroll only when needed so clicking does not repeatedly recenter
  tiny controls. Oversized panels align at their top rather than being cropped
  to simulate a zoom. Any scroll that jumps by itself is logged as a warning.
- **Natural typing.** Uneven keystroke timing with pauses after punctuation.
  The pointer hides while typing, as macOS does.
- **Waits are cut, not shown.** `demo.offCamera()` keeps the first moments of
  a slow wait (AI grading, PDF analysis, page loads) and cuts the rest.
- **Frames keep their real timing.** `demoCapture.ts` saves every screencast
  frame with its timestamp and encodes H.264 at a constant 30 fps. Chromium
  delivers these pages at a steady 30 fps at 1080p, so every frame is distinct.
  Playwright's built-in recorder is 25 fps, 1 Mbit/s VP8.
- The Next.js dev badge is hidden while recording.

## Review

Each video gets a `.timeline.json` beside it: chapter times, every click with
its label and position, cuts, scroll-jump warnings and frame pacing during
motion. Check the click list for anything unexpected before using a take.

Env switches: `DEMO_PACE=1.5` (slower), `DEMO_FPS=60`, `DEMO_CRF=16`,
`DEMO_KEEP_FRAMES=1`, `DEMO_RECORD_LOGIN=1`.
