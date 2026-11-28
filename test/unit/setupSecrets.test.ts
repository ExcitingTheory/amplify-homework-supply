/**
 * scripts/setup-secrets.mjs: reading and writing env files without
 * disturbing other lines, the values it makes, and its options.
 * (Its sandbox calls run `npx ampx`, so they are not exercised here.)
 */
import { describe, expect, it } from "vitest";
import {
  generateSecret,
  isUsableValue,
  main,
  parseArgs,
  readEnvValue,
  setEnvValue,
} from "../../scripts/setup-secrets.mjs";

describe("setup-secrets", () => {
  it("reads quoted, exported and commented assignments; the last one wins", () => {
    const text = [
      "# comment",
      "OTHER=1",
      "export GRADING_SIGNING_SECRET='first value'",
      'GRADING_SIGNING_SECRET="second"',
      "TEST_USER_PASSWORD_SEED=plain-value # note",
    ].join("\n");
    expect(readEnvValue(text, "GRADING_SIGNING_SECRET")).toBe("second");
    expect(readEnvValue(text, "TEST_USER_PASSWORD_SEED")).toBe("plain-value");
    expect(readEnvValue(text, "MISSING")).toBeUndefined();
    expect(readEnvValue("EMPTY=\n", "EMPTY")).toBeUndefined();
  });

  it("replaces a value in place and keeps every other line", () => {
    const text = "A=1\r\nGRADING_SIGNING_SECRET=old\r\nB=2\r\n";
    expect(setEnvValue(text, "GRADING_SIGNING_SECRET", "new_value-1")).toBe(
      "A=1\r\nGRADING_SIGNING_SECRET=new_value-1\r\nB=2\r\n",
    );
  });

  it("appends a missing value, and quotes values that need it", () => {
    expect(setEnvValue("A=1", "S", "abc")).toBe("A=1\nS=abc\n");
    expect(setEnvValue("", "S", "abc")).toBe("S=abc\n");
    expect(setEnvValue("A=1\n", "S", "has#hash")).toBe("A=1\nS='has#hash'\n");
    expect(readEnvValue(setEnvValue("", "S", "it's"), "S")).toBe("it's");
  });

  it("makes long random values that are safe unquoted", () => {
    const a = generateSecret();
    const b = generateSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(a).not.toBe(b);
    expect(isUsableValue(a, 32)).toBe(true);
    expect(isUsableValue("short", 32)).toBe(false);
    expect(isUsableValue("x".repeat(40) + " y", 32)).toBe(false);
  });

  it("checks its options", async () => {
    expect(parseArgs(["--check", "--profile", "dev"])).toMatchObject({
      check: true,
      sandboxArgs: ["--profile", "dev"],
    });
    expect(parseArgs(["--rotate", "GRADING_SIGNING_SECRET"]).rotate.has("GRADING_SIGNING_SECRET")).toBe(true);
    expect(() => parseArgs(["--rotate", "OPENAI_API_KEY"])).toThrow(/--rotate needs one of/);
    expect(() => parseArgs(["--check", "--rotate", "GRADING_SIGNING_SECRET"])).toThrow(/cannot --rotate/);
    const lines: string[] = [];
    expect(await main(["--nope"], (line: string) => lines.push(line))).toBe(2);
    expect(lines[0]).toMatch(/Unknown option/);
  });
});
