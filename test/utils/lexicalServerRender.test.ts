import { describe, expect, it } from "vitest";
import { biologyAIBlock } from "../../amplify/seed/studentResponses";
import { generateHtmlFromLexicalState } from "@/utils/lexicalServerRender";

describe("workbook server rendering", () => {
  it("renders text surrounding a seeded custom AI exercise", async () => {
    const content = JSON.stringify({
      root: {
        type: "root",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "paragraph",
            version: 1,
            direction: null,
            format: "",
            indent: 0,
            children: [
              { type: "text", version: 1, text: "Photosynthesis", format: 0, detail: 0, mode: "normal", style: "" },
            ],
          },
          biologyAIBlock(["question-1", "question-2"]),
        ],
      },
    });

    const html = await generateHtmlFromLexicalState(content);
    expect(html).toContain("Photosynthesis");
    expect(html).toContain('data-lexical-custom-ai="question-1,question-2"');
    expect(html).toContain('data-lexical-custom-ai-response-block-id="custom-ai-1"');
  });

  it("renders older custom AI blocks without a persisted response ID", async () => {
    const block = biologyAIBlock(["question-1"]);
    const { responseBlockId, ...legacyBlock } = block;
    const content = JSON.stringify({
      root: {
        type: "root",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        children: [legacyBlock],
      },
    });

    const html = await generateHtmlFromLexicalState(content);
    expect(html).toContain('data-lexical-custom-ai="question-1"');
    expect(html).toMatch(/data-lexical-custom-ai-response-block-id="legacy[a-z0-9]+"/);
  });
});
