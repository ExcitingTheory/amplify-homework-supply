import { describe, expect, it } from "vitest";
import { spaceCompletion } from "../completionSpacing";

describe("spaceCompletion", () => {
  it.each([
    ["partial word", "Plants use sunli", "ght to grow.", "ght to grow."],
    ["model-marked new word", "Plants use sunlight", " to grow.", " to grow."],
    ["new sentence after punctuation", "Plants grow.", "They need water.", " They need water."],
    ["new clause after comma", "First,", "add water.", " add water."],
    ["capitalized new word", "Photosynthesis converts light", "A tailored note.", " A tailored note."],
    ["existing trailing space", "Plants use ", "  sunlight.", "sunlight."],
    ["closing punctuation", "Plants grow", ".", "."],
    ["model space before punctuation", "Plants grow", " .", "."],
    ["decimal", "Pi is 3.", "14.", "14."],
    ["hyphenated word", "well-", "known", "known"],
    ["Japanese", "これは", " 猫です。", "猫です。"],
    ["Japanese punctuation", "The word is 猫", " 。", "。"],
    ["Japanese after Latin text", "The word is", " 猫", " 猫"],
    ["block code", "Practice now.", " :::quiz[q1]", ":::quiz[q1]"],
    ["new paragraph", "Plants grow.", "\n\nNext idea.", "Next idea."],
    ["empty line start", "", " Start here.", "Start here."],
  ])("handles %s", (_case, before, suggestion, expected) => {
    expect(spaceCompletion(before, suggestion)).toBe(expected);
  });
});
