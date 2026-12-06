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

  it("catches a definition by what it says, however it is phrased", () => {
    const words = [
      { ref: "w1", phrase: "Nucleus", definition: "The control center of eukaryotic cells, containing the cell's genetic material (DNA). It is surrounded by a double membrane called the nuclear envelope." },
      { ref: "w2", phrase: "Ribosomes", definition: "Small structures composed of RNA and proteins where protein synthesis occurs. They can be free-floating in the cytoplasm or attached to the endoplasmic reticulum." },
    ];
    // What the model wrote in a third demo run.
    const completion = [
      "In the world of cell biology, understanding the function and structure of cell components is crucial. Two essential components are the nucleus and ribosomes, each playing a vital role in the life of a cell.",
      "",
      "The **nucleus** is often referred to as the control center of eukaryotic cells. It houses the cell's genetic material (DNA) and coordinates activities such as growth.",
      "",
      "**Ribosomes** float freely in the cytoplasm or sit on the endoplasmic reticulum, where protein synthesis occurs.",
      "",
      ":::word[w1]",
      "",
      ":::word[w2]",
    ].join("\n");
    expect(definitionsAsWordCards(completion, words)).toBe([
      "In the world of cell biology, understanding the function and structure of cell components is crucial. Two essential components are the nucleus and ribosomes, each playing a vital role in the life of a cell.",
      "",
      ":::word[w1]",
      "",
      "It houses the cell's genetic material (DNA) and coordinates activities such as growth.",
      "",
      ":::word[w2]",
    ].join("\n"));
    // A sentence naming two listed words defines the one it repeats most closely.
    const envelope = [
      ...words,
      { ref: "w3", phrase: "Nuclear envelope", definition: "A double membrane with pores that regulates the passage of materials between the nucleus and cytoplasm." },
    ];
    expect(definitionsAsWordCards(
      "The nucleus is enclosed by the nuclear envelope, a double membrane with pores that regulates the passage of materials between the nucleus and cytoplasm.",
      envelope,
    )).toBe(":::word[w3]");
    // Mentioning a word without restating its definition is left alone.
    const mention = "Ribosomes in the cytoplasm make what the cell needs.";
    expect(definitionsAsWordCards(mention, words)).toBe(mention);
  });

  it("keeps what a sentence adds and drops what only repeats a card", () => {
    const words = [
      { ref: "w1", phrase: "Ribosomes", definition: "Small structures composed of RNA and proteins where protein synthesis occurs. They can be free-floating in the cytoplasm or attached to the endoplasmic reticulum." },
      { ref: "w2", phrase: "Nucleus", definition: "The control center of eukaryotic cells, containing the cell's genetic material (DNA). It is surrounded by a double membrane called the nuclear envelope." },
      { ref: "w3", phrase: "Nuclear envelope", definition: "A double membrane with pores that regulates the passage of materials between the nucleus and cytoplasm." },
    ];
    // What the model wrote in the fourth demo run.
    const completion = [
      "In this lesson, we'll explore two essential components of eukaryotic cells: the nucleus and ribosomes.",
      "",
      "The **nucleus** is often referred to as the control center of the cell. It houses the cell's genetic material, DNA, which is organized in the form of chromatin. The nucleus is responsible for regulating gene expression and maintaining the integrity of genetic information. It is enclosed by the nuclear envelope, a double membrane structure that controls the movement of substances between the nucleus and the cytoplasm.",
      "",
      ":::word{w2}",
      "",
      "Ribosomes, on the other hand, are the sites of protein synthesis. These small structures are composed of RNA and proteins and can be found either floating freely within the cytoplasm or attached to the endoplasmic reticulum. Ribosomes play a crucial role in translating genetic instructions from the nucleus into proteins, which are vital for various cellular functions.",
      "",
      ":::word{w1}",
      "",
      "Understanding these components helps us appreciate their roles in cellular processes and the overall functioning of living organisms.",
    ].join("\n");
    expect(definitionsAsWordCards(completion, words)).toBe([
      "In this lesson, we'll explore two essential components of eukaryotic cells: the nucleus and ribosomes.",
      "",
      ":::word[w2]",
      "",
      "It houses the cell's genetic material, DNA, which is organized in the form of chromatin. The nucleus is responsible for regulating gene expression and maintaining the integrity of genetic information.",
      "",
      ":::word[w3]",
      "",
      ":::word[w1]",
      "",
      "Ribosomes play a crucial role in translating genetic instructions from the nucleus into proteins, which are vital for various cellular functions.",
      "",
      "Understanding these components helps us appreciate their roles in cellular processes and the overall functioning of living organisms.",
    ].join("\n"));
  });

  it("gives a sentence to a word not shown yet before dropping it as a repeat", () => {
    const words = [
      { ref: "w1", phrase: "Ribosomes", definition: "Small structures composed of RNA and proteins where protein synthesis occurs. They can be free-floating in the cytoplasm or attached to the endoplasmic reticulum." },
      { ref: "w2", phrase: "Nucleus", definition: "The control center of eukaryotic cells, containing the cell's genetic material (DNA). It is surrounded by a double membrane called the nuclear envelope." },
      { ref: "w3", phrase: "Nuclear envelope", definition: "A double membrane with pores that regulates the passage of materials between the nucleus and cytoplasm." },
    ];
    // What the model wrote in the fifth demo run: the last sentence repeats
    // part of the Nucleus card, but it defines the nuclear envelope.
    const completion = "The nucleus serves as the control center of eukaryotic cells. It houses the cell's genetic material, DNA, which is organized in structures called chromatin. The nucleus is enclosed by the nuclear envelope, a double membrane that protects the DNA and controls the exchange of materials between the nucleus and the cytoplasm.";
    expect(definitionsAsWordCards(completion, words)).toBe([
      ":::word[w2]",
      "",
      "It houses the cell's genetic material, DNA, which is organized in structures called chromatin.",
      "",
      ":::word[w3]",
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
