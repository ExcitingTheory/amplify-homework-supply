# Test Suite Audit and Status

This report records a static inventory, targeted quality review, duplicate scan, and the test runs performed on the current checkout. It is not a certification that every assertion in every file was manually reviewed: live-backend and browser suites need their configured services, and several source areas remain unaudited at assertion level.

## Summary

- The static scan found **393 `.test.*` / `.spec.*` files** across `test/`, `src/`, `amplify/`, `bench/`, `.github/skills/`, and `.storybook/`.
- The byte-for-byte duplicate scan found **no identical test files**. This does not rule out logical overlap across unit, integration, and journey tests.
- Confirmed no-op coverage and known redundant tests were removed or made explicit skips. A stale XP duplicate was consolidated into the canonical test.
- The default unit suite is **not green** on this checkout. See the run results and the five failing files below.
- Browser E2E and integration behavior remain unverified in this environment.

## Inventory and execution status

| Area | Inventory | Status |
| --- | --- | --- |
| Vitest unit | 326 files collected by the full unit run | Full run: 318 files passed, 3 skipped, 5 failed; 3,869 tests passed, 39 skipped, 12 failed. This run preceded the latest correction to the mock-validation loader. |
| Storybook mock validation | 25 tests in `test/storybook/validate-mocks.test.ts` | Latest focused run: 22 passed, 3 failed because the current grade, word, and question fixtures do not satisfy the schemas they are checked against. |
| Storybook browser project | 246 story files | 1,131 passed and 2 failed. Failures: `Editor Gutter Dark` has a detached 0×0 gutter button instead of 28×28; `Collapsible Scrollable Details` has no PDF canvas and shows “No Preview.” |
| AI grader benchmark package | 6 files | `npm test --prefix bench/ai-grader`: 47 passed. |
| Performance | 3 files | `npm run test:performance`: 12 passed and 18 skipped. Credentialed live-backend tests now require `RUN_LIVE_BACKEND_PERFORMANCE_TESTS=1` in addition to the test password. |
| Integration | 12 files | Not run; these tests perform live Amplify model operations. |
| Single-user E2E and journeys | 21 spec files; Playwright listing found 99 tests. The 11 journey files contain 63 of those tests. | Listed, not executed; the app was unavailable at `localhost:3000`. The E2E config's `testDir: "."` means the regular E2E command also collects journeys. |
| Collaboration E2E | 8 spec files; listing found 13 tests | Not executed. `npm run e2e:collaborative -- --list` fails because the script selects the single-user config and a nonexistent `collaborative` project. |
| Storybook onboarding E2E | 4 spec files; listing found 32 tests | A dedicated `playwright.storybook.config.ts` exists. Not executed because Storybook was unavailable at `localhost:6006`. |
| Legacy JavaScript tests | 16 `.js` / `.jsx` candidates remain | Not discovered by the unit Vitest project's `.test.ts` / `.test.tsx` include patterns. |

### Current unit failures

The full run reported these failures:

- `test/storybook/validate-mocks.test.ts`: six failures at the time of the full run because assertions silently referred to nonexistent mock export names. The loader and export references were corrected afterward. Its focused rerun now finds three real schema/fixture mismatches (grade, word, question).
- `amplify/functions/__tests__/gamification-studentMemory.test.ts`: two failures; one timed out and one received an undefined GraphQL response.
- `src/components/Gamification/__tests__/BossBattleForm.test.tsx`: two submission tests timed out.
- `test/unit/adminSectionSemantic.test.tsx`: expected “Biology 101” but the rendered option was “Introductory Life Science.”
- `amplify/functions/__tests__/searchIndexDelta.test.ts`: its 4,100-item HNSW update/search case exceeded the 180-second unit-test timeout.

The focused validation command after fixing the stale export names was:

```text
npm run test:unit -- test/storybook/validate-mocks.test.ts
Test Files  1 failed (1)
Tests       3 failed | 22 passed (25)
```

The failure is informative: the grade fixture is missing the schema-required `assignmentID`; word fixtures serialize `tags` as a string, use string difficulty, and contain invalid embedding values; question fixtures lack schema-required `type` and `question` fields and have the same `tags`, difficulty, and embedding mismatches. These contracts need an owner decision before changing the schema or the Storybook data.

## Audit changes made

- Removed five undiscovered JS/JSX tests that duplicated or were superseded by TypeScript counterparts.
- Merged unique XP boundary assertions into `src/utils/__tests__/xpCalculation.test.ts` and removed the duplicate XP file.
- Deleted the excluded Storybook smoke test whose assertions were unconditional placeholders.
- Changed known-future onboarding targets from passing placeholders to explicitly skipped cases.
- Removed the performance-file exclusion from `vitest.config.ts`; added an explicit opt-in for performance tests that contact the live backend.
- Strengthened Storybook mock checks to require real exports and data, removed the log-only coverage test, and corrected the dynamic loader to retain named exports.
- Replaced a gamification journey's unconditional `expect(true).toBe(true)` with required assertions. Data-dependent paths in the affected journeys now report explicit skips rather than silently passing.

## Remaining findings

| Finding | Status |
| --- | --- |
| Collaboration E2E package scripts select the wrong config/project. | Open. `package.json` was not changed; the script requires an explicit dependency/configuration decision. |
| Sixteen JavaScript tests are outside unit Vitest discovery. | Open. Convert valid tests to `.test.ts(x)` or remove stale ones after owner review. |
| Mock fixtures and their Zod schemas describe different data contracts. | Open. The focused validation now fails rather than silently passing; decide which representation is authoritative before changing either side. |
| The unit run has six non-mock failing tests, including two UI timeouts and one expensive HNSW stress case. | Open. These need focused diagnosis; they were not changed as part of the test-audit cleanup. |
| Two Storybook browser tests fail, and browser E2E suites were not run. | Open. Fix the two reported story failures and rerun browser suites with the app and Storybook available. |
| Integration suites and collaboration runtime behavior were not exercised. | Open. Run only against a dedicated seeded backend; integration tests perform writes/deletes. |
| The byte-identical scan does not identify semantic duplicates. | Partially reviewed. The XP duplicate was resolved; cross-layer overlaps between focused E2E specs and journeys still need a scenario-by-scenario comparison before deletion. |

## Reproducible commands

```text
npm run test:unit
npm run test:storybook -- --run
npm test --prefix bench/ai-grader
npm run test:performance
npm run e2e -- --list
npm run journeys -- --list
npm run e2e:collaborative -- --list
npx playwright test --config=playwright.storybook.config.ts --list
```
