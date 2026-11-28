#!/usr/bin/env node
/**
 * Creates and syncs the private secrets that local development needs,
 * without ever printing them. See docs/SECRETS_SETUP.md.
 *
 *   TEST_USER_PASSWORD_SEED  The seed every seeded user's password is derived
 *                            from (amplify/seed/seed.ts, test/devCredentials.ts,
 *                            the dev quick-login route). Kept in .env.test and
 *                            .env.local, and in the sandbox.
 *   GRADING_SIGNING_SECRET   Signs server-graded verdicts in the Next server
 *                            (submitAnswer); the gradeAction Lambda checks them
 *                            with the same value. Kept in .env.local and in the
 *                            sandbox, which must match.
 *
 * Usage:
 *   node scripts/setup-secrets.mjs                  create what is missing, sync the sandbox
 *   node scripts/setup-secrets.mjs --check          report only, change nothing
 *   node scripts/setup-secrets.mjs --local-only     skip the sandbox (no AWS calls)
 *   node scripts/setup-secrets.mjs --rotate GRADING_SIGNING_SECRET
 *   node scripts/setup-secrets.mjs --hosting        a new signing secret for a deployed
 *                                                   branch, copied to the clipboard
 *   Sandbox options: --identifier <sandbox id>  --profile <aws profile>
 *
 * The local env files are the source of truth. A value missing locally is
 * taken from the sandbox when the sandbox has one, and made fresh otherwise.
 * An existing value is never replaced unless you ask with --rotate.
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AMPX_TIMEOUT_MS = 120_000;

export const SECRETS = [
  {
    name: "TEST_USER_PASSWORD_SEED",
    // The first file is where the value is read from first.
    files: [".env.test", ".env.local"],
    minLength: 16,
    rotateNote:
      "Seeded users' passwords come from this seed. Run `npm run sandbox:seed` again so " +
      "they get passwords from the new one.",
  },
  {
    name: "GRADING_SIGNING_SECRET",
    files: [".env.local"],
    minLength: 32,
    rotateNote:
      "Answers graded in the last 15 minutes and not yet saved will be refused, and " +
      "practice drills generated before now can no longer be graded on the server. " +
      "Restart `npm run dev` so the Next server picks up the new value.",
  },
];

// ── Values and env files ────────────────────────────────────────────────────

/** 48 random bytes as base64url: 64 characters, safe unquoted in env files. */
export function generateSecret() {
  return randomBytes(48).toString("base64url");
}

export function isUsableValue(value, minLength) {
  return typeof value === "string" && value.length >= minLength && !/\s/.test(value);
}

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function unquote(raw) {
  const value = raw.trim();
  const quote = value[0];
  if ((quote === "'" || quote === '"') && value.length >= 2) {
    const end = value.indexOf(quote, 1);
    if (end > 0) return value.slice(1, end);
  }
  // An unquoted value ends at an inline comment.
  return value.replace(/\s+#.*$/, "");
}

/** The value `name` is assigned in env file text (the last assignment wins). */
export function readEnvValue(text, name) {
  let value;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const match = line.match(ASSIGNMENT);
    if (match && match[1] === name) value = unquote(match[2]);
  }
  return value || undefined;
}

