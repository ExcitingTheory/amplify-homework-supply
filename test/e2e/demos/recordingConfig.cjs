const { resolve } = require("node:path");

const DESKTOP_SIZE = { width: 1920, height: 1080 };
const MOBILE_SIZE = { width: 430, height: 932 };

/** @param {Record<string, string | undefined>} env */
function recordingSettings(env = process.env) {
  const theme = env.DEMO_THEME ?? "light";
  if (theme !== "light" && theme !== "dark") {
    throw new Error(`DEMO_THEME must be light or dark, received ${JSON.stringify(theme)}`);
  }
  const framing = env.DEMO_FRAMING ?? "desktop";
  if (framing !== "desktop" && framing !== "mobile") {
    throw new Error(`DEMO_FRAMING must be desktop or mobile, received ${JSON.stringify(framing)}`);
  }
  const root = resolve(env.DEMO_OUTPUT_ROOT ?? resolve(__dirname, "../../../test-results/demos"));
  const size = framing === "mobile" ? MOBILE_SIZE : DESKTOP_SIZE;
  return { theme, framing, size, outputDir: resolve(root, framing, theme) };
}

exports.recordingSettings = recordingSettings;
exports.VIDEO_SIZE = recordingSettings().size;
