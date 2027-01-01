import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { recordingSettings } from "./recordingConfig.mjs";

const { theme, outputDir } = recordingSettings();

// The committed fixture is the source of truth; a locally generated file under
// test-results/ still works for anyone who has one.
const spokenAnswerCandidates = [
  resolve(__dirname, "../../mocks/biology-spoken-answer.wav"),
  resolve(__dirname, "../../../test-results/demos/biology-spoken-answer.wav"),
];
const spokenAnswer = spokenAnswerCandidates.find((path) => existsSync(path));

/**
 * Playwright configuration for scripted 1080p product demo recordings.
 *
 * These are not assertions-first tests: each `*.demo.ts` file drives the app
 * through a scripted walkthrough while `demoKit.ts` records a 1920x1080
 * screencast to `test-results/demos/`.
 *
 * Prerequisites: dev server running (`npm run dev`) and seeded sandbox data
 * (`npx ampx sandbox seed`), plus the credentials in `.env.test`.
 *
 * Run:
 *   export $(cat .env.test | xargs) && npx playwright test --config=test/e2e/demos/playwright.demo.config.ts
 *   ... --grep "Instructor"   # a single video
 *   ... --headed              # watch while recording
 */
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.demo.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  outputDir: resolve(outputDir, "playwright-output"),
  reporter: [["list"]],
  timeout: 10 * 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.BASE_URL || "https://localhost:3000",
    colorScheme: theme,
    viewport: { width: 1920, height: 1080 },
    ignoreHTTPSErrors: true,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    // Context options for the recorded session are set explicitly in demoKit.ts.
    video: "off",
    trace: "off",
    screenshot: "off",
    launchOptions: {
      // Without a fake capture device getUserMedia never resolves in headless
      // Chromium, so recording silently never starts. The spoken answer is
      // used when it has been generated; see docs/ONBOARDING.md.
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        // An audio context made outside a click starts suspended; re-encoding
        // a take through it then records nothing (see audioBufferToBlob).
        "--autoplay-policy=no-user-gesture-required",
        ...(spokenAnswer
          ? [`--use-file-for-fake-audio-capture=${spokenAnswer}`]
          : []),
      ],
    },
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
