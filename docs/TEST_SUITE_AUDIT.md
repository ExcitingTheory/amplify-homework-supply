# Test Suite Audit and Cleanup Plan

> Audited: 2026-11-14
> Scope: unit (Vitest), Storybook stories and browser tests, integration, performance, Playwright E2E, collaboration E2E, and journeys.
> Method: static review of test inventory, runner configuration, CI wiring, and representative assertions. **No suites were executed** (`npm` was unavailable in the audit environment), so nothing here is a pass/fail verdict.
>
> For an earlier, Playwright-only per-test analysis, see [TEST_AUDIT.md](./TEST_AUDIT.md) (2026-08-05). Re-verify its claims against current specs before acting on them.

## Inventory

| Layer | Location | Count | Runner |
| --- | --- | --- | --- |
| Unit | `test/**`, `src/**`, `amplify/functions/**` (`.test.ts`/`.test.tsx` only) | 304 files | `npm run test:unit` |
| Legacy JS tests | `src/**/*.test.js(x)`, `.storybook/__tests__` | 21 files | Not matched by any Vitest project |
| Integration | `test/integration/` | 13 files | `npm run test:integration` |
| Performance | `test/performance/` | 3 files | `npm run test:performance*` (see issue 1.1) |
| Storybook stories | `src/**`, `.storybook/components/**` | 255 files (242 contain `play:`) | `npm run test:storybook` / `storybook:run` |
| Storybook support tests | `test/storybook/*.test.ts(x)` | 4 files | Unit project (smoke test excluded) |
| Storybook onboarding E2E | `test/storybook/e2e/` | 4 specs | No configured runner (see issue 1.5) |
| E2E (single user) | `test/e2e/` | 10 specs | `npm run e2e` |
| Journeys | `test/e2e/journeys/` | 11 specs | `npm run journeys` |
| Collaboration E2E | `test/e2e-collaboration/` | 8 specs | Root [playwright.config.ts](../playwright.config.ts) |

Note: [test/e2e/playwright.config.ts](../test/e2e/playwright.config.ts) uses `testDir: "."`, so `npm run e2e` also collects `journeys/` specs under the shorter E2E timeouts and parallel workers.

## 1. Discovery and wiring defects

### 1.1 Performance scripts select a project that excludes them

