import { describe, expect, it } from "vitest";
import { extractCoverageCandidates } from "../../amplify/functions/documentAnalysis/analysis";
import { pageLines, wrappedLineCount } from "../../amplify/functions/documentAnalysis/sourceLines";
import { sourceDefinitions } from "../../amplify/functions/documentAnalysis/vocabularyGlossary";

// Lines as the demo's cell biology PDF comes out of text extraction: each
// visual line separately, so long definitions wrap onto the next line.
const page = [
  "Cell Biology: The Structure and Function of Cells",
  "Chapter 1: Introduction to Cells",
  "The cell is the basic unit of life. All living organisms are composed of one or more cells. The discovery and study of cells",
  "has been fundamental to understanding biology.",
  "Cytology - The branch of biology concerned with the study of cells, their structure, function, and chemistry.",
  "Cell Theory - A fundamental principle in biology stating that:",
  "1. All living organisms are composed of one or more cells",
  "2. The cell is the basic unit of structure and organization",
  "Microscope - An instrument that uses lenses to magnify small objects. Robert Hooke first observed cells using a simple",
  "microscope in 1665.",
  "The Nucleus",
  "Nucleus - The control center of eukaryotic cells, containing the cell's genetic material (DNA). It is surrounded by a",
  "double membrane called the nuclear envelope.",
  "Nuclear envelope - A double membrane with pores that regulates the passage of materials between the nucleus and",
  "cytoplasm.",
  "Nucleolus - A dense region within the nucleus where ribosomal RNA is produced.",
  "Mitochondria (singular: mitochondrion) - Organelles responsible for cellular respiration, converting nutrients into ATP",
  "(energy). Often called the \"powerhouse of the cell.\" They have their own DNA and double membrane.",
  "Protein Manufacturing and Processing",
  "Ribosomes - Small structures composed of RNA and proteins where protein synthesis occurs. They can be free-floating",
  "in the cytoplasm or attached to the endoplasmic reticulum.",
].join("\n");

describe("wrapped source lines", () => {
  it("joins a definition that ran past the margin, and nothing else", () => {
    const lines = pageLines(page);
    const at = (start: string) => lines.findIndex((line) => line.text.startsWith(start));
    expect(wrappedLineCount(lines, at("Nucleus -"))).toBe(1);
    expect(wrappedLineCount(lines, at("Mitochondria"))).toBe(1);
    // Finished on its own line, followed by the next entry or a heading.
    expect(wrappedLineCount(lines, at("Cytology"))).toBe(0);
    expect(wrappedLineCount(lines, at("Nucleolus"))).toBe(0);
    expect(wrappedLineCount(lines, at("Cell Theory"))).toBe(0);
  });

  it("keeps whole glossary definitions for vocabulary", () => {
    const definitions = Object.fromEntries(
      sourceDefinitions([{ pageNumber: 1, text: page }]).map((entry) => [entry.term, entry]),
    );
    expect(definitions.Nucleus.definition).toBe(
      "The control center of eukaryotic cells, containing the cell's genetic material (DNA). It is surrounded by a double membrane called the nuclear envelope.",
    );
    expect(definitions.Ribosomes.definition).toMatch(/attached to the endoplasmic reticulum\.$/);
    expect(definitions.Mitochondria.definition).toMatch(/They have their own DNA and double membrane\.$/);
    expect(definitions["Nuclear envelope"].definition).toMatch(/between the nucleus and cytoplasm\.$/);
    expect(definitions.Microscope.definition).toMatch(/using a simple microscope in 1665\.$/);
    // Numbered lists after a definition still belong to it.
    expect(definitions["Cell Theory"].definition).toBe(
      "A fundamental principle in biology stating that:\n1. All living organisms are composed of one or more cells\n2. The cell is the basic unit of structure and organization",
    );
    // The source quote stays an exact part of the page, for evidence anchors.
    for (const entry of Object.values(definitions)) expect(page).toContain(entry.sourceText);
    expect(definitions.Nucleus.sourceText).toContain("surrounded by a\ndouble membrane");
  });

  it("keeps whole answers for coverage questions", () => {
    const candidates = extractCoverageCandidates({ pageNumber: 1, text: page });
    const nucleus = candidates.find((candidate) => candidate.field === "Nucleus");
    expect(nucleus?.answer).toMatch(/It is surrounded by a double membrane called the nuclear envelope\.$/);
    expect(candidates.find((candidate) => candidate.field === "Ribosomes")?.answer)
      .toMatch(/attached to the endoplasmic reticulum\.$/);
    // A colon inside brackets does not make a label.
    expect(candidates.find((candidate) => candidate.field.startsWith("Mitochondria"))).toMatchObject({
      field: "Mitochondria",
      answer: expect.stringMatching(/^Organelles responsible .* double membrane\.$/),
    });
    // A wrapped line is not read as an entry of its own.
    expect(candidates.some((candidate) => candidate.sourceText.startsWith("double membrane"))).toBe(false);
    for (const candidate of candidates) expect(page).toContain(candidate.sourceText);
  });
});
