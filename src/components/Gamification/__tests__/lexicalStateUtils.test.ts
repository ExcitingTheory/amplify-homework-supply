import { describe, expect, it } from "vitest";
import { parseLexicalJson } from "../lexicalStateUtils";

describe("parseLexicalJson", () => {
  it("accepts serialized Lexical state with a root", () => {
    const state = JSON.stringify({
      root: {
        type: "root",
        children: [],
        direction: null,
        format: "",
        indent: 0,
        version: 1,
      },
    });

    expect(parseLexicalJson(state)).toEqual({
      root: {
        type: "root",
        children: [],
        direction: null,
        format: "",
        indent: 0,
        version: 1,
      },
    });
  });

  it("rejects malformed and legacy plain-text values", () => {
    expect(parseLexicalJson("not json")).toBeNull();
    expect(parseLexicalJson(JSON.stringify({ text: "legacy" }))).toBeNull();
  });
});
