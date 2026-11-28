import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gradeSubmission, type GradingDeps } from "../../../app/actions/gradingSubmit";
import { answerDigest, verifyVerdictToken } from "../../../src/utils/gradingSignature";
import { blockRefs } from "../../../src/utils/gradedBlocks";

const SECRET = "test-grading-secret-0123456789abcdef";
const caller = { sub: "student-1", identityId: "us-east-1:00000000-0000-0000-0000-000000000001", groups: [] };
const OWN_AUDIO = `private/${caller.identityId}/user-submissions/g/n/rec.webm`;

const quizData = [
  { answer: "Paris", correct: true },
  { answer: "Rome", correct: false },
];

const unit = {
  root: {
    type: "root",
    children: [
      { type: "answer", wordIDs: ["w1", "w2"], requestDefinition: false, responseBlockId: "vocab" },
      { type: "answer", wordIDs: ["w1"], requestDefinition: true, responseBlockId: "defs" },
      { type: "custom-answer", ids: ["q1"], direction: "question-to-answer", responseBlockId: "short" },
      { type: "custom-ai", ids: ["q1"], criteria: "Be accurate", responseBlockId: "ai" },
      { type: "quiz", data: quizData },
      { type: "meaning-association", wordIDs: ["w1", "w2"], enabledModes: ["easy"] },
    ],
  },
};

const words = {
  w1: { id: "w1", phrase: "inu", definition: "dog" },
  w2: { id: "w2", phrase: "neko", definition: "cat" },
};
const questions = { q1: { id: "q1", prompt: "Capital of France?", answer: "Paris" } };

function graders(overrides: Partial<GradingDeps["graders"]> = {}): GradingDeps["graders"] {
  return {
    definition: vi.fn(async () => ({ answer: true, reason: "Right", score: 90 })),
    vocabularyMismatch: vi.fn(async () => ({ verdict: "misspelled" as const, reason: "Spelling" })),
    shortAnswer: vi.fn(async () => ({ answer: true, reason: "Yes", score: 100 })),
    customAI: vi.fn(async () => ({ correct: false, score: 40, feedback: "Partly" })),
    sketch: vi.fn(async () => ({ answer: true, reason: "Looks right", accuracy: 80 })),
    transcribe: vi.fn(async () => ({ transcript: "inu" })),
    compareSpoken: vi.fn(async () => ({ answer: true, reason: "Heard it", score: 95 })),
    ...overrides,
  };
}

function deps(overrides: Partial<GradingDeps["graders"]> = {}): GradingDeps {
  return {
    loadUnitGradingData: vi.fn(async () => ({ contents: [JSON.stringify(unit)], words, questions })),
    graders: graders(overrides),
    storageKeyOfUrl: vi.fn((url: string) => (url === "https://signed/own" ? OWN_AUDIO : null)),
    now: () => 1_000,
  };
}

