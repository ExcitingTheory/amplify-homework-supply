import { describe, expect, it } from "vitest";
import {
  blockRefForNode,
  blockRefs,
  collectGradedBlocks,
  findGradedBlock,
  isQuizWithoutAnswer,
  meaningAssociationModes,
} from "../gradedBlocks";
import { resolveResponseBlockId } from "../responseBlockId";

const script = (id: string, slideState?: unknown) => ({
  id,
  title: "Song",
  voices: { narrator: "a", answer: "b" },
  cues: [
    { id: "p1", kind: "prompt", text: "Say it" },
    {
      id: "r1",
      kind: "response",
      expected: "hello",
      accept: ["hi"],
      field: "x",
      minMs: 500,
      maxMs: 3000,
      silenceEndMs: 500,
      ...(slideState ? { slide: { type: "lexical", state: slideState, graded: true } } : {}),
    },
  ],
});

const content = (children: unknown[]) => ({ root: { type: "root", children } });

describe("gradedBlocks", () => {
  it("uses a saved responseBlockId and falls back to the importJSON hash", () => {
    expect(blockRefForNode({ type: "answer", responseBlockId: "abc123", wordIDs: ["w"] })).toBe("abc123");
    const legacy = { type: "answer", wordIDs: ["w1"], requestDefinition: true, allowedInput: ["text"], promptMethod: ["text"] };
    expect(blockRefForNode(legacy)).toBe(
      resolveResponseBlockId(undefined, "answer", {
        wordIDs: ["w1"],
        requestDefinition: true,
        allowedInput: ["text"],
        promptMethod: ["text"],
      }),
    );
  });

  it("gives the browser and the server the same refs", () => {
    const data = [{ answer: "A", correct: true }, { answer: "B", correct: false }];
    expect(blockRefForNode({ type: "quiz", data })).toBe(blockRefs.quiz(data));
    expect(
      blockRefForNode({ type: "meaning-association", wordIDs: ["a", "b"] }),
    ).toBe(blockRefs.meaningAssociation({ wordIDs: ["a", "b"], enabledModes: undefined }));
    expect(blockRefForNode({ type: "call-response", script: script("s1") })).toBe(
      blockRefs.callResponse("s1"),
    );
  });

  it("describes each graded block's questions", () => {
    const blocks = collectGradedBlocks(
      JSON.stringify(
        content([
          { type: "paragraph", children: [{ type: "answer", wordIDs: ["w1", "w2"], responseBlockId: "ans" }] },
          { type: "quiz", data: [{ answer: "A", correct: true }, { answer: "B" }, { answer: "C", correct: true }] },
          { type: "meaning-association", wordIDs: ["a"], enabledModes: ["easy", "bogus"] },
          { type: "custom-ai", ids: ["q1"], responseBlockId: "ai" },
          { type: "call-response", script: script("s1") },
          { type: "text", text: "not graded" },
        ]),
      ),
    );
    expect(blocks.map((b) => [b.type, b.questionCount])).toEqual([
      ["answer", 2],
      ["quiz", 2],
      ["meaning-association", 1],
      ["custom-ai", 1],
      ["call-response", 1],
    ]);
    expect(blocks[2].modes).toEqual(["easy"]);
    expect(blocks[4].questionKeys).toEqual(["r1"]);
  });

  it("defaults meaning association modes like the node does", () => {
    expect(meaningAssociationModes(undefined)).toEqual(["learn", "easy", "hard"]);
    expect(meaningAssociationModes([])).toEqual(["learn", "easy", "hard"]);
  });

  it("finds blocks on graded call-response slides without counting them", () => {
    const slide = content([{ type: "answer", wordIDs: ["w"], responseBlockId: "nested" }]);
    const unit = content([{ type: "call-response", script: script("s1", slide) }]);
    const { block, unitBlocks } = findGradedBlock(unit, "nested");
    expect(block?.type).toBe("answer");
    expect(block?.parentRef).toBe(blockRefs.callResponse("s1"));
    expect(block?.parentQuestionKey).toBe("r1");
    expect(unitBlocks).toHaveLength(1);
    // The cue knows how many graded blocks its slide holds.
    expect(unitBlocks[0].slideBlockCounts).toEqual({ r1: 1 });
    expect(findGradedBlock(unit, "missing").block).toBeUndefined();
  });

  it("does not grade slides on prompt cues", () => {
    const slide = content([{ type: "answer", wordIDs: ["w"], responseBlockId: "nested" }]);
    const node = { type: "call-response", script: script("s1") };
    (node.script.cues[0] as Record<string, unknown>).slide = { type: "lexical", state: slide, graded: true };
    const unit = content([node]);
    expect(findGradedBlock(unit, "nested").block).toBeUndefined();
    expect(collectGradedBlocks(unit)[0].slideBlockCounts).toBeUndefined();
  });

  it("returns nothing for content it cannot read", () => {
    expect(collectGradedBlocks("not json")).toEqual([]);
    expect(collectGradedBlocks(null)).toEqual([]);
  });

  it("does not count a quiz with no correct answer toward the unit", () => {
    const answerable = { type: "quiz", data: [{ answer: "A", correct: true }, { answer: "B", correct: false }] };
    const unanswerable = { type: "quiz", data: [{ answer: "C", correct: false }] };
    const unit = content([answerable, unanswerable]);
    expect(isQuizWithoutAnswer(unanswerable)).toBe(true);
    expect(isQuizWithoutAnswer(answerable)).toBe(false);
    const { block, unitBlocks } = findGradedBlock(unit, blockRefs.quiz(answerable.data));
    expect(block?.questionCount).toBe(1);
    expect(unitBlocks).toHaveLength(1);
  });
});
