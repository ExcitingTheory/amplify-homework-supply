import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Locator,
  Page,
} from "@playwright/test";
import { expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { login, suppressKnownErrors, type TestUser } from "../journeys/helpers";
import { QUICK_LOGIN_USERS } from "../../../src/utils/quickLoginUsers";
import { FrameCapture } from "./demoCapture";
import { easeElementScroll, easeIntoView, easeScrollBy, installDemoCursor } from "./demoCursor";
import { recordingSettings, VIDEO_SIZE } from "./recordingConfig.cjs";

export { VIDEO_SIZE };

const { theme: DEMO_THEME, outputDir: DEMO_OUTPUT_DIR } = recordingSettings();
export { DEMO_OUTPUT_DIR };

/**
 * Frame rate of the finished MP4. Chromium's screencast of these pages runs
 * at a steady 30 fps at 1080p, so 30 keeps every frame distinct and evenly
 * spaced; a higher rate would only repeat frames unevenly.
 */
const FPS = Number(process.env.DEMO_FPS || "30");

/**
 * Space the app's fixed header and toolbars take at the top of the screen,
 * and a little room at the bottom, so revealed elements never sit under them.
 */
const VIEW_MARGIN = { top: 150, bottom: 70 };

/**
 * Resolves once the page has painted a run of frames on time (or after
 * maxMs), so pointer motion starts when the page can keep up with it.
 */
function waitForSteadyFrames({ maxMs }: { maxMs: number }): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now();
    let last = started;
    let steady = 0;
    const tick = (now: number) => {
      steady = now - last < 40 ? steady + 1 : 0;
      last = now;
      if (steady >= 8 || now - started > maxMs) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

export interface DemoOptions {
  /** File name without extension, e.g. `01-instructor-builds-a-lesson`. */
  name: string;
  user: TestUser;
  /** Path the recording starts on, already signed in. */
  startPath: string;
  /**
   * Routes to visit in the unrecorded setup context so a cold dev server has
   * compiled them before recording starts (avoids dead air in the video).
   */
  warmPaths?: string[];
  /** Viewport and video size; defaults to 1920x1080. */
  size?: { width: number; height: number };
  /** Extra options for the recorded browser context. */
  context?: BrowserContextOptions;
  /**
   * Start on the sign-in screen, signed out, so the video can show the
   * one-click sign-in. The script signs in itself.
   */
  startSignedOut?: boolean;
  /**
   * Runs on the same page after the recording has stopped (also after a
   * failed take), to put back data the video changed.
   */
  afterRecording?: (page: Page) => Promise<void>;
}

export interface Demo {
  /** Full-screen title card shown over the page, then removed. */
  chapter(title: string, description?: string, durationMs?: number): Promise<void>;
  /** Pause so viewers can read what just happened. Demo pacing only. */
  beat(ms?: number): Promise<void>;
  /** Glide to the element and click it once. */
  click(target: Locator, options?: ClickOptions): Promise<void>;
  /** Glide to the element and rest on it, so hover states show. */
  hover(target: Locator, options?: { dwellMs?: number; position?: { x: number; y: number } }): Promise<void>;
  /** Tick a checkbox or radio with one click, if it is not already ticked. */
  check(target: Locator): Promise<void>;
  /** Untick a checkbox with one click, if it is ticked. */
  uncheck(target: Locator): Promise<void>;
  /** Press on one element, carry it to another and let go. */
  drag(source: Locator, target: Locator): Promise<void>;
  /** Focus the element with one click if needed, then type at a natural pace. */
  type(target: Locator, text: string, options?: { fast?: boolean }): Promise<void>;
  /** Type into whatever has focus, at a natural pace. */
  typeHere(text: string, options?: { fast?: boolean }): Promise<void>;
  /** Press a key (Enter, Tab, Escape...) with a short natural pause after. */
  press(key: string): Promise<void>;
  /**
   * Press a keyboard shortcut ("ControlOrMeta+C") and show its keys on screen
   * with an optional label, since a keystroke is otherwise invisible in the video.
   */
  shortcut(keys: string, label?: string): Promise<void>;
  /** Frame the whole active panel; pointer actions only scroll when needed. */
  reveal(target: Locator, options?: { block?: "center" | "start"; onlyIfNeeded?: boolean }): Promise<void>;
  /** Ease whatever scrolls under the pointer (or the page) by some pixels. */
  scroll(deltaY: number, options?: { at?: Locator }): Promise<void>;
  /** Ease one specific scrolling element (a list, a panel) by some pixels. */
  scrollElement(target: Locator, deltaY: number): Promise<void>;
  /** Glide the pointer to a point in the viewport without clicking. */
  moveTo(x: number, y: number): Promise<void>;
  /** Move the pointer a little aside so it is not covering what is read. */
  rest(): Promise<void>;
  /** Draw a stroke through points given as fractions of the element's box. */
  stroke(on: Locator, points: Array<[number, number]>): Promise<void>;
  /** Navigate, keeping the pointer where it was. */
  goto(path: string): Promise<void>;
  /** Repaint the pointer where it is, e.g. after a page load. */
  showPointer(): Promise<void>;
  /**
   * Run a slow wait (AI grading, processing) with only its first moments on
   * camera; the rest is cut out of the video.
   */
  offCamera<T>(work: () => Promise<T>, options?: { keepMs?: number }): Promise<T>;
}

export interface ClickOptions {
  /** Point inside the element, in its own pixels. Defaults near the centre. */
  position?: { x: number; y: number };
  /** How long the pointer rests on the target before pressing. */
  dwellMs?: number;
  /** Skip easing the element into view first (it is known to be on screen). */
  noReveal?: boolean;
  /** Passed to Playwright's click. */
  timeout?: number;
  /** Short note for the click log; defaults to the locator. */
  label?: string;
}

/** Deterministic pseudo-random numbers, so a re-take moves the same way. */
function seeded(text: string): () => number {
  let seed = 0;
  for (const char of text) seed = (Math.imul(seed ^ char.charCodeAt(0), 2654435761) >>> 0);
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Minimum-jerk profile: how a hand accelerates and settles. */
const minimumJerk = (t: number) => t * t * t * (10 - 15 * t + 6 * t * t);

/**
 * Sign-in plumbing (unrecorded).
 */
// Sessions are saved per site: a sandbox session means nothing on the demo site.
const AUTH_HOST = new URL(process.env.BASE_URL || "https://localhost:3000").hostname;
const AUTH_DIR = resolve(
  __dirname,
  "../../../test-results/demos",
  AUTH_HOST === "localhost" ? ".auth" : `.auth-${AUTH_HOST}`,
);

const sessionPath = (username: string) =>
  resolve(AUTH_DIR, `${username.replace(/[^a-z0-9]+/gi, "-")}.json`);

function savedSession(username: string): string | undefined {
  const path = sessionPath(username);
  return existsSync(path) ? path : undefined;
}

/**
 * Signs in only when the restored session is no longer good.
 *
 * Amplify renews its own tokens: loading the app with a valid refresh token
 * cookie gets a fresh access token, so most runs never touch the sign-in form.
 * When it has genuinely lapsed, the seeded-user quick login is one click and
 * avoids the form's slower, flakier round trip.
 */
async function signInIfNeeded(page: Page, user: TestUser, startPath: string): Promise<void> {
  await page.goto(startPath, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const quickLogin = page.getByRole("button", { name: /^Sign in as /i }).first();
  const usernameInput = page.locator('input[name="username"]');
  const initialState = await Promise.any([
    page.locator("#user-button").waitFor({ state: "attached", timeout: 20_000 }).then(() => "signed-in" as const),
    quickLogin.waitFor({ state: "visible", timeout: 20_000 }).then(() => "quick-login" as const),
    usernameInput.waitFor({ state: "visible", timeout: 20_000 }).then(() => "login-form" as const),
  ]);
  if (initialState === "signed-in") return;

  if (initialState === "quick-login") {
    const quickLoginUser = QUICK_LOGIN_USERS.find((candidate) => candidate.username === user.username);
    if (quickLoginUser) {
      const account = page.getByRole("button", { name: new RegExp(quickLoginUser.displayName, "i") });
      if (await account.isVisible().catch(() => false)) {
        await account.click();
        await quickLogin.click();
        await page.locator("#user-button").waitFor({ state: "visible", timeout: 30_000 });
        await page.goto(startPath, { waitUntil: "domcontentloaded", timeout: 60_000 });
        return;
      }
    }
  }

  await login(page, user, startPath);
}

/** Restores (or creates) a signed-in session for a user, unrecorded. */
export async function signedInState(
  browser: Browser,
  user: TestUser,
  startPath: string,
  warmPaths: string[] = [],
  contextOptions: BrowserContextOptions = {},
): Promise<BrowserContextOptions["storageState"]> {
  const setupContext = await browser.newContext({
    ...contextOptions,
    // Amplify keeps its tokens in cookies, so a saved session can be reused:
    // loading the app calls fetchAuthSession(), which renews an expired
    // access token from the refresh token without signing in again.
    storageState: savedSession(user.username),
  });
  await setupContext.addInitScript(() => {
    window.localStorage.setItem("homework-supply:first-run-complete", "1");
  });
  const setupPage = await setupContext.newPage();
  suppressKnownErrors(setupPage);
  await signInIfNeeded(setupPage, user, startPath);
  for (const path of warmPaths) {
    await setupPage.goto(path, { waitUntil: "load", timeout: 120_000 }).catch(() => {});
  }
  const state = await setupContext.storageState();
  // Keep the renewed session for the next run.
  mkdirSync(AUTH_DIR, { recursive: true });
  writeFileSync(sessionPath(user.username), JSON.stringify(state));
  await setupContext.close();
  return state;
}

/** Context options every recording uses. */
export function recordingContextOptions(size: { width: number; height: number } = VIDEO_SIZE): BrowserContextOptions {
  return {
    viewport: { ...size },
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true,
    colorScheme: DEMO_THEME,
    serviceWorkers: "allow",
    locale: "en-US",
  };
}

/** Prepares a context for recording: first-run banner off, pointer installed. */
export async function prepareRecordingContext(context: BrowserContext): Promise<void> {
  await context.addCookies([{
    name: "mui-color-scheme",
    value: DEMO_THEME,
    url: process.env.BASE_URL || "https://localhost:3000",
  }]);
  await context.addInitScript((theme) => {
    window.localStorage.setItem("mui-mode", theme);
  }, DEMO_THEME);
  // The first-run checklist mounts a banner after reading localStorage, which
  // shifts the page under the recording and can land mid-interaction. A demo
  // is not a first run, so mark it done before anything loads.
  await context.addInitScript(() => {
    window.localStorage.setItem("homework-supply:first-run-complete", "1");
  });
  await context.addInitScript(installDemoCursor);
  // Hide the Next.js dev-tools badge ("N Issues") that dev builds pin to the
  // corner; it is not part of the product. Added after load so it never
  // touches the document React hydrates.
  await context.addInitScript(() => {
    const hide = () => {
      if (document.getElementById("demo-hide-dev-overlay")) return;
      const style = document.createElement("style");
      style.id = "demo-hide-dev-overlay";
      style.textContent = "nextjs-portal, [data-nextjs-toast], [data-next-badge-root] { display: none !important; }";
      document.head.appendChild(style);
    };
    if (document.readyState === "complete") hide();
    else addEventListener("load", hide, { once: true });
  });
}

/** A recorded session: one page, its pointer and its timeline. */
export class DemoSession implements Demo {
  readonly capture: FrameCapture;
  private readonly random: () => number;
  private readonly pace = Number(process.env.DEMO_PACE || "1");
  private pointer: { x: number; y: number };
  private readonly timeline = {
    chapters: [] as { title: string; atMs: number }[],
    clicks: [] as { atMs: number; label: string; x: number; y: number }[],
    warnings: [] as string[],
    cuts: [] as { atMs: number; cutMs: number }[],
  };
  private lastChapter: { title: string; at: number } | undefined;
  /** Other sessions recorded at the same time (split screen); cuts apply to all. */
  linked: DemoSession[] = [];

  constructor(readonly page: Page, readonly name: string, readonly size = VIDEO_SIZE as { width: number; height: number }) {
    this.random = seeded(name);
    this.capture = new FrameCapture(page, resolve(DEMO_OUTPUT_DIR, ".frames", name), size);
    // Start a little right of centre, where a hand on a trackpad usually rests.
    this.pointer = { x: Math.round(size.width * 0.62), y: Math.round(size.height * 0.6) };
    page.on("console", (message) => {
      const text = message.text();
      if (text.startsWith("[demo-jump]")) this.warn(text);
      // The editor's collaboration connection changes (dev builds log them),
      // so a refused publish can be traced to a drop or a reconnect.
      if (text.startsWith("[Collab]")) {
        console.log(`[demo collab] ${(this.capture.now() / 1000).toFixed(1)}s ${text}`);
      }
    });
    // An alert or confirm in a take is almost always the app refusing
    // something; record it so the failure explains itself.
    page.on("dialog", (dialog) => {
      this.warn(`[dialog ${dialog.type()}] ${dialog.message()}`);
      dialog.dismiss().catch(() => {});
    });
  }

  private warn(message: string) {
    const entry = `${(this.capture.now() / 1000).toFixed(1)}s ${message}`;
    this.timeline.warnings.push(entry);
    console.log(`[demo warning] ${entry}`);
  }

  private wait(ms: number) {
    return this.page.waitForTimeout(Math.max(0, ms));
  }

  // ---------------------------------------------------------------- pointer

  private async paint(x: number, y: number) {
    this.pointer = { x, y };
    await Promise.all([
      this.page.mouse.move(x, y),
      this.page
        .evaluate(([px, py]) => (window as unknown as { __demoCursor?: { move(a: number, b: number): void } })
          .__demoCursor?.move(px, py), [x, y] as const)
        .catch(() => {}),
    ]);
  }

  private async cursorCall(method: "down" | "up" | "hide" | "show") {
    await this.page
      .evaluate((name) => {
        const cursor = (window as unknown as { __demoCursor?: Record<string, () => void> }).__demoCursor;
        cursor?.[name]?.();
      }, method)
      .catch(() => {});
  }

  /** Shows the pointer where it is now (after a load or a title card). */
  async showPointer() {
    await this.paint(this.pointer.x, this.pointer.y);
  }

  /**
   * Moves the pointer along a gently curved path with a minimum-jerk speed
   * profile. The page animates the drawn pointer itself, one step per display
   * frame, so the motion is as smooth as the screen; real mouse events follow
   * the same path a little more coarsely so hover effects still happen.
   */
  private async glide(x: number, y: number, options: { durationMs?: number; pressed?: boolean } = {}) {
    x = clamp(x, 2, this.size.width - 2);
    y = clamp(y, 2, this.size.height - 2);
    const from = { ...this.pointer };
    const dx = x - from.x;
    const dy = y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1.5) return;
    const duration =
      (options.durationMs ?? clamp(300 + distance * 0.5, 380, 1100) * (options.pressed ? 1.35 : 1)) * this.pace;
    // Bend the path a little to one side, as a wrist does; short hops stay straight.
    const bend = distance < 80 ? 0 : (this.random() < 0.5 ? -1 : 1) * Math.min(70, distance * 0.1) * (0.5 + this.random() * 0.5);
    const nx = -dy / distance;
    const ny = dx / distance;
    const c1 = { x: from.x + dx * 0.3 + nx * bend, y: from.y + dy * 0.3 + ny * bend };
    const c2 = { x: from.x + dx * 0.72 + nx * bend * 0.7, y: from.y + dy * 0.72 + ny * bend * 0.7 };
    const to = { x, y };
    const at = (t: number) => {
      const e = minimumJerk(t);
      const u = 1 - e;
      return {
        x: u * u * u * from.x + 3 * u * u * e * c1.x + 3 * u * e * e * c2.x + e * e * e * x,
        y: u * u * u * from.y + 3 * u * u * e * c1.y + 3 * u * e * e * c2.y + e * e * e * y,
      };
    };
    // A busy page (a lesson loading, a reply streaming) drops frames, and a
    // pointer set moving then stutters. Hold still, briefly, until it paints
    // steadily again.
    await this.page.evaluate(waitForSteadyFrames, { maxMs: 1800 * this.pace }).catch(() => {});
    const startMs = this.capture.now();
    const drawn = this.page
      .evaluate(
        (args) => (window as unknown as { __demoCursor?: { glide(a: typeof args): Promise<void> } })
          .__demoCursor?.glide(args),
        { from, c1, c2, to, duration },
      )
      .catch(() => {});
    const started = Date.now();
    for (;;) {
      const t = (Date.now() - started) / duration;
      if (t >= 1) break;
      const point = at(t);
      await this.page.mouse.move(point.x, point.y);
      // Coarse on purpose: the drawn pointer is animated by the page, and
      // every real event costs the renderer time it would spend on frames.
      await this.wait(60);
    }
    await drawn;
    await this.page.mouse.move(x, y);
    this.pointer = { x, y };
    this.capture.markMotion(startMs, this.capture.now());
  }

  async moveTo(x: number, y: number) {
    await this.glide(x, y);
  }

  async rest() {
    // A short drift down and to the right, away from what was just clicked.
    const x = clamp(this.pointer.x + 90 + this.random() * 80, 40, this.size.width - 40);
    const y = clamp(this.pointer.y + 60 + this.random() * 60, 40, this.size.height - 40);
    await this.glide(x, y, { durationMs: 650 });
  }

  // ---------------------------------------------------------------- layout

  /** Waits until the element stops moving (animations, layout shifts). */
  private async stableBox(target: Locator) {
    let previous = await target.boundingBox();
    const deadline = Date.now() + 4000;
    for (;;) {
      await this.wait(70);
      const box = await target.boundingBox();
      if (
        box && previous &&
        Math.abs(box.x - previous.x) < 0.5 && Math.abs(box.y - previous.y) < 0.5 &&
        Math.abs(box.width - previous.width) < 0.5 && Math.abs(box.height - previous.height) < 0.5
      ) {
        return box;
      }
      if (Date.now() > deadline) {
        if (box) return box;
        throw new Error(`Element has no box: ${target}`);
      }
      previous = box;
    }
  }

  async reveal(target: Locator, options: { block?: "center" | "start"; onlyIfNeeded?: boolean } = {}) {
    await target.waitFor({ state: "visible" });
    const startMs = this.capture.now();
    const moved = await target.evaluate(easeIntoView, {
      block: options.block ?? "center",
      onlyIfNeeded: options.onlyIfNeeded,
      marginTop: VIEW_MARGIN.top,
      marginBottom: VIEW_MARGIN.bottom,
      pace: this.pace,
    });
    if (moved) {
      this.capture.markMotion(startMs, this.capture.now());
      await this.wait(120);
    }
  }

  async scroll(deltaY: number, options: { at?: Locator } = {}) {
    let x = this.pointer.x;
    let y = this.pointer.y;
    if (options.at) {
      const box = await this.stableBox(options.at);
      x = box.x + box.width / 2;
      y = box.y + Math.min(box.height / 2, 200);
    } else {
      x = this.size.width / 2;
      y = this.size.height / 2;
    }
    const startMs = this.capture.now();
    await this.page.evaluate(easeScrollBy, { deltaY, x, y, pace: this.pace });
    this.capture.markMotion(startMs, this.capture.now());
    await this.wait(250 * this.pace);
  }

  async scrollElement(target: Locator, deltaY: number) {
    const startMs = this.capture.now();
    await target.evaluate(easeElementScroll, { deltaY, pace: this.pace });
    this.capture.markMotion(startMs, this.capture.now());
    await this.wait(250 * this.pace);
  }

  // ---------------------------------------------------------------- actions

  private aim(box: { x: number; y: number; width: number; height: number }) {
    // Near the centre, never exactly on it; small targets get the centre.
    const spreadX = Math.min(box.width * 0.18, 14);
    const spreadY = Math.min(box.height * 0.18, 5);
    return {
      x: box.x + box.width / 2 + (this.random() - 0.5) * 2 * spreadX,
      y: box.y + box.height / 2 + (this.random() - 0.5) * 2 * spreadY,
    };
  }

  async hover(target: Locator, options: { dwellMs?: number; position?: { x: number; y: number } } = {}) {
    await this.reveal(target, { onlyIfNeeded: true });
    const box = await this.stableBox(target);
    const point = options.position
      ? { x: box.x + options.position.x, y: box.y + options.position.y }
      : this.aim(box);
    await this.glide(point.x, point.y);
    await this.wait((options.dwellMs ?? 600) * this.pace);
  }

  async click(target: Locator, options: ClickOptions = {}) {
    if (!options.noReveal) await this.reveal(target, { onlyIfNeeded: true });
    let box = await this.stableBox(target);
    const point = options.position
      ? { x: box.x + options.position.x, y: box.y + options.position.y }
      : this.aim(box);
    await this.glide(point.x, point.y);
    await this.wait((options.dwellMs ?? 150 + this.random() * 120) * this.pace);
    // If the target shifted while the pointer travelled, close the small gap.
    const settled = await target.boundingBox();
    if (settled && (Math.abs(settled.x - box.x) > 1 || Math.abs(settled.y - box.y) > 1)) {
      point.x += settled.x - box.x;
      point.y += settled.y - box.y;
      box = settled;
      await this.glide(point.x, point.y, { durationMs: 180 });
    }
    await this.cursorCall("down");
    await target.click({
      position: { x: clamp(point.x - box.x, 1, box.width - 1), y: clamp(point.y - box.y, 1, box.height - 1) },
      delay: 70,
      timeout: options.timeout,
    });
    await this.cursorCall("up");
    this.timeline.clicks.push({
      atMs: this.capture.now(),
      label: options.label ?? String(target).replace(/^locator\(|\)$/g, "").slice(0, 160),
      x: Math.round(point.x),
      y: Math.round(point.y),
    });
  }

  async check(target: Locator) {
    if (await target.isChecked()) return;
    await this.click(target);
    await expect(target).toBeChecked();
  }

  async uncheck(target: Locator) {
    if (!(await target.isChecked())) return;
    await this.click(target);
    await expect(target).not.toBeChecked();
  }

  async drag(source: Locator, target: Locator) {
    await this.reveal(source, { onlyIfNeeded: true });
    const from = this.aim(await this.stableBox(source));
    await this.glide(from.x, from.y);
    await this.wait(160 * this.pace);
    await this.cursorCall("down");
    await this.page.mouse.down();
    await this.wait(140);
    // A first small move starts the drag the way a real hand does.
    await this.glide(from.x + 6, from.y + 4, { durationMs: 120, pressed: true });
    const box = await target.boundingBox();
    if (!box) throw new Error(`Drop target has no box: ${target}`);
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await this.glide(to.x, to.y, { pressed: true });
    await this.wait(180 * this.pace);
    await this.page.mouse.up();
    await this.cursorCall("up");
    this.timeline.clicks.push({
      atMs: this.capture.now(),
      label: `drag ${String(source).slice(0, 70)} → ${String(target).slice(0, 70)}`,
      x: Math.round(to.x),
      y: Math.round(to.y),
    });
  }

  async stroke(on: Locator, points: Array<[number, number]>) {
    const box = await this.stableBox(on);
    const at = ([fx, fy]: [number, number]) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
    const first = at(points[0]);
    await this.glide(first.x, first.y);
    await this.wait(120);
    await this.page.mouse.down();
    await this.cursorCall("down");
    const startMs = this.capture.now();
    // Trace at an even hand speed, repainting every frame.
    const speed = 650; // px per second
    let previous = first;
    for (const point of points.slice(1).map(at)) {
      const length = Math.hypot(point.x - previous.x, point.y - previous.y);
      const steps = Math.max(1, Math.round((length / speed) * 60));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        // Each move already waits about one display frame.
        await this.paint(previous.x + (point.x - previous.x) * t, previous.y + (point.y - previous.y) * t);
      }
      previous = point;
    }
    await this.page.mouse.up();
    await this.cursorCall("up");
    this.capture.markMotion(startMs, this.capture.now());
    await this.wait(140);
  }

  private async typeCharacters(text: string, fast: boolean) {
    // macOS hides the pointer while you type; do the same so it does not sit
    // over the text being written. The next movement brings it back.
    await this.cursorCall("hide");
    // Guard a plain text field against focus being pulled away mid-typing
    // (see the focusin handler in demoCursor).
    await this.page.evaluate(() => {
      const active = document.activeElement;
      (window as unknown as { __demoTypingIn?: Element | null }).__demoTypingIn =
        active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
    }).catch(() => {});
    const base = fast || text.length > 140 ? 26 : 42;
    try {
      for (const char of text) {
        await this.page.keyboard.type(char);
        let delay = base + this.random() * base * 0.9;
        if (char === " " && this.random() < 0.2) delay += 70 + this.random() * 90;
        if (/[.,;:!?]/.test(char)) delay += 120 + this.random() * 140;
        await this.wait(delay * this.pace);
      }
    } finally {
      await this.page.evaluate(() => {
        (window as unknown as { __demoTypingIn?: Element | null }).__demoTypingIn = null;
      }).catch(() => {});
    }
  }

  async type(target: Locator, text: string, options: { fast?: boolean } = {}) {
    const focused = await target.evaluate((element) => {
      const active = element.ownerDocument.activeElement;
      return element === active || (active !== null && element.contains(active));
    });
    if (!focused) {
      await this.click(target);
      await this.wait(120);
    }
    await this.typeCharacters(text, !!options.fast);
  }

  async typeHere(text: string, options: { fast?: boolean } = {}) {
    await this.typeCharacters(text, !!options.fast);
  }

  async press(key: string) {
    await this.page.keyboard.press(key);
    await this.wait((140 + this.random() * 120) * this.pace);
  }

  async shortcut(keys: string, label?: string) {
    const mac = process.platform === "darwin";
    const symbols: Record<string, string> = {
      ControlOrMeta: mac ? "⌘" : "Ctrl",
      Meta: mac ? "⌘" : "Win",
      Control: mac ? "⌃" : "Ctrl",
      Alt: mac ? "⌥" : "Alt",
      Shift: "⇧",
      Enter: "↵",
      Escape: "Esc",
      ArrowUp: "↑",
      ArrowDown: "↓",
      ArrowLeft: "←",
      ArrowRight: "→",
    };
    const escape = (text: string) =>
      text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const caps = keys
      .split("+")
      .map((key) => symbols[key] ?? (key.length === 1 ? key.toUpperCase() : key))
      .map(
        (cap) =>
          `<kbd style="min-width:38px;padding:7px 12px;border-radius:9px;background:#fff;color:#14181f;` +
          `text-align:center;font:inherit;box-shadow:inset 0 -3px 0 rgba(0,0,0,.18)">${escape(cap)}</kbd>`,
      )
      .join("");
    const html =
      `<div style="position:fixed;left:0;right:0;bottom:64px;display:flex;justify-content:center;pointer-events:none;z-index:2147483647">` +
      `<div style="display:flex;gap:10px;align-items:center;padding:12px 18px;border-radius:16px;` +
      `background:rgba(20,24,31,.88);color:#fff;font:600 24px/1 system-ui,-apple-system,'Segoe UI',sans-serif;` +
      `box-shadow:0 10px 28px rgba(0,0,0,.28)">${caps}` +
      (label ? `<span style="margin-left:8px;font-weight:500;opacity:.92">${escape(label)}</span>` : "") +
      `</div></div>`;
    await this.page.screencast.showOverlay(html, { duration: 1800 * this.pace });
    await this.wait(350 * this.pace);
    await this.page.keyboard.press(keys);
    await this.wait(1300 * this.pace);
  }

  async goto(path: string) {
    await this.page.goto(path, { waitUntil: "domcontentloaded" });
    await this.page.waitForLoadState("load").catch(() => {});
    await this.showPointer();
  }

  async offCamera<T>(work: () => Promise<T>, options: { keepMs?: number } = {}): Promise<T> {
    const keep = options.keepMs ?? 2500;
    const pending = work();
    let finished = false;
    pending.then(() => (finished = true), () => (finished = true));
    const started = Date.now();
    while (!finished && Date.now() - started < keep) await this.wait(100);
    if (finished) return pending;
    const cutStart = this.capture.now();
    const sessions = [this, ...this.linked];
    sessions.forEach((session) => session.capture.pause());
    const realStart = Date.now();
    try {
      return await pending;
    } finally {
      // Repaint the pointer (a page load clears it) and let the screen settle
      // on the result, so the first frame after the cut is already complete.
      await Promise.all(sessions.map((session) => session.showPointer()));
      await this.wait(350);
      sessions.forEach((session) => session.capture.resume());
      this.timeline.cuts.push({ atMs: cutStart, cutMs: Date.now() - realStart });
    }
  }

  async beat(ms = 1200) {
    await this.wait(ms * this.pace);
  }

  async chapter(title: string, description?: string, durationMs = 2500) {
    // Each chapter reports how long the previous one took, so dead air in a
    // finished recording can be traced to the step that caused it.
    const now = Date.now();
    if (this.lastChapter) {
      console.log(`[demo] ${((now - this.lastChapter.at) / 1000).toFixed(1)}s — ${this.lastChapter.title}`);
    }
    this.lastChapter = { title, at: now };
    this.timeline.chapters.push({ title, atMs: this.capture.now() });
    await this.cursorCall("hide");
    await this.page.screencast.showChapter(title, { description, duration: durationMs });
    await this.wait(durationMs);
    await this.cursorCall("show");
  }

  /** Writes the click log, chapters, cuts and pacing stats beside the video. */
  writeTimeline(durationMs: number, extra: Record<string, unknown> = {}) {
    if (this.lastChapter) {
      console.log(`[demo] ${((Date.now() - this.lastChapter.at) / 1000).toFixed(1)}s — ${this.lastChapter.title}`);
    }
    const stats = this.capture.stats(durationMs);
    writeFileSync(
      resolve(DEMO_OUTPUT_DIR, `${this.name}.timeline.json`),
      JSON.stringify({ ...stats, ...this.timeline, theme: DEMO_THEME, viewport: this.size, ...extra }, null, 2),
    );
    console.log(
      `[demo] ${this.name}: ${(durationMs / 1000).toFixed(1)}s, ${this.timeline.clicks.length} clicks, ` +
        `${this.timeline.cuts.length} cuts, frame gap p95 ${stats.motionGapP95Ms}ms in motion, ` +
        `${this.timeline.warnings.length} warnings`,
    );
  }
}

/**
 * Signs in once in an unrecorded context, then records the scripted walkthrough
 * in a fresh context that reuses that session. The video therefore starts on
 * the target page instead of the login form.
 *
 * Env switches:
 *   DEMO_RECORD_LOGIN=1  record the sign-in too
 *   DEMO_PACE=1.5        multiply every pause (slower, easier to follow)
 *   DEMO_FPS=60          frame rate of the MP4 (default 30)
 *   DEMO_KEEP_FRAMES=1   keep the captured JPEG frames after encoding
 */
export async function recordDemo(
  browser: Browser,
  options: DemoOptions,
  script: (page: Page, demo: Demo) => Promise<void>,
): Promise<string> {
  mkdirSync(DEMO_OUTPUT_DIR, { recursive: true });
  const size = VIDEO_SIZE;
  if (options.size && (options.size.width !== size.width || options.size.height !== size.height)) {
    throw new Error(`Demo recordings require the selected ${size.width}x${size.height} viewport`);
  }
  const videoPath = resolve(DEMO_OUTPUT_DIR, `${options.name}.mp4`);
  const contextOptions = { ...options.context, ...recordingContextOptions(size) };
  const recordLogin = process.env.DEMO_RECORD_LOGIN === "1";

  const storageState = recordLogin || options.startSignedOut
    ? undefined
    : await signedInState(browser, options.user, options.startPath, options.warmPaths, contextOptions);

  const context = await browser.newContext({ ...contextOptions, storageState });
  await prepareRecordingContext(context);
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(90_000);
  suppressKnownErrors(page);
  const demo = new DemoSession(page, options.name, size);

  let failure: unknown;
  let durationMs = 0;
  try {
    if (recordLogin) {
      await demo.capture.start();
      await login(page, options.user, options.startPath);
    } else if (options.startSignedOut) {
      await page.goto(options.startPath, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /^Sign in as /i }).first()
        .waitFor({ state: "visible", timeout: 60_000 });
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      await demo.capture.start();
    } else {
      await page.goto(options.startPath, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#user-button", { timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      // Let images and late layout paint, so the first frame is the page.
      await page.waitForTimeout(1200);
      await demo.capture.start();
    }
    await demo.showPointer();
    // Hold the opening screen still for a moment before anything moves.
    await demo.beat(1500);
    await script(page, demo);
    await demo.beat(2000);
  } catch (error) {
    failure = error;
    await page.screenshot({ path: resolve(DEMO_OUTPUT_DIR, `${options.name}-failure.png`) }).catch(() => {});
    writeFileSync(
      resolve(DEMO_OUTPUT_DIR, `${options.name}-failure.txt`),
      await page.locator("body").ariaSnapshot().catch(() => "(no snapshot)"),
    );
  } finally {
    durationMs = await demo.capture.stop();
    if (options.afterRecording) {
      await options.afterRecording(page).catch((error) => {
        console.log(`[demo] ${options.name}: clean-up after recording failed: ${error}`);
      });
    }
    await context.close();
  }

  demo.writeTimeline(durationMs, { failed: failure ? String(failure).slice(0, 500) : undefined });
  if (failure) {
    // Keep a partial cut for diagnosing the failure, next to the screenshot.
    await demo.capture
      .encode(resolve(DEMO_OUTPUT_DIR, `${options.name}-failed-take.mp4`), durationMs, FPS)
      .catch(() => {});
    demo.capture.discardFrames();
    throw failure;
  }
  await demo.capture.encode(videoPath, durationMs, FPS);
  if (process.env.DEMO_KEEP_FRAMES !== "1") demo.capture.discardFrames();
  console.log(`🎬 Saved ${videoPath}`);
  return videoPath;
}

export interface SplitDemoOptions {
  /** File name without extension. */
  name: string;
  startPath: string;
  left: { user: TestUser };
  right: { user: TestUser };
  /** Runs before recording, signed in on the left; returns the path both open. */
  prepare?: (leftPage: Page, info: { rightUsername: string }) => Promise<string | void>;
}

/**
 * Records two 1920x1080 browsers and fits them side by side without cropping.
 * The composite is letterboxed to 1920x1080. Cuts made by either
 * side apply to both, so the halves stay in step.
 */
export async function recordSplitDemo(
  browser: Browser,
  options: SplitDemoOptions,
  script: (left: DemoSession, right: DemoSession) => Promise<void>,
): Promise<string> {
  if (recordingSettings().framing !== "desktop") {
    throw new Error("Side-by-side coauthoring requires DEMO_FRAMING=desktop");
  }
  mkdirSync(DEMO_OUTPUT_DIR, { recursive: true });
  const contextOptions = recordingContextOptions();
  const leftState = await signedInState(browser, options.left.user, options.startPath, [], contextOptions);
  const rightState = await signedInState(browser, options.right.user, options.startPath, [], contextOptions);

  const contexts = await Promise.all([
    browser.newContext({ ...contextOptions, storageState: leftState }),
    browser.newContext({ ...contextOptions, storageState: rightState }),
  ]);
  await Promise.all(contexts.map(prepareRecordingContext));
  const [leftPage, rightPage] = await Promise.all(contexts.map((context) => context.newPage()));
  for (const page of [leftPage, rightPage]) {
    page.setDefaultNavigationTimeout(90_000);
    suppressKnownErrors(page);
  }
  const left = new DemoSession(leftPage, `${options.name}-left`, VIDEO_SIZE);
  const right = new DemoSession(rightPage, `${options.name}-right`, VIDEO_SIZE);
  left.linked = [right];
  right.linked = [left];

  let failure: unknown;
  const durations: number[] = [];
  try {
    await leftPage.goto(options.startPath, { waitUntil: "domcontentloaded" });
    // Amplify keeps the signed-in username in a LastAuthUser cookie.
    const rightUsername = (typeof rightState === "object" && rightState
      ? rightState.cookies.find((cookie) => cookie.name.endsWith(".LastAuthUser"))?.value
      : undefined) || options.right.user.username;
    const path = (await options.prepare?.(leftPage, { rightUsername: decodeURIComponent(rightUsername) })) || options.startPath;
    await Promise.all([leftPage, rightPage].map(async (page) => {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#user-button", { timeout: 60_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    }));
    await Promise.all([left.capture.start(), right.capture.start()]);
    await Promise.all([left.showPointer(), right.showPointer()]);
    await left.beat(1500);
    await script(left, right);
    await left.beat(2000);
  } catch (error) {
    failure = error;
    for (const [page, side] of [[leftPage, "left"], [rightPage, "right"]] as const) {
      await page.screenshot({ path: resolve(DEMO_OUTPUT_DIR, `${options.name}-${side}-failure.png`) }).catch(() => {});
      writeFileSync(
        resolve(DEMO_OUTPUT_DIR, `${options.name}-${side}-failure.txt`),
        await page.locator("body").ariaSnapshot().catch(() => "(no snapshot)"),
      );
    }
  } finally {
    durations.push(await left.capture.stop(), await right.capture.stop());
    await Promise.all(contexts.map((context) => context.close()));
  }
  const duration = Math.max(...durations);
  left.writeTimeline(duration);
  right.writeTimeline(duration);
  const halves = [
    resolve(DEMO_OUTPUT_DIR, ".frames", `${options.name}-left.mp4`),
    resolve(DEMO_OUTPUT_DIR, ".frames", `${options.name}-right.mp4`),
  ];
  await left.capture.encode(halves[0], duration, FPS);
  await right.capture.encode(halves[1], duration, FPS);
  const output = resolve(DEMO_OUTPUT_DIR, failure ? `${options.name}-failed-take.mp4` : `${options.name}.mp4`);
  await new Promise<void>((done, fail) => {
    const ffmpeg = spawn(process.env.DEMO_FFMPEG || "ffmpeg", [
      "-y", "-loglevel", "error", "-i", halves[0], "-i", halves[1],
      // A thin divider between the two windows.
      "-filter_complex", "[0:v]scale=960:540,drawbox=x=iw-2:y=0:w=2:h=ih:color=0x9aa3ad@1:t=fill[l];[1:v]scale=960:540[r];[l][r]hstack=inputs=2,pad=1920:1080:0:270,format=yuv420p",
      "-c:v", "libx264", "-preset", process.env.DEMO_X264_PRESET || "veryfast",
      "-crf", process.env.DEMO_CRF || "18", "-movflags", "+faststart", output,
    ], { stdio: ["ignore", "inherit", "inherit"] });
    ffmpeg.on("error", fail);
    ffmpeg.on("exit", (code) => (code === 0 ? done() : fail(new Error(`ffmpeg exited with ${code}`))));
  });
  if (process.env.DEMO_KEEP_FRAMES !== "1") {
    left.capture.discardFrames();
    right.capture.discardFrames();
  }
  if (failure) throw failure;
  console.log(`🎬 Saved ${output}`);
  return output;
}
