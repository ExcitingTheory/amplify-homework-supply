import { describe, expect, it } from "vitest";
import { definitionsAsWordCards } from "../wordCardDefinitions";

const vocabulary = [
  { ref: "w1", phrase: "Nucleus" },
  { ref: "w2", phrase: "Ribosome" },
  { ref: "w3", phrase: "Nuclear envelope" },
];

describe("definitionsAsWordCards", () => {
  it("puts each defined word's card where the prose defined it", () => {
    // What the model wrote in the demo: prose definitions, then the cards.
    const completion = [
      "In this lesson, we will explore two essential components of eukaryotic cells: the nucleus and ribosomes.",
      "",
      "The **nucleus** serves as the control center of eukaryotic cells. It houses the cell's genetic material, or DNA. The nucleus is surrounded by a structure known as the nuclear envelope.",
      "",
      "The **ribosomes** are small structures composed of RNA and proteins. They are the sites where protein synthesis occurs.",
      "",
      "Let's take a closer look at these important cell components:",
      "",
      ":::word[w1]",
      "",
      ":::word[w2]",
    ].join("\n");
    expect(definitionsAsWordCards(completion, vocabulary)).toBe([
      "In this lesson, we will explore two essential components of eukaryotic cells: the nucleus and ribosomes.",
      "",
      ":::word[w1]",
      "",
      "It houses the cell's genetic material, or DNA. The nucleus is surrounded by a structure known as the nuclear envelope.",
      "",
      ":::word[w2]",
      "",
      "They are the sites where protein synthesis occurs.",
    ].join("\n"));
  });

  it("catches a definition after a short opening phrase or with an aside", () => {
    // What the model wrote in a later demo run.
    const completion = [
      "In eukaryotic cells, the **nucleus** serves as the control center. It houses the cell's genetic material.",
      "",
      "Ribosomes, on the other hand, are small structures made of RNA and proteins. They build proteins.",
      "",
      ":::word[w1]",
      "",
      ":::word[w2]",
    ].join("\n");
    expect(definitionsAsWordCards(completion, vocabulary)).toBe([
      ":::word[w1]",
      "",
      "It houses the cell's genetic material.",
      "",
      ":::word[w2]",
      "",
      "They build proteins.",
    ].join("\n"));
  });

  it("drops a prose definition when the word's card is already above it", () => {
    expect(definitionsAsWordCards(
      ":::word[w1]\n\nThe nucleus is the control center of the cell. It holds the DNA.",
      vocabulary,
    )).toBe(":::word[w1]\n\nIt holds the DNA.");
  });

  it("handles glossary-style lines and list items", () => {
    expect(definitionsAsWordCards(
      "Key terms:\n\n- **Nuclear envelope**: a double membrane around the nucleus.\n- Cytoplasm: the gel inside the cell.",
      vocabulary,
    )).toBe("Key terms:\n\n:::word[w3]\n\n- Cytoplasm: the gel inside the cell.");
  });

  it("leaves statements that are not definitions, and unlisted words, alone", () => {
    const prose = "The nucleus is surrounded by a double membrane. Mitochondria are the powerhouse of the cell.";
    expect(definitionsAsWordCards(prose, vocabulary)).toBe(prose);
    expect(definitionsAsWordCards(prose, [])).toBe(prose);
  });

  it("keeps the first sentence of an inline continuation as prose", () => {
    const completion = " nucleus is the control center. Ribosomes are where proteins are made.";
    expect(definitionsAsWordCards(completion, vocabulary, { continuesText: true }))
      .toBe(" nucleus is the control center.\n\n:::word[w2]");
  });

  it("shows the card as soon as a streamed definition starts", () => {
    expect(definitionsAsWordCards("Ribosomes are small struc", vocabulary)).toBe(":::word[w2]");
  });

  it("does not touch fenced code", () => {
    const fenced = "```text\nThe nucleus is the control center.\n```";
    expect(definitionsAsWordCards(fenced, vocabulary)).toBe(fenced);
  });
  it("counts a lesson-block card as already shown", () => {
    const yaml = "```yaml\ntype: word\nrefs: [w1]\n```\n\nThe nucleus is the control center.";
    expect(definitionsAsWordCards(yaml, vocabulary)).toBe(":::word[w1]");
  });
});
