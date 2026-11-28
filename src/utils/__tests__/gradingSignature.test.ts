import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answerDigest,
  canonicalDigest,
  exactDigest,
  isSignedDrillContent,
  signDrillContent,
  GRADING_TOKEN_TTL_MS,
  GradingSignatureError,
  signSummary,
  signVerdict,
  verifySummaryToken,
  verifyVerdictToken,
} from "../gradingSignature";

const SECRET = "test-grading-secret-0123456789abcdef";

const verdict = {
  kind: "verdict" as const,
  sub: "student-1",
  unitId: "unit-1",
  blockRef: "block-1",
  blockType: "answer" as const,
  questionKey: "0",
  questionCount: 2,
  unitBlockCount: 3,
  inputMethod: "text",
  answerDigest: answerDigest("text", "Dog"),
  correct: true,
  verdict: "correct" as const,
  score: 100,
  needsReview: false,
};

describe("gradingSignature", () => {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env.GRADING_SIGNING_SECRET;
    process.env.GRADING_SIGNING_SECRET = SECRET;
  });
  afterEach(() => {
    process.env.GRADING_SIGNING_SECRET = previous;
  });

  it("round-trips a verdict", () => {
    const token = signVerdict(verdict, 1_000);
    const payload = verifyVerdictToken(token, 2_000);
    expect(payload).toMatchObject({ ...verdict, v: 1, iat: 1_000 });
    expect(payload.exp).toBe(1_000 + GRADING_TOKEN_TTL_MS);
    expect(typeof payload.nonce).toBe("string");
  });

  it("rejects a changed payload", () => {
    const token = signVerdict(verdict, 1_000);
    const [body, mac] = token.split(".");
    const forged = JSON.parse(Buffer.from(body, "base64url").toString());
    forged.correct = true;
    forged.score = 100;
    forged.questionKey = "1";
    const tampered = `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${mac}`;
    expect(() => verifyVerdictToken(tampered, 2_000)).toThrow(GradingSignatureError);
  });

  it("rejects a token signed with another secret", () => {
    const token = signVerdict(verdict, 1_000);
    process.env.GRADING_SIGNING_SECRET = "another-secret-0123456789abcdefghij";
    expect(() => verifyVerdictToken(token, 2_000)).toThrow(/signature/);
  });

  it("rejects an expired token", () => {
    const token = signVerdict(verdict, 1_000);
    expect(() => verifyVerdictToken(token, 1_000 + GRADING_TOKEN_TTL_MS + 1)).toThrow(/expired/);
  });

  it("refuses to sign or verify without a long enough secret", () => {
    process.env.GRADING_SIGNING_SECRET = "short";
    expect(() => signVerdict(verdict)).toThrow(/not configured/);
    delete process.env.GRADING_SIGNING_SECRET;
    expect(() => verifyVerdictToken("a.b")).toThrow(/not configured/);
  });

  it("does not accept a summary token as a verdict, or the reverse", () => {
    const summary = signSummary(
      { kind: "summary", sub: "student-1", gradeId: "g", digest: exactDigest("{}") },
      1_000,
    );
    expect(() => verifyVerdictToken(summary, 2_000)).toThrow(/Not a verdict/);
    expect(verifySummaryToken(summary, 2_000).gradeId).toBe("g");
    expect(() => verifySummaryToken(signVerdict(verdict, 1_000), 2_000)).toThrow(/Not a summary/);
  });

  it("rejects malformed tokens", () => {
    for (const bad of [undefined, 42, "", "abc", "a.b.c"]) {
      expect(() => verifyVerdictToken(bad as any)).toThrow(GradingSignatureError);
    }
  });

  it("recognizes only drill content the server signed, in any key order", () => {
    const blocks = [{ type: "quiz", instruction: "Pick", choices: [{ choice: "a", correct: true }] }];
    const token = signDrillContent({ kind: "drill", unitId: "unit-1", digest: canonicalDigest(blocks) }, 1_000);
    // DynamoDB may return the stored JSON with its keys reordered.
    const stored = [{ choices: [{ correct: true, choice: "a" }], instruction: "Pick", type: "quiz" }];
    expect(isSignedDrillContent(token, "unit-1", stored, 2_000)).toBe(true);
    // Edited content, another unit, or a token of another kind is refused.
    const edited = [{ ...blocks[0], choices: [{ choice: "a", correct: false }] }];
    expect(isSignedDrillContent(token, "unit-1", edited, 2_000)).toBe(false);
    expect(isSignedDrillContent(token, "unit-2", blocks, 2_000)).toBe(false);
    expect(isSignedDrillContent(signVerdict(verdict, 1_000), "unit-1", blocks, 2_000)).toBe(false);
    expect(isSignedDrillContent(undefined, "unit-1", blocks, 2_000)).toBe(false);
    // A drill grant is never accepted as a verdict.
    expect(() => verifyVerdictToken(token, 2_000)).toThrow(/Not a verdict/);
    // Drills stay gradable long after they were generated.
    expect(isSignedDrillContent(token, "unit-1", blocks, 1_000 + 300 * 24 * 60 * 60 * 1000)).toBe(true);
  });

  it("digests answers ignoring case and outer whitespace", () => {
    expect(answerDigest("text", "  Dog ")).toBe(answerDigest("text", "dog"));
    expect(answerDigest("text", "dog")).not.toBe(answerDigest("choice", "dog"));
    expect(answerDigest("text", "dog")).not.toBe(answerDigest("text", "cat"));
  });
});
