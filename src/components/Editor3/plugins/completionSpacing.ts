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

// A run of letters, marks and digits, with inner apostrophes ("don't").
const TRAILING_WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*$/u;
const MAX_ECHO_WORD_LENGTH = 40;
const STARTS_WITH_WORD = /^[\p{L}\p{N}]/u;

/**
 * The word the text ends with, when the text might stop partway through it:
 * it ends in a letter or digit of a script that separates words with spaces.
 * Whether the text ends mid-word cannot be told from the text alone, so the
 * completion is asked to begin by writing this word again in full, and
 * `removeRepeatedText` takes it off again.
 */
export function trailingWordForEcho(text: string): string | null {
  const word = TRAILING_WORD.exec(text)?.[0];
  if (!word || word.length > MAX_ECHO_WORD_LENGTH) return null;
  if (NO_SPACE_SCRIPT.test(word)) return null;
  return word;
}

/** Where each word of `text` starts, first to last. */
function wordStarts(text: string): number[] {
  const starts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (!/\s/u.test(text[i]) && (i === 0 || /\s/u.test(text[i - 1]))) starts.push(i);
  }
  return starts;
}

/**
 * Prepares an inline completion of `text` (the text sent for completion) for
 * `spaceCompletion`, when `text` ends in a word (`trailingWordForEcho`).
 *
 * The model is unreliable at marking a new word with a leading space ("how
 * to" came back as "order food", shown as "how toorder food"). Replies are
 * asked to repeat the final word, and some repeat more of the text or all of
 * it ("Plants use sunlight" gave "Plants use sunlight to perform..."). Any
 * repeated ending of the text is removed, so what is left continues the
 * final word ("sunli" + "sunlight to grow" gives "ght to grow") or starts
 * with a space or punctuation. A reply that repeats nothing starts a new
 * word, so it gets a leading space when it begins with a letter or digit.
 *
 * @returns `pending` while what has arrived could still be a repeat (wait for
 * more, or at the end of the reply, there is nothing to add).
 */
export function removeRepeatedText(
  completion: string,
  text: string,
): { text: string; pending: boolean } {
  if (!trailingWordForEcho(text)) return { text: completion, pending: false };
  const body = completion.replace(LEADING_WHITESPACE, "");
  const lowerBody = body.toLocaleLowerCase();
  let pending = false;
  // Longest repeat first: all of the text, then from each later word on.
  for (const start of wordStarts(text)) {
    const repeat = text.slice(start);
    const lowerRepeat = repeat.toLocaleLowerCase();
    if (body.length <= repeat.length) {
      if (lowerRepeat.startsWith(lowerBody)) pending = true;
    } else if (body.slice(0, repeat.length).toLocaleLowerCase() === lowerRepeat) {
      return { text: body.slice(repeat.length), pending: false };
    }
  }
  if (pending) return { text: "", pending: true };
  return {
    text: STARTS_WITH_WORD.test(body) ? ` ${body}` : completion,
    pending: false,
  };
}
