import { describe, expect, it } from "vitest";
import { removeRepeatedText, spaceCompletion, trailingWordForEcho } from "../completionSpacing";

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

describe("trailingWordForEcho", () => {
  it.each([
    ["complete word", "you will learn how to", "to"],
    ["partial word", "Plants use sunli", "sunli"],
    ["apostrophe", "Plants don't", "don't"],
    ["digits", "Count to 10", "10"],
    ["trailing space", "Plants use ", null],
    ["punctuation", "Plants grow.", null],
    ["hyphen", "well-", null],
    ["Japanese", "これは猫", null],
    ["empty", "", null],
  ])("handles %s", (_case, text, expected) => {
    expect(trailingWordForEcho(text)).toBe(expected);
  });
});

describe("removeRepeatedText", () => {
  it.each([
    ["repeated word, new word next", "you will learn how to", "to order food.", " order food."],
    ["repeated word, finished", "Plants use sunli", "sunlight to grow.", "ght to grow."],
    ["space before the repeat", "you will learn how to", " to order food.", " order food."],
    ["different case", "you will learn how to", "To order food.", " order food."],
    ["whole text repeated", "Plants use sunlight", "Plants use sunlight to grow.", " to grow."],
    ["several words repeated", "Plants use sunlight", "use sunlight to grow.", " to grow."],
    ["punctuation after the repeat", "Useful phrases include", "include: rice.", ": rice."],
    ["no repeat: a new word", "you will learn how to", "complete a task.", " complete a task."],
    ["no repeat, model space", "you will learn how to", " order food.", " order food."],
    ["no repeat, punctuation", "Plants grow", ". They need water.", ". They need water."],
    ["no repeat, block code", "Practice now", ":::quiz[q1]", ":::quiz[q1]"],
    ["text ends with a space", "Plants use ", "sunlight.", "sunlight."],
    ["text ends with punctuation", "Plants grow.", "They need water.", "They need water."],
    ["Japanese", "これは", "猫です。", "猫です。"],
  ])("handles %s", (_case, text, completion, expected) => {
    expect(removeRepeatedText(completion, text)).toEqual({ text: expected, pending: false });
  });

  it.each([["t"], ["to"], [" to"], [""], ["Plants use"]])(
    "waits while %j could still be a repeat",
    (completion) => {
      expect(removeRepeatedText(completion, "Plants use sunlight to")).toEqual({ text: "", pending: true });
    },
  );

  it("joins what is left to the text with spaceCompletion", () => {
    const join = (text: string, completion: string) =>
      text + spaceCompletion(text, removeRepeatedText(completion, text).text);
    expect(join("you will learn how to", "order food.")).toBe("you will learn how to order food.");
    expect(join("you will learn how to", "to order food.")).toBe("you will learn how to order food.");
    expect(join("Plants use sunli", "sunlight to grow.")).toBe("Plants use sunlight to grow.");
    expect(join("Plants use sunlight", "Plants use sunlight to grow.")).toBe("Plants use sunlight to grow.");
  });
});
