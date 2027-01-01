import { afterEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { recordingSettings } from "../e2e/demos/recordingConfig.cjs";
import { easeIntoView } from "../e2e/demos/demoCursor";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("themed demo outputs", () => {
  it("isolates handoffs and video outputs by theme under the selected root", () => {
    const root = resolve("test-results/theme-test");
    const light = recordingSettings({ DEMO_OUTPUT_ROOT: root, DEMO_THEME: "light" });
    const dark = recordingSettings({ DEMO_OUTPUT_ROOT: root, DEMO_THEME: "dark" });
    expect(light.outputDir).toBe(resolve(root, "desktop", "light"));
    expect(dark.outputDir).toBe(resolve(root, "desktop", "dark"));
  });

  it("isolates mobile takes and selects portrait dimensions", () => {
    const root = resolve("test-results/theme-test");
    const mobile = recordingSettings({ DEMO_OUTPUT_ROOT: root, DEMO_FRAMING: "mobile", DEMO_THEME: "dark" });
    expect(mobile.outputDir).toBe(resolve(root, "mobile", "dark"));
    expect(mobile.size).toEqual({ width: 430, height: 932 });
    expect(recordingSettings({}).size).toEqual({ width: 1920, height: 1080 });
  });

  it("rejects invalid framing", () => {
    expect(() => recordingSettings({ DEMO_FRAMING: "tablet" })).toThrow("DEMO_FRAMING must be desktop or mobile");
  });

  it.each(["system", "", "../dark"])("rejects ambiguous or invalid themes: %s", (theme) => {
    expect(() => recordingSettings({ DEMO_THEME: theme })).toThrow("DEMO_THEME must be light or dark");
  });
});

describe("active-panel framing", () => {
  const setup = () => {
    vi.stubGlobal("innerHeight", 1080);
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    scroller.scrollTop = 400;
    Object.defineProperties(scroller, {
      scrollHeight: { value: 3000 },
      clientHeight: { value: 700 },
    });
    scroller.getBoundingClientRect = () => new DOMRect(0, 150, 1000, 700);
    const panel = document.createElement("section");
    panel.getBoundingClientRect = () => new DOMRect(0, 650 - scroller.scrollTop, 900, 200);
    scroller.append(panel);
    document.body.append(scroller);
    return { scroller, panel };
  };
  const options = { block: "center" as const, marginTop: 150, marginBottom: 70, pace: 0 };

  it("centers an already visible panel inside its scroll container", async () => {
    const { scroller, panel } = setup();
    expect(await easeIntoView(panel, options)).toBe(true);
    expect(scroller.scrollTop).toBe(250);
    const box = panel.getBoundingClientRect();
    expect(box.top + box.height / 2).toBe(500);
  });

  it("keeps a visible click target stationary and reframes expanded feedback", async () => {
    const { scroller, panel } = setup();
    expect(await easeIntoView(panel, { ...options, onlyIfNeeded: true })).toBe(false);
    expect(scroller.scrollTop).toBe(400);
    panel.getBoundingClientRect = () => new DOMRect(0, 950 - scroller.scrollTop, 900, 400);
    expect(await easeIntoView(panel, options)).toBe(true);
    const box = panel.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(150);
    expect(box.bottom).toBeLessThanOrEqual(850);
    expect(box.top + box.height / 2).toBe(500);
  });
});
