// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(__dirname, "../../scripts/setup-worktree.mjs");
let repo: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const setup = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
const isLink = (path: string) => lstatSync(path).isSymbolicLink();

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "worktree-")));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  writeFileSync(
    join(repo, ".gitignore"),
    "node_modules\n.env*\namplify_outputs*\n.native-vocabulary-models/\n",
  );
  // As big as the real one, which is over Node's default output limit.
  writeFileSync(
    join(repo, "package-lock.json"),
    JSON.stringify({ v: 1, pad: "x".repeat(2 * 1024 * 1024) }),
  );
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "start");
  for (const folder of ["node_modules", ".native-vocabulary-models"]) {
    mkdirSync(join(repo, folder));
    writeFileSync(join(repo, folder, "file"), "x");
  }
  writeFileSync(join(repo, ".env.local"), "FROM=main\n");
  writeFileSync(join(repo, "amplify_outputs.json"), "{}");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("setup-worktree", () => {
  it("creates a worktree that is filled and clean", () => {
    const result = setup(repo, "fix/thing", "--from", "main");
    expect(result.stderr).toBe("");
    const tree = join(repo, ".worktrees/fix-thing");
    expect(git(tree, "branch", "--show-current")).toBe("fix/thing");
    expect(isLink(join(tree, "node_modules"))).toBe(true);
    expect(isLink(join(tree, ".native-vocabulary-models"))).toBe(true);
    expect(isLink(join(tree, ".env.local"))).toBe(false);
    expect(existsSync(join(tree, "amplify_outputs.json"))).toBe(true);
    expect(git(tree, "status", "--porcelain")).toBe("");
    expect(git(repo, "status", "--porcelain")).toBe("");
  });

  it("keeps the worktree's own files when run again from inside it", () => {
    setup(repo, "fix/thing", "--from", "main");
    const tree = join(repo, ".worktrees/fix-thing");
    writeFileSync(join(tree, ".env.local"), "FROM=worktree\n");
    expect(setup(tree).status).toBe(0);
    expect(readFileSync(join(tree, ".env.local"), "utf8")).toBe("FROM=worktree\n");
    const exclude = readFileSync(join(repo, ".git/info/exclude"), "utf8");
    expect(exclude.split("/.worktrees/")).toHaveLength(2);
  });

  it("does not link packages for a branch that needs different ones", () => {
    git(repo, "switch", "-qc", "deps");
    writeFileSync(join(repo, "package-lock.json"), '{"v":2}\n');
    git(repo, "commit", "-qam", "deps");
    git(repo, "switch", "-q", "main");
    const result = setup(repo, "deps");
    expect(result.stderr).toContain("npm ci");
    expect(existsSync(join(repo, ".worktrees/deps/node_modules"))).toBe(false);
    expect(existsSync(join(repo, ".worktrees/deps/.env.local"))).toBe(true);
  });

  it("changes nothing in a dry run or on the main checkout", () => {
    const dry = setup(repo, "fix/thing", "--from", "main", "--dry-run");
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain("would link   node_modules");
    expect(existsSync(join(repo, ".worktrees"))).toBe(false);
    expect(git(repo, "branch", "--list", "fix/thing")).toBe("");
    const onMain = setup(repo);
    expect(onMain.status).toBe(1);
    expect(onMain.stderr).toContain("main checkout");
  });
});
