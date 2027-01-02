#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { recordingSettings } from "./recordingConfig.cjs";

const { theme, framing, size, outputDir } = recordingSettings();
const root = resolve(import.meta.dirname, "../../..");
const ordered = [
  "01-instructor.demo.ts",
  "v09-learner-dashboard.demo.ts",
  "v10-kai-tutor.demo.ts",
  "v14-offline.demo.ts",
  "02-learner-ai-grading.demo.ts",
];
const remaining = readdirSync(import.meta.dirname)
  .filter((name) => name.endsWith(".demo.ts") && !ordered.includes(name))
  .sort();
const extraArgs = process.argv.slice(2);
const stages = [...ordered.map((name) => [name]), remaining];
console.log(`Recording ${framing} ${theme} at ${size.width}x${size.height} into ${outputDir}`);
for (const files of stages) {
  const result = spawnSync(process.execPath, [
    resolve(root, "node_modules/@playwright/test/cli.js"),
    "test", "--config=test/e2e/demos/playwright.demo.config.ts",
    ...files, ...extraArgs,
  ], { cwd: root, stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Demo stage failed (${result.status ?? result.signal}): ${files.join(", ")}`);
  }
}
if (!extraArgs.includes("--list")) {
  const result = spawnSync(process.execPath, [
    resolve(import.meta.dirname, "cutFeatureClips.mjs"),
  ], { cwd: root, stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Feature cutting failed (${result.status ?? result.signal})`);
}
