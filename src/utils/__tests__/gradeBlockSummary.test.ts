import { describe, expect, it } from "vitest";
import {
  decideGrade,
  sanitizeBlockState,
  type GradedResponseFacts,
} from "../gradeBlockSummary";

const r = (fields: Partial<GradedResponseFacts>): GradedResponseFacts => ({
  blockKey: "b",
  questionKey: "0",
  verdict: "CORRECT",
  correct: true,
  score: 100,
  ...fields,
});

describe("gradeBlockSummary", () => {
  it("strips every score-bearing field the browser sends", () => {
    const state = sanitizeBlockState({
      complete: true,
      accuracy: 1,
      score: 100,
      results: { q: { answer: true } },
      feedback: { 0: { answer: true } },
      tabIndex: "easy",
      easy: { complete: true, accuracy: 1, verifiedAnswers: ["a"], attemptedAnswers: { a: ["a"] } },
      cues: { c1: { score: 100, transcript: "hi", slide: { accuracy: 100, complete: true, blocks: { n: { complete: true, accuracy: 1, note: "x" } } } } },
    });
    expect(state).toEqual({
      tabIndex: "easy",
      easy: { attemptedAnswers: { a: ["a"] } },
      cues: { c1: { transcript: "hi", slide: { blocks: { n: { note: "x" } } } } },
    });
  });

  it("cannot be completed by display state alone", () => {
    const decided = decideGrade(
      { fake: { complete: true, accuracy: 1 }, other: { complete: true, accuracy: 100 } },
      [],
      2,
    );
    expect(decided.complete).toBe(false);
    expect(decided.accuracy).toBeNull();
    expect(decided.data.fake).toEqual({});
  });

  it("scores answer blocks from verified responses only", () => {
    const decided = decideGrade(
      { b: { feedback: { 0: { answer: true }, 1: { answer: true } } } },
      [
        r({ blockType: "answer", questionCount: 2, questionKey: "0", reason: "Yes" }),
        r({ blockType: "answer", questionCount: 2, questionKey: "1", verdict: null, correct: true }),
      ],
      1,
    );
    expect(decided.data.b).toMatchObject({
      complete: false,
      accuracy: 50,
      totalWords: 2,
      correctCount: 1,
      answeredCount: 1,
      feedback: { 0: { answer: true, reason: "Yes", verdict: "correct" } },
    });
    expect(decided.data.b.feedback[1]).toBeUndefined();
  });

  it("completes the unit when every graded block is complete", () => {
    const decided = decideGrade(
      {},
      [
        r({ blockKey: "a", blockRef: "A", blockType: "custom-answer", questionCount: 1, questionKey: "q1" }),
        r({ blockKey: "c", blockRef: "C", blockType: "custom-ai", questionCount: 2, questionKey: "q1", score: 80 }),
        r({ blockKey: "c", blockRef: "C", blockType: "custom-ai", questionCount: 2, questionKey: "q2", score: 60, correct: false, verdict: "INCORRECT" }),
      ],
      2,
    );
    expect(decided.data.a).toMatchObject({ complete: true, accuracy: 1 });
    expect(decided.data.c).toMatchObject({ complete: true, accuracy: 0.7, score: 70 });
    expect(decided.complete).toBe(true);
    expect(decided.accuracy).toBeCloseTo(85);
  });

  it("counts one block saved under two keys once", () => {
    const decided = decideGrade(
      {},
      [
        r({ blockKey: "old", blockRef: "Q", blockType: "custom-answer", questionCount: 1, questionKey: "q" }),
        r({ blockKey: "new", blockRef: "Q", blockType: "custom-answer", questionCount: 1, questionKey: "q" }),
      ],
      2,
    );
    expect(decided.completedBlocks).toBe(1);
    expect(decided.complete).toBe(false);
  });

  it("does not count blocks on call-response slides toward the unit", () => {
    const decided = decideGrade(
      { n: { complete: true, accuracy: 1 } },
      [
        r({
          blockKey: "n",
          blockRef: "N",
          parentBlockRef: "CR",
          parentQuestionKey: "r1",
          blockType: "custom-answer",
          questionCount: 1,
          questionKey: "q",
        }),
      ],
      1,
    );
    // Kept inside its cue's slide, not as a unit block of its own.
    expect(decided.data.n).toBeUndefined();
    expect(decided.data.CR.cues.r1.slide.blocks.n).toMatchObject({ complete: true, accuracy: 1 });
    expect(decided.complete).toBe(false);
    expect(decided.completedBlocks).toBe(0);
  });

  it("scores a cue with a graded slide from its spoken score and its slide", () => {
    const spoken = (questionKey: string, score: number, slideBlockCount?: number) =>
      r({
        blockKey: "CR",
        blockRef: "CR",
        blockType: "call-response",
        questionCount: 2,
        questionKey,
        score,
        ...(slideBlockCount ? { slideBlockCount } : {}),
      });
    const onSlide = (blockKey: string, fields: Partial<GradedResponseFacts>) =>
      r({ blockKey, blockRef: blockKey, parentBlockRef: "CR", parentQuestionKey: "r1", ...fields });

    const halfway = decideGrade(
      {},
      [
        spoken("r1", 80, 2),
        spoken("r2", 90),
        onSlide("quiz1", { blockType: "quiz", questionCount: 1, questionKey: "0", text: "A", selected: true }),
      ],
      1,
    );
    // One of the slide's two blocks is done: the cue is not complete.
    expect(halfway.data.CR.cues.r1.slide).toMatchObject({ accuracy: 50, complete: false });
    expect(halfway.data.CR.complete).toBe(false);

    const done = decideGrade(
      {},
      [
        spoken("r1", 80, 2),
        spoken("r2", 90),
        onSlide("quiz1", { blockType: "quiz", questionCount: 1, questionKey: "0", text: "A", selected: true }),
        onSlide("ans1", { blockType: "custom-answer", questionCount: 2, questionKey: "q1" }),
        onSlide("ans1", { blockType: "custom-answer", questionCount: 2, questionKey: "q2", correct: false, verdict: "INCORRECT" }),
      ],
      1,
    );
    // Slide: quiz 100%, answers 50% -> 75. Cue r1: (80 + 75) / 2 = 78.
    expect(done.data.CR.cues.r1.slide).toMatchObject({ accuracy: 75, complete: true });
    expect(done.data.CR).toMatchObject({ complete: true, accuracy: Math.round((78 + 90) / 2) });
    expect(done.complete).toBe(true);
    expect(done.accuracy).toBeCloseTo(84);
  });

  it("ignores slide scores the browser sends for a cue", () => {
    const decided = decideGrade(
      { CR: { cues: { r1: { slide: { accuracy: 100, complete: true, blocks: { x: { complete: true, accuracy: 1 } } } } } } },
      [r({ blockKey: "CR", blockRef: "CR", blockType: "call-response", questionCount: 1, questionKey: "r1", score: 60, slideBlockCount: 1 })],
      1,
    );
    expect(decided.data.CR.cues.r1.slide).toMatchObject({ accuracy: 0, complete: false });
    expect(decided.data.CR).toMatchObject({ complete: false, accuracy: 30 });
  });

  it("scores quizzes from ticked options", () => {
    const decided = decideGrade(
      {},
      [
        r({ blockType: "quiz", questionCount: 2, questionKey: "0", text: "A", selected: true }),
        r({ blockType: "quiz", questionCount: 2, questionKey: "1", text: "B", selected: true, correct: false, verdict: "INCORRECT" }),
        r({ blockType: "quiz", questionCount: 2, questionKey: "2", text: "C", selected: false }),
      ],
      1,
    );
    expect(decided.data.b).toMatchObject({
      accuracy: 50,
      complete: true,
      percentComplete: 100,
      attemptedAnswers: { 0: "A", 1: "B" },
      correctAnswers: { 0: "A" },
    });
  });

  it("scores meaning association modes by verified matches over attempts", () => {
    const decided = decideGrade(
      { b: { easy: { attemptedAnswers: { w1: ["w2", "w1"] } } } },
      [
        r({ blockType: "meaning-association", blockModes: ["easy"], questionCount: 2, mode: "easy", questionKey: "easy-w1", attempts: 2 }),
        r({ blockType: "meaning-association", blockModes: ["easy"], questionCount: 2, mode: "easy", questionKey: "easy-w2", attempts: 1 }),
      ],
      1,
    );
    expect(decided.data.b.easy).toMatchObject({
      verifiedAnswers: ["w1", "w2"],
      attemptsCount: 3,
      accuracy: 2 / 3,
      percentComplete: 1,
      complete: true,
      attemptedAnswers: { w1: ["w2", "w1"] },
    });
    expect(decided.data.b.complete).toBe(true);
    expect(decided.complete).toBe(true);
  });

  it("scores call-response cues from verified spoken scores", () => {
    const decided = decideGrade(
      { b: { cues: { r1: { audioPath: "p", score: 100 } } } },
      [r({ blockType: "call-response", questionCount: 2, questionKey: "r1", score: 80, transcript: "hello" })],
      1,
    );
    expect(decided.data.b).toMatchObject({
      complete: false,
      accuracy: 40,
      cues: { r1: { transcript: "hello", score: 80 } },
    });
  });
});
