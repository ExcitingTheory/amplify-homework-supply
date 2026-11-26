import { describe, expect, it } from "vitest";
import { limitContentCompletion } from "../limitContentCompletion";

describe("automatic completion boundaries", () => {
  it.each([
    ["First sentence. Second sentence. Third sentence.", "First sentence. Second sentence."],
    ["First paragraph.\n\nAnother paragraph.", "First paragraph."],
    ["最初の文です。次の文です。三番目の文です。", "最初の文です。次の文です。"],
    [":::quiz[q1,q2]\n\n:::answer[w1]", ":::quiz[q1,q2]"],
    ["```yaml\ntype: quiz\nrefs: [q1, q2]\n```\n\nMore prose.", ":::quiz[q1,q2]"],
    ["```yaml\ntype: quiz\nrefs: [q1]\n```", ":::quiz[q1]"],
  ])("stops at one prose or exercise boundary: %s", (source, expected) => {
    expect(limitContentCompletion(source)).toEqual({ text: expected, complete: true });
  });

  it("does not truncate decimals or an unfinished fenced exercise", () => {
    expect(limitContentCompletion("Use 3.14 as pi. Now calculate")).toEqual({
      text: "Use 3.14 as pi. Now calculate", complete: false,
    });
    const partial = "```yaml\ntype: quiz\nrefs: [q1,\n\n";
    expect(limitContentCompletion(partial)).toEqual({ text: partial, complete: false });
  });

  it("keeps blank lines inside a complete fenced block", () => {
    const block = "```text\nFirst line.\n\nSecond line.\n```";
    expect(limitContentCompletion(`${block}\n\nNext block`)).toEqual({
      text: block, complete: true,
    });
  });
});
