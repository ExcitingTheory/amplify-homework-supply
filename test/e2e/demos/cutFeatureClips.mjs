#!/usr/bin/env node
/**
 * Cuts the per-feature clips (feature videos 2, 5, 6 and 11) out of the long
 * instructor and learner demos, using the chapter times each recording writes
 * to its .timeline.json. Each clip starts on its chapter card and fades in
 * and out.
 *
 *   node test/e2e/demos/cutFeatureClips.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { recordingSettings } from "./recordingConfig.mjs";

const { outputDir: dir } = recordingSettings();
const ffmpeg = process.env.DEMO_FFMPEG || "ffmpeg";

const CLIPS = [
  { name: "v02-building-a-lesson", source: "01-instructor-builds-a-lesson", from: "Connect words and meanings", to: "Add a unique AI-graded question" },
  { name: "v05-ai-graded-setup", source: "01-instructor-builds-a-lesson", from: "Add a unique AI-graded question", to: "Publish the lesson" },
  { name: "v06-pdf-to-vocabulary", source: "01-instructor-builds-a-lesson", from: "Start with the source", to: "Explain useful vocabulary" },
  { name: "v11-drawing-feedback", source: "02-learner-ai-graded-exercise", from: "Draw an explanation", to: "Complete the quiz" },
  { name: "v11b-spoken-answer", source: "02-learner-ai-graded-exercise", from: "Answer out loud", to: "Draw an explanation" },
];

for (const clip of CLIPS) {
  const video = resolve(dir, `${clip.source}.mp4`);
  const timelinePath = resolve(dir, `${clip.source}.timeline.json`);
  if (!existsSync(video) || !existsSync(timelinePath)) {
    console.log(`skip ${clip.name}: ${clip.source} has not been recorded`);
    continue;
  }
  const timeline = JSON.parse(readFileSync(timelinePath, "utf8"));
  const start = timeline.chapters.find((chapter) => chapter.title === clip.from)?.atMs;
  const end = timeline.chapters.find((chapter) => chapter.title === clip.to)?.atMs ?? timeline.durationMs;
  if (start === undefined) {
    console.log(`skip ${clip.name}: no chapter "${clip.from}"`);
    continue;
  }
  const seconds = (end - start) / 1000;
  const output = resolve(dir, `${clip.name}.mp4`);
  const result = spawnSync(ffmpeg, [
    "-y", "-loglevel", "error",
    "-ss", (start / 1000).toFixed(3), "-i", video, "-t", seconds.toFixed(3),
    "-vf", `fade=t=in:st=0:d=0.4,fade=t=out:st=${Math.max(0, seconds - 0.6).toFixed(3)}:d=0.6`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-movflags", "+faststart",
    output,
  ], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`ffmpeg failed for ${clip.name}`);
  console.log(`🎬 ${clip.name}.mp4 (${seconds.toFixed(1)}s)`);
}
