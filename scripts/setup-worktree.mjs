#!/usr/bin/env node
/**
 * Makes a git worktree ready to run: links the big folders and copies the
 * local setup files that Git ignores, all from the main checkout.
 *
 *   node scripts/setup-worktree.mjs feature/my-change   # create and fill
 *   node scripts/setup-worktree.mjs path/to/worktree    # fill an existing one
 *   node scripts/setup-worktree.mjs                     # fill the current one
 *
 * New worktrees go in .worktrees/<branch, with / as ->.
 *
 *   --from <ref>   where a new branch starts (default: origin/main)
 *   --dry-run      say what would happen and change nothing
 *
 * It never overwrites a file, so it is safe to run again.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

/** Linked only when the worktree wants the same packages as the main checkout. */
const PACKAGE_LINKS = ["node_modules", "amplify/node_modules"];
const LINKS = [".native-vocabulary-models"];

/** Copied, so a worktree can change its own. Root .env* files are added below. */
const COPIES = [
  "amplify_outputs.json",
  "amplify/amplify_outputs.json",
  "amplify/.config/local-aws-info.json",
  "amplify/.config/local-env-info.json",
  "amplify/functions/documentAnalysis/html-to-text.d.ts",
  "certificates",
  "test/certificates",
  "src/amplifyconfiguration.json",
  "src/aws-exports.js",
  "src/context/context-modules.d.ts",
  "src/context/unitContext.d.ts",
  // npm install makes these; linked packages mean it never runs here.
  "public/cmaps",
  "public/standard_fonts",
  "public/pdf.worker.min.mjs",
];

/** .gitignore's "folder/" rules do not match a link to a folder. */
const EXCLUDES = ["/.worktrees/", "/.native-vocabulary-models"];

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024, // package-lock.json is over the 1 MB default
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const succeeds = (cwd, ...args) => {
  try {
    git(cwd, ...args);
    return true;
  } catch {
    return false;
  }
};

/** True for a broken link too, which existsSync calls missing. */
const taken = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

const worktreeRoot = (path) => realpathSync(git(path, "rev-parse", "--show-toplevel"));

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string", default: "origin/main" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  if (positionals.length > 1) throw new Error("Give one branch or folder.");
  const dryRun = values["dry-run"];
  const say = (verb, what) =>
    console.log(`${dryRun ? "would " : ""}${verb.padEnd(7)}${what}`);

  const gitDir = realpathSync(
    resolve(git(process.cwd(), "rev-parse", "--git-common-dir")),
  );
  const source = dirname(gitDir);

  const target = positionals[0];
  let worktree;
  if (!target) {
    worktree = worktreeRoot(process.cwd());
  } else if (existsSync(resolve(target, ".git"))) {
    worktree = worktreeRoot(resolve(target));
    const theirs = realpathSync(
      resolve(worktree, git(worktree, "rev-parse", "--git-common-dir")),
    );
    if (theirs !== gitDir) throw new Error(`${target} belongs to another repo.`);
  } else {
    if (!succeeds(source, "check-ref-format", "--branch", target)) {
      throw new Error(`${target} is neither a worktree nor a valid branch name.`);
    }
    worktree = join(source, ".worktrees", target.replaceAll("/", "-"));
    if (!existsSync(join(worktree, ".git"))) {
      const exists = succeeds(
        source, "show-ref", "--verify", "--quiet", `refs/heads/${target}`,
      );
      say("create", `${relative(source, worktree)} (${target}${exists ? "" : ` from ${values.from}`})`);
      if (!dryRun) {
        git(
          source, "worktree", "add",
          ...(exists
            ? [worktree, target]
            : ["--no-track", "-b", target, worktree, values.from]),
        );
      }
    } else if (git(worktree, "branch", "--show-current") !== target) {
      throw new Error(`${worktree} is already checked out on a different branch.`);
    }
  }
  if (worktree === source) {
    throw new Error(
      "This is the main checkout. Name a branch or a worktree to set up.",
    );
  }

  const excludeFile = join(gitDir, "info", "exclude");
  const excluded = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
  const missing = EXCLUDES.filter((line) => !excluded.split("\n").includes(line));
  if (missing.length) {
    say("ignore", missing.join(", "));
    if (!dryRun) {
      mkdirSync(dirname(excludeFile), { recursive: true });
      const newline = excluded && !excluded.endsWith("\n") ? "\n" : "";
      appendFileSync(excludeFile, `${newline}${missing.join("\n")}\n`);
    }
  }

  const place = (path, verb, action) => {
    const from = join(source, path);
    const to = join(worktree, path);
    if (!existsSync(from)) return;
    if (taken(to)) return console.log(`kept   ${path}`);
    say(verb, path);
    if (dryRun) return;
    mkdirSync(dirname(to), { recursive: true });
    action(from, to);
  };
  const link = (from, to) => symlinkSync(from, to, "dir");
  const copy = (from, to) =>
    cpSync(from, to, { recursive: true, preserveTimestamps: true });

  // In a dry run the new worktree's lockfile does not exist yet: read the ref.
  const lockfile = existsSync(join(worktree, "package-lock.json"))
    ? readFileSync(join(worktree, "package-lock.json"), "utf8").trim()
    : dryRun && target && !existsSync(worktree)
      ? git(source, "show", `${succeeds(source, "show-ref", "--verify", "--quiet", `refs/heads/${target}`) ? target : values.from}:package-lock.json`)
      : null;
  const samePackages =
    lockfile !== null &&
    lockfile === readFileSync(join(source, "package-lock.json"), "utf8").trim();
  if (samePackages) {
    for (const path of PACKAGE_LINKS) place(path, "link", link);
  } else if (!taken(join(worktree, "node_modules"))) {
    console.warn(
      "Not linking node_modules: this branch needs different packages from the main checkout. Run npm ci in the worktree.",
    );
  }

  for (const path of LINKS) place(path, "link", link);
  const envFiles = readdirSync(source).filter((name) => name.startsWith(".env"));
  for (const path of [...envFiles, ...COPIES]) place(path, "copy", copy);

  console.log(`\n${dryRun ? "Nothing was changed." : `Ready: ${worktree}`}`);
  if (samePackages) {
    console.log(
      "node_modules is shared with the main checkout, so do not run npm install or npm ci here.\nIf this branch needs other packages, delete the node_modules link first (rm node_modules, no slash).",
    );
  }
  console.log(
    "The copied amplify_outputs.json points at the main checkout's backend. Seeding from here wipes that backend.",
  );
}

try {
  main();
} catch (error) {
  console.error(error.stderr?.toString().trim() || error.message);
  process.exitCode = 1;
}