`test:performance*` scripts run `vitest --project=unit test/performance/...` ([package.json](../package.json#L75)), but the unit project excludes `test/performance/**` ([vitest.config.ts](../vitest.config.ts#L55)). These three files are not run by any configured command.

**Fix:** add a `performance` Vitest project that includes `test/performance/**`, and point the scripts at it. Otherwise, delete the scripts and files.

### 1.2 Collaborative E2E scripts point at the wrong config and project

`e2e:collaborative` and `e2e:collaborative:headed` pass `--config=test/e2e/playwright.config.ts --project=collaborative` ([package.json](../package.json#L84)). That config only defines `chromium`, and it does not include `test/e2e-collaboration/`. The collaboration specs live under the root [playwright.config.ts](../playwright.config.ts#L17).

**Fix:** change both scripts to `--config=playwright.config.ts` (drop `--project=collaborative`), or move the collaboration config next to its specs and update the scripts.

### 1.3 Legacy `.test.js` / `.test.jsx` files are not run

The unit project only includes `.test.ts` and `.test.tsx` ([vitest.config.ts](../vitest.config.ts#L39)). Several JS files have TS counterparts:

| JS file | TS counterpart | Notes |
| --- | --- | --- |
| `src/utils/__tests__/assignmentTiming.test.js` | `assignmentTiming.test.ts` | JS is a strict subset; delete |
| `src/utils/__tests__/practiceDrillReview.test.js` | `practiceDrillReview.test.ts` | Compare, merge unique cases, delete JS |
| `src/utils/__tests__/settingsValidation.test.js` | `settingsValidation.test.ts` | Compare, merge, delete JS |
| `src/components/Editor3/components/__tests__/FrequencyRingVisualizer.test.js` | `FrequencyRingVisualizer.test.ts` | Compare, merge, delete JS |
| `src/components/RecordingStudio3/__tests__/RecordingStudio3.a11y.test.jsx` | `RecordingStudio3.a11y.test.tsx` | Compare, merge, delete JS |
| `src/utils/__tests__/fileUploadUtils.test.js` | `test/unit/fileUploadUtils.test.ts` | Compare, merge, delete JS |
| `src/utils/__tests__/userSubmissionStorage.test.js` | `test/unit/userSubmissionStorage.test.ts` | Compare, merge, delete JS |

The remaining JS-only tests should be converted to `.test.ts(x)` if they still match current code, or deleted if stale. These include `.storybook/__tests__/model-verification.test.js`, which checks a `DataStore` mock, and the waveform, preview, hex, PII, moderation, tab-state, vector-store, and ChatSidebar tests.

Also remove stray non-test artifacts: `src/hooks/useYjsUnit.test.simple.ts` and `src/hooks/useYjsUnit.test.ts.backup`.

### 1.4 Page stories are excluded from Storybook browser tests

The Storybook Vitest project excludes `src/stories/pages-*.stories.tsx` (8 files) for a `qrcode`/`pngjs` browser issue ([vitest.config.ts](../vitest.config.ts#L143)). However, [.storybook/main.ts](../.storybook/main.ts#L19) still serves them, so these page-level stories render in Storybook but never run under test.

**Fix:** resolve the `qrcode` browser import (mock it via a Storybook alias, as with `canvas`) and remove the exclusion.

### 1.5 Storybook onboarding E2E specs have no runner

`test/storybook/e2e/*.spec.ts` (instructor, learner, translator tours, onboarding modes) are outside every Playwright `testDir`, and no script or workflow runs them.

**Fix:** add a Playwright config under `test/storybook/e2e/` with `baseURL: http://localhost:6006` and a `storybook:e2e` script. Before relying on these specs, address the veracity issues already documented in [TEST_AUDIT.md](./TEST_AUDIT.md).

### 1.6 Unused Storybook test-runner config

[.storybook/test-runner.ts](../.storybook/test-runner.ts) targets `@storybook/test-runner` and `axe-playwright`, but no `test-storybook` script exists. Its `prepare` hook also collects errors that are never asserted.

**Fix:** delete it. Accessibility checks are already available through `@storybook/addon-a11y` annotations loaded in [.storybook/vitest.setup.ts](../.storybook/vitest.setup.ts). To gate on a11y, set `parameters.a11y.test = "error"` in preview instead.

## 2. Tests that pass without proving behavior

### 2.1 Storybook smoke test duplicates the Storybook project and asserts little

[test/storybook/smoke-test-all-stories.test.tsx](../test/storybook/smoke-test-all-stories.test.tsx) is excluded from the unit project; confirm whether any project still collects it. It renders each story via `composeStories` and only asserts non-empty HTML. Its "critical stories", metadata, and deprecated-pattern checks are `expect(true).toBe(true)` with console warnings.

**Fix:** delete it. `@storybook/addon-vitest` already renders every story and runs `play` functions.

### 2.2 Storybook audit hooks are non-strict with broad allowlists

[.storybook/vitest-audit-hooks.ts](../.storybook/vitest-audit-hooks.ts#L21) sets `STRICT_MODE = false` and tolerates up to 20 console errors and 10 HTTP errors per story. `KNOWN_SAFE_PATTERNS` uses substring matches such as `"Storybook"`, `"vitest"`, `"MUI:"`, `"act(...)"`, and `"Cannot read properties of null (reading 'ensure')"`. These can mask real errors.

**Fix:**
1. Run `npm run storybook:run:with-logs` once and record the actual audit output.
2. Fix or explicitly mock the sources of each recurring error.
3. Narrow the allowlist to exact messages with a comment per entry, then set `STRICT_MODE = true`.

### 2.3 Mock validation contains placeholder and conditional assertions

[test/storybook/validate-mocks.test.ts](../test/storybook/validate-mocks.test.ts) has a "coverage summary" test that only logs and asserts `true`. Several validations are wrapped in `if (module.export)`, so a renamed export silently passes.

**Fix:** delete the summary test. Replace the `if` guards with `expect(module.export).toBeDefined()` before validating, and remove the `console.error` dumps (Zod failures already appear in the assertion message if passed as the `expect` message).

### 2.4 Onboarding persona test passes for missing data-tour targets

[test/storybook/onboarding-personas.test.ts](../test/storybook/onboarding-personas.test.ts) passes `KNOWN_FUTURE_DATA_TOUR` entries with `expect(true).toBe(true)`.

**Fix:** use `it.skip` / `it.todo` for those entries so they are reported as pending rather than passing. The many per-task structural tests (non-empty title, positive time, etc.) can be collapsed into one table-driven test per invariant to reduce noise.

### 2.5 Collaboration E2E skips or passes when the feature is absent

- [collaborative-chat.spec.ts](../test/e2e-collaboration/collaborative-chat.spec.ts#L106) skips every test when the chat button is missing. The `@kai`, typing-indicator, and reaction tests log and pass when the behavior does not appear.
- [group-practice-drill.spec.ts](../test/e2e-collaboration/group-practice-drill.spec.ts#L163) skips when no room code is found. It also uses three cascading selector fallbacks and conditionally asserts presence.

**Fix:** make prerequisites explicit with a `beforeAll` health check (Yjs server, OpenAI configured) that skips with a clear reason. After that, assert the behavior unconditionally. Add a stable `data-testid="room-code"` to the presence bar instead of regex scraping.

### 2.6 Navigation E2E accepts any of several outcomes

[navigation.spec.ts](../test/e2e/navigation.spec.ts#L57) accepts any text matching `/guild|members|XP|create|join/i`. The notifications test accepts "menu **or** URL change", and the skills test accepts "any SVG **or** empty text **or** skill text".

**Fix:** seed deterministic state and assert one specific accessible element per test.

### 2.7 Auth debug spec is a diagnostic, not a test

[auth-debug.spec.ts](../test/e2e/auth-debug.spec.ts) prints cookie names and sizes. Its only assertion (`LastAuthUser` cookie present) is a lower-level duplicate of the sign-in tests in [auth.spec.ts](../test/e2e/auth.spec.ts).

**Fix:** move the `LastAuthUser` assertion into `auth.spec.ts` and delete the debug spec (or move it to `scripts/`).

### 2.8 Wall-clock waits in tests

- [call-response.spec.ts](../test/e2e/call-response.spec.ts) polls with `page.waitForTimeout(100)` in an 80-iteration loop.
- [botObserver.test.ts](../amplify/functions/yjsSync/botObserver.test.ts) and [kaiBotObserver.test.ts](../amplify/functions/yjsSync/kaiBotObserver.test.ts) use `setTimeout(…, 200)` sleeps.

**Fix:** use `expect.poll` / `locator.waitFor` in Playwright, and `vi.useFakeTimers()` or awaitable observer hooks in unit tests.

## 3. Integration and performance

### 3.1 Cleanup failures are swallowed

`safeDelete` in [api.test.ts](../test/integration/api.test.ts#L50) catches all errors and returns `{ data: null, errors: undefined }`. Several "delete" tests assert on its result, so they can pass when the delete silently failed. Cleanup also runs inline after assertions, so it is skipped when an assertion throws.

**Fix:** use a raw delete in tests that verify deletion. Track created IDs and clean up in `afterEach`, logging (not swallowing) failures. Remove the unused `TEST_PASSWORD` constant and commented import.

### 3.2 Benchmark in the integration project

[dicebear-performance.test.ts](../test/integration/dicebear-performance.test.ts) is a host-sensitive wall-clock benchmark with hard thresholds. Several of its tests only `console.log` without asserting.

**Fix:** move it to `test/performance/` (once 1.1 is fixed) or convert it to `vitest bench`. Keep only the determinism assertion (`same seed → same output`) as a unit test.

### 3.3 Integration tests that are actually unit tests

[custom-ai-block.test.tsx](../test/integration/custom-ai-block.test.tsx), [question-editor.test.tsx](../test/integration/question-editor.test.tsx), and [server-actions.test.ts](../test/integration/server-actions.test.ts) appear to use mocks rather than a live backend (verify before moving). However, they only run under `test:integration`, alongside tests that need a live sandbox.

**Fix:** move backend-free files into `test/unit/` so they run in the default unit suite and CI.

## 4. Duplicate coverage

| Topic | Files | Action |
| --- | --- | --- |
| XP calculation | `src/utils/__tests__/xpCalculation.test.ts`, `test/unit/xpCalculation.test.ts` | Keep the `src` version (covers all reasons); merge the `test/unit` mid-level (600 XP) case; delete `test/unit` copy. Replace the per-reason `getXPForAction` tests with one `it.each` table. |
| Offline grade save | `src/offline/__tests__/saveGradeOffline.test.ts`, `test/unit/saveGradeOffline.test.ts` | Compare; keep one canonical file |
| Assignment timing | JS + TS in `src/utils/__tests__/` | See 1.3 |
| Standalone E2E vs. journeys | `test/e2e/{auth,editor,sections,workbook,dictionary,settings}.spec.ts` vs. `test/e2e/journeys/*` | Build a scenario-to-owner table; keep focused regressions in standalone specs and cross-feature flows in journeys; delete assertions duplicated at the same boundary |
| Sections / join code | `test/e2e/sections.spec.ts`, `journey-05`, `e2e-collaboration/section-join-code.spec.ts` | Keep the collaboration spec for multi-user join; keep one single-user create flow |

## 5. CI coverage gaps

The only test-related workflow, [storybook-validation.yml](../.github/workflows/storybook-validation.yml), runs typecheck, story inventory, mock validation, and a Storybook build. It does **not** run:

- `npm run test:unit`
- the Storybook browser project (`npm run storybook:run`)
- any Playwright suite

Its component-prop validation step ends with `|| true`, so it can never fail the build.

**Fix:**
1. Add a `test:unit` job (no backend needed).
2. Add a Storybook browser job (`npx playwright install chromium` + `npm run storybook:run`).
3. Remove `|| true` once `storybook:validate-components` passes locally.
4. Keep integration/E2E as a separate, manually or nightly triggered workflow against a dedicated seeded sandbox.

## Execution order

| # | Task | Section | Risk |
| --- | --- | --- | --- |
| 1 | Fix `test:performance*` and `e2e:collaborative*` scripts | 1.1, 1.2 | Low (needs `package.json` permission) |
| 2 | Delete `smoke-test-all-stories`, `test-runner.ts`, `auth-debug.spec.ts`, backup files | 1.3, 1.6, 2.1, 2.7 | Low |
| 3 | Merge and delete JS/TS and `src`/`test/unit` duplicates | 1.3, 4 | Low |
| 4 | Remove placeholder `expect(true)` and conditional guards | 2.3, 2.4 | Low |
| 5 | Move backend-free integration tests to unit; move DiceBear benchmark | 3.2, 3.3 | Low |
| 6 | Fix `safeDelete` and integration cleanup | 3.1 | Medium (needs sandbox to verify) |
| 7 | Add unit and Storybook browser jobs to CI | 5 | Medium |
| 8 | Run Storybook audit, fix errors, enable `STRICT_MODE` | 2.2 | Medium |
| 9 | Un-exclude page stories (mock `qrcode`) | 1.4 | Medium |
| 10 | Harden collaboration and navigation E2E assertions; replace sleeps | 2.5, 2.6, 2.8 | High (needs running app + seed) |
| 11 | Wire Storybook onboarding E2E and fix tour veracity | 1.5 | High |
| 12 | E2E vs. journeys deduplication map | 4 | Medium |

After each step, run the narrowest affected command (see [AGENTS.md](../AGENTS.md#validation)) and confirm the discovered test count changed as expected.