describe("gradeSubmission", () => {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env.GRADING_SIGNING_SECRET;
    process.env.GRADING_SIGNING_SECRET = SECRET;
  });
  afterEach(() => {
    process.env.GRADING_SIGNING_SECRET = previous;
  });

  it("accepts the exact word without asking the model", async () => {
    const d = deps();
    const result = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: "vocab",
      questionKey: "0",
      answer: { inputMethod: "text", text: " The Inu. " },
    });
    expect(d.graders.vocabularyMismatch).not.toHaveBeenCalled();
    expect(result.ok && result.result).toMatchObject({ answer: true, verdict: "correct", score: 100 });
  });

  it("grades word recall against the unit's word and signs the verdict", async () => {
    const d = deps();
    const result = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: "vocab",
      questionKey: "1",
      answer: { inputMethod: "text", text: "nekko" },
    });
    expect(d.graders.vocabularyMismatch).toHaveBeenCalledWith({
      studentWord: "nekko",
      expectedWord: "neko",
      definition: "cat",
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.result).toMatchObject({ answer: false, verdict: "misspelled", needsReview: true });
    const token = verifyVerdictToken(result.token, 2_000);
    expect(token).toMatchObject({
      sub: "student-1",
      unitId: "unit-1",
      blockRef: "vocab",
      blockType: "answer",
      questionKey: "1",
      questionCount: 2,
      unitBlockCount: 6,
      correct: false,
      answerDigest: answerDigest("text", "nekko"),
    });
  });

  it("grades definitions for requestDefinition blocks", async () => {
    const d = deps();
    const result = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: "defs",
      questionKey: "0",
      answer: { inputMethod: "text", text: "a dog" },
    });
    expect(d.graders.definition).toHaveBeenCalledWith({ word: "inu", definition: "a dog", expectedDefinition: "dog" });
    expect(result.ok && result.result.correct).toBe(true);
  });

  it("never takes expected answers from the request", async () => {
    const d = deps();
    await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: "short",
      questionKey: "q1",
      answer: { inputMethod: "text", text: "Lyon", expectedAnswer: "Lyon" } as any,
    });
    expect(d.graders.shortAnswer).toHaveBeenCalledWith({
      question: "Capital of France?",
      answer: "Lyon",
      expectedAnswer: "Paris",
    });
  });

  it("uses the block's own Custom AI criteria", async () => {
    const d = deps();
    const result = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: "ai",
      questionKey: "q1",
      answer: { inputMethod: "text", text: "Paris" },
    });
    expect(d.graders.customAI).toHaveBeenCalledWith(
      expect.objectContaining({ criteria: "Be accurate", question: "Capital of France?" }),
    );
    expect(result.ok && result.result).toMatchObject({ correct: false, score: 40, feedback: "Partly" });
  });

  it("grades quiz options and meaning association drops without AI", async () => {
    const quiz = await gradeSubmission(deps(), caller, {
      unitId: "unit-1",
      blockRef: blockRefs.quiz(quizData),
      questionKey: "1",
      answer: { inputMethod: "choice", choice: "1", selected: true },
    });
    if (!quiz.ok) throw new Error(quiz.error);
    expect(verifyVerdictToken(quiz.token, 2_000)).toMatchObject({
      correct: false,
      selected: true,
      questionCount: 1,
      answerDigest: answerDigest("choice", "Rome"),
    });

    const ma = await gradeSubmission(deps(), caller, {
      unitId: "unit-1",
      blockRef: blockRefs.meaningAssociation({ wordIDs: ["w1", "w2"], enabledModes: ["easy"] }),
      questionKey: "easy-w2",
      mode: "easy",
      answer: { inputMethod: "choice", choice: "w2" },
    });
    if (!ma.ok) throw new Error(ma.error);
    expect(verifyVerdictToken(ma.token, 2_000)).toMatchObject({ correct: true, mode: "easy", modes: ["easy"] });
  });

  it("signs the cue and slide block count for blocks on call-response slides", async () => {
    const slide = { root: { type: "root", children: [{ type: "quiz", data: quizData }] } };
    const script = {
      id: "song",
      title: "Song",
      voices: { narrator: "a", answer: "b" },
      cues: [
        { id: "p1", kind: "prompt", text: "Say it" },
        {
          id: "r1",
          kind: "response",
          expected: "inu",
          accept: [],
          field: "x",
          minMs: 500,
          maxMs: 3000,
          silenceEndMs: 500,
          slide: { type: "lexical", state: slide, graded: true },
        },
      ],
    };
    const withSlides = { root: { type: "root", children: [{ type: "call-response", script }] } };
    const d = deps();
    d.loadUnitGradingData = vi.fn(async () => ({ contents: [JSON.stringify(withSlides)], words, questions }));

    const pick = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: blockRefs.quiz(quizData),
      questionKey: "0",
      answer: { inputMethod: "choice", choice: "0", selected: true },
    });
    if (!pick.ok) throw new Error(pick.error);
    expect(verifyVerdictToken(pick.token, 2_000)).toMatchObject({
      parentBlockRef: blockRefs.callResponse("song"),
      parentQuestionKey: "r1",
      unitBlockCount: 1,
    });

    const spoken = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: blockRefs.callResponse("song"),
      questionKey: "r1",
      answer: { inputMethod: "audio", audioPath: OWN_AUDIO, audioUrl: "https://signed/own" },
    });
    if (!spoken.ok) throw new Error(spoken.error);
    const verdict = verifyVerdictToken(spoken.token, 2_000);
    expect(verdict).toMatchObject({ blockType: "call-response", slideBlockCount: 1 });
    expect(verdict.parentBlockRef).toBeUndefined();
  });

  it("transcribes only the caller's own recordings", async () => {
    const d = deps();
    const own = await gradeSubmission(d, caller, {
      unitId: "unit-1",
      blockRef: "vocab",
      questionKey: "0",
      answer: { inputMethod: "audio", audioPath: OWN_AUDIO, audioUrl: "https://signed/own" },
    });
    if (!own.ok) throw new Error(own.error);
    expect(d.graders.compareSpoken).toHaveBeenCalledWith("inu", "inu");
    expect(verifyVerdictToken(own.token, 2_000)).toMatchObject({ audioPath: OWN_AUDIO, transcript: "inu" });

    const other = await gradeSubmission(deps(), caller, {
      unitId: "unit-1",
      blockRef: "vocab",
      questionKey: "0",
      answer: {
        inputMethod: "audio",
        audioPath: "private/us-east-1:someone-else/rec.webm",
        audioUrl: "https://signed/own",
      },
    });
    expect(other).toEqual({ ok: false, error: "The file is not one of your uploads" });

    const mismatched = await gradeSubmission(deps(), caller, {
      unitId: "unit-1",
      blockRef: "vocab",
      questionKey: "0",
      answer: { inputMethod: "audio", audioPath: OWN_AUDIO, audioUrl: "https://elsewhere" },
    });
    expect(mismatched.ok).toBe(false);
  });

  it("refuses blocks and questions that are not in the unit", async () => {
    expect(
      await gradeSubmission(deps(), caller, {
        unitId: "unit-1",
        blockRef: "nope",
        questionKey: "0",
        answer: { inputMethod: "text", text: "x" },
      }),
    ).toEqual({ ok: false, error: "That block is not in the published unit" });
    expect(
      await gradeSubmission(deps(), caller, {
        unitId: "unit-1",
        blockRef: "short",
        questionKey: "q9",
        answer: { inputMethod: "text", text: "x" },
      }),
    ).toEqual({ ok: false, error: "That question is not in this block" });
    expect(
      await gradeSubmission(deps(), { ...caller, sub: "" }, {
        unitId: "unit-1",
        blockRef: "short",
        questionKey: "q1",
        answer: { inputMethod: "text", text: "x" },
      }),
    ).toEqual({ ok: false, error: "Not signed in" });
  });

  it("reports grader failures without details", async () => {
    const result = await gradeSubmission(
      deps({ shortAnswer: vi.fn(async () => Promise.reject(new Error("OpenAI down"))) }),
      caller,
      { unitId: "unit-1", blockRef: "short", questionKey: "q1", answer: { inputMethod: "text", text: "x" } },
    );
    expect(result).toEqual({ ok: false, error: "Grading failed" });
  });
});