/** The value as it is written to an env file: quoted unless plainly safe. */
function envLiteral(value) {
  if (/^[A-Za-z0-9_\-.:/+=@]+$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  return JSON.stringify(value);
}

/** Env file text with `name` set to `value`, every other line kept as it was. */
export function setEnvValue(text, name, value) {
  const source = String(text ?? "");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.length ? source.split(/\r?\n/) : [];
  let found = false;
  const next = lines.map((line) => {
    const match = line.match(ASSIGNMENT);
    if (!match || match[1] !== name) return line;
    found = true;
    return `${name}=${envLiteral(value)}`;
  });
  if (!found) {
    if (next.length && next[next.length - 1] === "") next.pop();
    next.push(`${name}=${envLiteral(value)}`, "");
  }
  return next.join(eol);
}

// ── Sandbox (npx ampx sandbox secret) ───────────────────────────────────────

function runAmpx(args, input) {
  return new Promise((done) => {
    const npx = process.platform === "win32" ? "npx.cmd" : "npx";
    const child = spawn(npx, ["ampx", ...args], { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), AMPX_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: String(error?.message ?? error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
    // `secret set` reads the value from stdin when it is not a terminal. No
    // trailing newline: it would become part of the secret.
    child.stdin.end(input ?? "");
  });
}

const stripAnsi = (text) => String(text).replace(/\x1b\[[0-9;]*m/g, "");

/** A short, value-free reason an ampx call failed. */
function failure(result) {
  const line = stripAnsi(`${result.stderr}\n${result.stdout}`)
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part && !/^value:/i.test(part));
  return line ? line.slice(0, 200) : `ampx exited with code ${result.code}`;
}

/** { value }, { missing: true } or { error }. The value is never printed. */
async function getSandboxSecret(name, sandboxArgs) {
  const result = await runAmpx(["sandbox", "secret", "get", name, ...sandboxArgs]);
  if (result.code === 0) {
    const match = stripAnsi(result.stdout).match(/^value: (.*)$/m);
    return match ? { value: match[1] } : { error: "ampx printed no value" };
  }
  const output = stripAnsi(`${result.stderr}\n${result.stdout}`);
  if (/credential|ExpiredToken|AccessDenied|UnrecognizedClient|security token|sso/i.test(output)) {
    return { error: failure(result) };
  }
  if (/ParameterNotFound|not\s*found|does not exist/i.test(output)) return { missing: true };
  return { error: failure(result) };
}

async function setSandboxSecret(name, value, sandboxArgs) {
  const result = await runAmpx(["sandbox", "secret", "set", name, ...sandboxArgs], value);
  return result.code === 0 ? { ok: true } : { error: failure(result) };
}

// ── Local files ─────────────────────────────────────────────────────────────

/** True when git ignores the file, so writing a secret into it is safe. */
function isGitIgnored(file) {
  const result = spawnSync("git", ["check-ignore", "-q", file], { cwd: ROOT });
  return result.status === 0;
}

function readLocal(file, name) {
  const path = join(ROOT, file);
  if (!existsSync(path)) return { file, path, exists: false, text: "", value: undefined };
  const text = readFileSync(path, "utf8");
  return { file, path, exists: true, text, value: readEnvValue(text, name) };
}

// ── Commands ────────────────────────────────────────────────────────────────

export function parseArgs(argv) {
  const options = { check: false, localOnly: false, hosting: false, print: false, rotate: new Set(), sandboxArgs: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") options.check = true;
    else if (arg === "--local-only") options.localOnly = true;
    else if (arg === "--hosting") options.hosting = true;
    else if (arg === "--print") options.print = true;
    else if (arg === "--rotate") {
      const name = argv[++i];
      if (!SECRETS.some((secret) => secret.name === name)) {
        throw new Error(`--rotate needs one of: ${SECRETS.map((s) => s.name).join(", ")}`);
      }
      options.rotate.add(name);
    } else if (arg === "--identifier" || arg === "--profile") {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} needs a value`);
      options.sandboxArgs.push(arg, value);
    } else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (options.check && options.rotate.size) throw new Error("--check changes nothing, so it cannot --rotate");
  return options;
}

async function setUpSecret(secret, options, log) {
  const { name, files, minLength } = secret;
  const locals = files.map((file) => readLocal(file, name));
  const notes = [];
  const rotating = options.rotate.has(name);

  const distinct = [...new Set(locals.map((l) => l.value).filter(Boolean))];
  if (distinct.length > 1) {
    notes.push(`${files.join(" and ")} held different values; ${locals.find((l) => l.value)?.file} wins`);
  }
  let value = rotating ? undefined : locals.find((l) => l.value)?.value;
  let source = value ? "local" : undefined;
  if (value && !isUsableValue(value, minLength)) {
    log(`✗ ${name}: the value in ${locals.find((l) => l.value)?.file} is shorter than ${minLength} characters or has spaces. Replace it with --rotate ${name}.`);
    return false;
  }

  let sandbox;
  if (!options.localOnly) {
    sandbox = await getSandboxSecret(name, options.sandboxArgs);
    if (!value && !rotating && sandbox.value && isUsableValue(sandbox.value, minLength)) {
      value = sandbox.value;
      source = "sandbox";
    }
  }

  if (options.check) {
    const where = locals.map((l) => `${l.file}: ${l.value ? "set" : l.exists ? "missing" : "no file"}`).join(", ");
    const remote = options.localOnly
      ? "sandbox: not checked"
      : sandbox.error
        ? `sandbox: could not check (${sandbox.error})`
        : sandbox.missing
          ? "sandbox: missing"
          : `sandbox: ${sandbox.value === value ? "matches" : value ? "DIFFERENT" : "set"}`;
    const ok =
      locals.every((l) => l.value && l.value === value) &&
      (options.localOnly || (!sandbox.error && sandbox.value === value));
    log(`${ok ? "✓" : "✗"} ${name}: ${where}; ${remote}${notes.length ? `; ${notes.join("; ")}` : ""}`);
    return ok;
  }

  if (!value) {
    value = generateSecret();
    source = rotating ? "rotated" : "new";
  }

  const done = [];
  for (const local of locals) {
    if (local.value === value) continue;
    if (!isGitIgnored(local.file)) {
      log(`✗ ${name}: ${local.file} is not ignored by git, so the secret was not written there.`);
      return false;
    }
    writeFileSync(local.path, setEnvValue(local.text, name, value), { mode: 0o600 });
    done.push(`wrote ${local.file}`);
  }

  if (!options.localOnly) {
    if (sandbox.error) {
      log(`✗ ${name}: could not reach the sandbox (${sandbox.error}). Local files are set; rerun when AWS credentials work, or use --local-only.`);
      return false;
    }
    if (sandbox.value !== value) {
      const set = await setSandboxSecret(name, value, options.sandboxArgs);
      if (set.error) {
        log(`✗ ${name}: setting the sandbox secret failed (${set.error}).`);
        return false;
      }
      done.push(sandbox.missing ? "set it in the sandbox" : "updated the sandbox to match");
    }
  }

  const origin = {
    local: "kept the existing value",
    sandbox: "copied the value from the sandbox",
    new: "made a new value",
    rotated: "made a new value (rotated)",
  }[source];
  log(`✓ ${name}: ${origin}${done.length ? `, ${done.join(", ")}` : ", nothing to change"}${notes.length ? ` (${notes.join("; ")})` : ""}.`);
  if (rotating) log(`  Note: ${secret.rotateNote}`);
  return true;
}

function copyToClipboard(text) {
  const tools =
    process.platform === "darwin"
      ? [["pbcopy", []]]
      : process.platform === "win32"
        ? [["clip", []]]
        : [["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["xsel", ["--clipboard", "--input"]]];
  for (const [command, args] of tools) {
    const result = spawnSync(command, args, { input: text });
    if (result.status === 0) return true;
  }
  return false;
}

function hosting(options, log) {
  const value = generateSecret();
  if (options.print) {
    log(value);
  } else if (!copyToClipboard(value)) {
    log("✗ No clipboard tool found (pbcopy, clip, wl-copy, xclip or xsel). Rerun with --hosting --print to show the value instead.");
    return false;
  } else {
    log("✓ A new GRADING_SIGNING_SECRET is on your clipboard. It was not printed or saved anywhere.");
  }
  log(
    [
      "",
      "For the deployed branch, in the Amplify console, use this same value twice:",
      "  1. As a backend secret named GRADING_SIGNING_SECRET (the gradeAction Lambda reads it).",
      "  2. As an environment variable named GRADING_SIGNING_SECRET (amplify.yml writes it into",
      "     .env.production so the Next server can sign verdicts).",
      "Then redeploy the branch. Use a different value for each branch.",
    ].join("\n"),
  );
  return true;
}

function usage(log) {
  log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*\n/, "").replace(/^ \* ?/gm, ""));
}

export async function main(argv = process.argv.slice(2), log = console.log) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    log(`✗ ${error.message}`);
    return 2;
  }
  if (options.help) {
    usage(log);
    return 0;
  }
  if (options.hosting) return hosting(options, log) ? 0 : 1;

  let ok = true;
  for (const secret of SECRETS) {
    ok = (await setUpSecret(secret, options, log)) && ok;
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code));
}
