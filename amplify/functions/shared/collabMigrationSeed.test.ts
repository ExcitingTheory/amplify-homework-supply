import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { createCollabJsonSeedUpdate } from "./collabMigrationSeed";

describe("collaboration JSON migration seeds", () => {
  it("seeds existing word and question metadata in the maps used by their hooks", () => {
    const wordUpdate = createCollabJsonSeedUpdate("word", {
      id: "word-1",
      phrase: "hello",
      pronunciation: "heh-low",
      definition: "greeting",
      unrelated: "ignored",
    });
    const questionUpdate = createCollabJsonSeedUpdate("question", {
      id: "question-1",
      prompt: "What?",
      answer: "This",
      hint: "Think",
      audio: ["audio.mp3"],
      unrelated: "ignored",
    });
    const wordDoc = new Y.Doc();
    const questionDoc = new Y.Doc();
    Y.applyUpdate(wordDoc, wordUpdate!);
    Y.applyUpdate(questionDoc, questionUpdate!);

    expect(Object.fromEntries(wordDoc.getMap("metadata"))).toEqual({
      id: "word-1",
      phrase: "hello",
      pronunciation: "heh-low",
      definition: "greeting",
    });
    expect(Object.fromEntries(questionDoc.getMap("metadata"))).toEqual({
      id: "question-1",
      prompt: "What?",
      answer: "This",
      hint: "Think",
      audio: ["audio.mp3"],
    });
    wordDoc.destroy();
    questionDoc.destroy();
  });

  it("seeds workbook values from Grade JSON and rejects malformed JSON", () => {
    const update = createCollabJsonSeedUpdate("workbook", {
      data: '{"block-1":{"complete":true,"accuracy":90}}',
      feedback: { "block-1": { text: "Good" } },
    });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update!);

    expect(Object.fromEntries(doc.getMap("workbookData"))).toEqual({
      "block-1": { complete: true, accuracy: 90 },
    });
    expect(Object.fromEntries(doc.getMap("feedback"))).toEqual({
      "block-1": { text: "Good" },
    });
    expect(() =>
      createCollabJsonSeedUpdate("workbook", { data: "not JSON" }),
    ).toThrow("Grade.data must contain valid JSON");
    doc.destroy();
  });

  it("seeds a ParsedContent chunk into its collaborative map", () => {
    const update = createCollabJsonSeedUpdate("parsedContent", {
      id: "document-1-chunk-0",
      vocabularyJSON: [{ word: "term", definition: "meaning" }],
      questionsJSON: [{ prompt: "Question", answer: "Answer" }],
      unrelated: "ignored",
    });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update!);

    expect(Object.fromEntries(doc.getMap("parsedContent"))).toEqual({
      vocabularyJSON: [{ word: "term", definition: "meaning" }],
      questionsJSON: [{ prompt: "Question", answer: "Answer" }],
    });
    doc.destroy();
  });
});
