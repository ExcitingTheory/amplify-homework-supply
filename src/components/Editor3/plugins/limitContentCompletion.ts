import { normalizeSuggestionBlockLines } from "./suggestionReferences";

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

/** Bounds automatic ghost text without cutting through a fenced exercise. */
export function limitContentCompletion(markdown: string): {
  text: string;
  complete: boolean;
} {
  const normalized = normalizeSuggestionBlockLines(markdown);
  const start = normalized.search(/\S/);
  if (start === -1) return { text: normalized, complete: false };
  const content = normalized.slice(start);
  const block = /^:::[a-z-]+\[[^\]\r\n]*\](?:\{[^}\r\n]*\})?[ \t]*(?:\r?\n|$)/.exec(content);
  if (block) {
    const closedYaml = /^(`{3,}|~{3,})(yaml|yml)[ \t]*\r?\n/i.test(markdown.trimStart());
    return {
      text: normalized.slice(0, start + block[0].trimEnd().length),
      complete: closedYaml || /\n/.test(block[0]),
    };
  }
  const opening = /^(`{3,}|~{3,})[^\r\n]*\r?\n/.exec(content);
  if (opening) {
    const closing = new RegExp(`^${opening[1][0]}{${opening[1].length},}[ \\t]*$`, "m");
    const rest = content.slice(opening[0].length);
    const end = closing.exec(rest);
    return end
      ? { text: normalized.slice(0, start + opening[0].length + end.index + end[0].length), complete: true }
      : { text: normalized, complete: false };
  }
  const boundary = /\r?\n[ \t]*\r?\n|\r?\n(?=:::)/.exec(content);
  const paragraph = boundary ? content.slice(0, boundary.index) : content;
  const sentences = Array.from(sentenceSegmenter.segment(paragraph));
  if (sentences.length > 2) {
    return { text: normalized.slice(0, start + sentences[2].index).trimEnd(), complete: true };
  }
  return {
    text: boundary ? normalized.slice(0, start + boundary.index).trimEnd() : normalized,
    complete: boundary !== null,
  };
}
