import { resolve } from "node:path";

export const VIDEO_SIZE = { width: 1920, height: 1080 };

/** @param {Record<string, string | undefined>} env */
export function recordingSettings(env = process.env) {
  const theme = env.DEMO_THEME ?? "light";
  if (theme !== "light" && theme !== "dark") {
    throw new Error(`DEMO_THEME must be light or dark, received ${JSON.stringify(theme)}`);
  }
  const root = resolve(env.DEMO_OUTPUT_ROOT ?? resolve(import.meta.dirname, "../../../test-results/demos"));
  return { theme, outputDir: resolve(root, theme) };
}
