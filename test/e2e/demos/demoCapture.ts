/**
 * Frame capture for the demo recordings.
 *
 * Playwright's built-in recorder writes 25 fps VP8 at 1 Mbit/s, which smears
 * text and makes pointer movement step. Instead this keeps every screencast
 * frame Chromium sends, with its own timestamp, and encodes them once at the
 * end into constant-frame-rate H.264, so motion keeps its real timing.
 *
 * Long waits (AI grading, PDF analysis) can be left out of the video with
 * pause()/resume(): frames are dropped while paused and the timeline closes
 * up, which is the cut an editor would otherwise make by hand.
 */

import type { Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export interface CaptureStats {
  frames: number;
  durationMs: number;
  /** Gaps between frames while the pointer or page was moving. */
  motionGapP95Ms: number;
  motionGapMaxMs: number;
}

export class FrameCapture {
  private readonly frames: { file: string; at: number }[] = [];
  private readonly writes: Promise<void>[] = [];
  private startedAt = 0;
  private pausedAt: number | undefined;
  private pausedTotal = 0;
  private heldFrame: Buffer | undefined;
  private index = 0;
  private motion: { from: number; to: number }[] = [];

  constructor(
    private readonly page: Page,
    private readonly dir: string,
    private readonly size: { width: number; height: number },
  ) {}

  /** Milliseconds into the finished video. */
  now(): number {
    const end = this.pausedAt ?? Date.now();
    return Math.max(0, end - this.startedAt - this.pausedTotal);
  }

  async start(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    this.startedAt = Date.now();
    await this.page.screencast.start({
      size: { ...this.size },
      quality: 92,
      // Return nothing so Playwright acknowledges the frame at once and
      // Chromium keeps sending at full rate; the file write runs on its own.
      onFrame: ({ data, timestamp }) => {
        if (this.pausedAt !== undefined) {
          this.heldFrame = data;
          return;
        }
        this.push(data, timestamp);
      },
    });
  }

  /** Browser frame clock minus this process's clock, from the first frame. */
  private clockOffset: number | undefined;

  private push(data: Buffer, wallTime: number, local = false) {
    // Frame timestamps come from the browser's clock; map them onto this
    // process's clock so they line up with pauses and motion marks.
    if (!local && this.clockOffset === undefined) this.clockOffset = wallTime - Date.now();
    const time = local ? wallTime : wallTime - (this.clockOffset ?? 0);
    const at = Math.max(0, time - this.startedAt - this.pausedTotal);
    const previous = this.frames.at(-1);
    if (previous && at <= previous.at) return;
    const file = `${String(++this.index).padStart(6, "0")}.jpg`;
    this.frames.push({ file, at });
    this.writes.push(writeFile(resolve(this.dir, file), data));
  }

  /** Marks a span of intended motion so frame pacing in it can be checked. */
  markMotion(from: number, to: number) {
    this.motion.push({ from, to });
  }

  pause() {
    if (this.pausedAt === undefined) this.pausedAt = Date.now();
  }

  resume() {
    if (this.pausedAt === undefined) return;
    this.pausedTotal += Date.now() - this.pausedAt;
    this.pausedAt = undefined;
    // Chromium only sends a frame when the screen changes, so show what it
    // looks like now rather than holding the last pre-pause frame.
    if (this.heldFrame) {
      this.push(this.heldFrame, Date.now(), true);
      this.heldFrame = undefined;
    }
  }

  async stop(): Promise<number> {
    this.resume();
    const end = this.now();
    await this.page.screencast.stop().catch(() => {});
    await Promise.all(this.writes);
    return end;
  }

  stats(durationMs: number): CaptureStats {
    const gaps: number[] = [];
    for (let i = 1; i < this.frames.length; i++) {
      const at = this.frames[i].at;
      if (this.motion.some((span) => at > span.from && at <= span.to)) {
        gaps.push(at - this.frames[i - 1].at);
      }
    }
    gaps.sort((a, b) => a - b);
    return {
      frames: this.frames.length,
      durationMs,
      motionGapP95Ms: gaps.length ? Math.round(gaps[Math.floor(gaps.length * 0.95)]) : 0,
      motionGapMaxMs: gaps.length ? Math.round(gaps[gaps.length - 1]) : 0,
    };
  }

  /** Encodes the frames, with their real timing, into an MP4. */
  async encode(output: string, durationMs: number, fps: number): Promise<void> {
    if (!this.frames.length) throw new Error("No frames were captured");
    const lines = ["ffconcat version 1.0"];
    this.frames.forEach((frame, i) => {
      const next = this.frames[i + 1]?.at ?? Math.max(durationMs, frame.at + 1000 / fps);
      lines.push(`file '${frame.file}'`, `duration ${((next - frame.at) / 1000).toFixed(4)}`);
    });
    // The concat demuxer needs the last file repeated to honour its duration.
    lines.push(`file '${this.frames.at(-1)!.file}'`);
    const list = resolve(this.dir, "frames.ffconcat");
    writeFileSync(list, `${lines.join("\n")}\n`);

    const ffmpeg = process.env.DEMO_FFMPEG || "ffmpeg";
    const args = [
      "-y", "-loglevel", "error",
      "-f", "concat", "-safe", "0", "-i", list,
      "-vf", `fps=${fps},scale=${this.size.width}:${this.size.height}:flags=lanczos,format=yuv420p`,
      "-c:v", "libx264", "-preset", process.env.DEMO_X264_PRESET || "veryfast",
      "-crf", process.env.DEMO_CRF || "18",
      "-movflags", "+faststart",
      output,
    ];
    await new Promise<void>((done, fail) => {
      const child = spawn(ffmpeg, args, { stdio: ["ignore", "inherit", "inherit"] });
      child.on("error", fail);
      child.on("exit", (code) => (code === 0 ? done() : fail(new Error(`ffmpeg exited with ${code}`))));
    });
  }

  discardFrames() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
