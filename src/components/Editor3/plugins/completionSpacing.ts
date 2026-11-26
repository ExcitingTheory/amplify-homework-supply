/**
 * Joins an inline completion to the text before the cursor. A completion that
 * finishes the current partial word attaches directly; a completion that starts
 * a new word, sentence, or block is separated by exactly one space.
 */

const LEADING_WHITESPACE = /^\s+/;
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u;
const CLOSING_PUNCTUATION = /^[.,!?;:%)\]}…'"”’»」』）】。、！？]/u;
const OPENING_PUNCTUATION = /[([{“‘«「『（【/-]$/u;
const BREAK_PUNCTUATION = /[.,!?;:)\]}”’»"']$/u;
const BLOCK_START = /^(?::::|```|~~~|#{1,6}\s|[-*+]\s|\d+[.)]\s|>)/;
const WORD_START = /^[\p{L}\p{N}([{“‘«"']/u;

/**
 * @param textBefore Text immediately before the suggestion in the same block.
 * @param suggestion Raw model completion; a leading space means it starts a new word.
 * @returns The completion with zero or one separating space.
 */
export function spaceCompletion(textBefore: string, suggestion: string): string {
  const leading = suggestion.match(LEADING_WHITESPACE)?.[0] ?? "";
  const body = suggestion.slice(leading.length);
  if (!body || !textBefore || /\s$/u.test(textBefore) || leading.includes("\n")) {
    return body;
  }

  const last = textBefore.slice(-1);
  if (
    BLOCK_START.test(body) ||
    CLOSING_PUNCTUATION.test(body) ||
    OPENING_PUNCTUATION.test(last) ||
    (NO_SPACE_SCRIPT.test(last) && NO_SPACE_SCRIPT.test(body[0]))
  ) {
    return body;
  }
  if (leading) return ` ${body}`;

  // Without a model-supplied space, only punctuation or a lowercase-to-capital
  // transition proves a new word starts here.
  const isDecimal = /\d[.,]$/u.test(textBefore) && /^\d/u.test(body);
  const startsNewWord =
    (BREAK_PUNCTUATION.test(last) && WORD_START.test(body) && !isDecimal) ||
    (/\p{Ll}$/u.test(last) && /^\p{Lu}/u.test(body));
  return startsNewWord ? ` ${body}` : body;
}
