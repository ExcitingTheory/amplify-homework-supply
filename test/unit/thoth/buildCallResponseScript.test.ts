import { describe, expect, it } from "vitest";
import groundTruthFixture from "../../fixtures/thoth/thoth-ground-truth.json";
import type { ThothGroundTruth } from "../../integration/thoth/scoreExtraction";
import { buildCallResponseScript } from "../../../scripts/thoth/buildCallResponseScript";
import { isCallResponseScript } from "../../../src/utils/callResponse/script";

const groundTruth = groundTruthFixture as unknown as ThothGroundTruth;

describe("buildCallResponseScript", () => {
  it("creates ordered prompt, response, and answer cues without source defects", () => {
    const magus = groundTruth.cards.find(
      (card) => card.key === "trump-i-the-magus",
    );
    expect(magus).toBeDefined();
    const script = buildCallResponseScript(magus!);
    const kinds = script.cues.map((cue) => cue.kind);

    expect(script.id).toBe("trump-i-the-magus");
    expect(script.title).toBe("The Magus");
    expect(kinds).toHaveLength(magus!.facts.filter((fact) => !fact.sourceDefect).length * 3);
    expect(kinds.slice(0, 3)).toEqual(["prompt", "response", "answer"]);
    expect(script.cues[1]).toMatchObject({
      kind: "response",
      expected: magus!.facts.find((fact) => fact.field === "number")?.value,
      minMs: 2500,
      maxMs: 2500,
      silenceEndMs: 700,
    });
  });

  it("sizes each response window from the expected answer length", () => {
    const glossary = groundTruth.cards.find(
      (card) => card.key === "ref-glossary-tarot",
    )!;
    const script = buildCallResponseScript(glossary, groundTruth.vocabulary);
    const windows = new Set(
      script.cues.flatMap((cue) => (cue.kind === "response" ? [cue.maxMs] : [])),
    );
    expect(windows.size).toBeGreaterThan(1);
    for (const maxMs of windows) {
      expect(maxMs).toBeGreaterThanOrEqual(2500);
      expect(maxMs).toBeLessThanOrEqual(8000);
    }
  });

  it("excludes reference defects and returns a safe empty script", () => {
    const card = groundTruth.cards.find((candidate) =>
      candidate.facts.some((fact) => fact.sourceDefect),
    )!;
    const script = buildCallResponseScript({
      ...card,
      facts: card.facts.filter((fact) => fact.sourceDefect),
    });
    expect(script.cues).toEqual([]);
  });

  it("produces a script the call-response block accepts", () => {
    for (const card of groundTruth.cards) {
      expect(
        isCallResponseScript(
          buildCallResponseScript(card, groundTruth.vocabulary),
        ),
      ).toBe(true);
    }
  });
});
