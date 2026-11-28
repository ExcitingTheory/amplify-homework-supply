import { describe, expect, it } from "vitest";
import { stripTransientNodes, withoutTransientNodes } from "../transientLexicalNodes";

const text = (value: string) => ({ type: "text", text: value, version: 1 });
const state = (children: unknown[]) => ({
  root: { type: "root", version: 1, children: [{ type: "paragraph", version: 1, children }] },
});

describe("withoutTransientNodes", () => {
  it("removes ghost text and loading nodes at any depth", () => {
    const content = state([text("Plants use sunlight"), { type: "ai-content-suggestion", version: 1 }]);
    (content.root.children as any[]).push({ type: "ai-loading", version: 1 });
    expect(withoutTransientNodes(content)).toEqual(state([text("Plants use sunlight")]));
    // The input is not changed.
    expect((content.root.children[0] as any).children).toHaveLength(2);
  });

  it("keeps strings as strings and returns clean content unchanged", () => {
    const dirty = JSON.stringify(state([text("a"), { type: "ai-content-suggestion", version: 1 }]));
    expect(JSON.parse(withoutTransientNodes(dirty))).toEqual(state([text("a")]));
    const clean = JSON.stringify(state([text("a")]));
    expect(withoutTransientNodes(clean)).toBe(clean);
    const object = state([text("a")]);
    expect(withoutTransientNodes(object)).toBe(object);
  });

  it("leaves text that is not JSON alone", () => {
    expect(withoutTransientNodes('not json "ai-loading"')).toBe('not json "ai-loading"');
  });

  it("reports whether anything was removed", () => {
    const root = state([text("a"), { type: "ai-loading", version: 1 }]).root;
    expect(stripTransientNodes(root)).toBe(true);
    expect(stripTransientNodes(root)).toBe(false);
  });
});
