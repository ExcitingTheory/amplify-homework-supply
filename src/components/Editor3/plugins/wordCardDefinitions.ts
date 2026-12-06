import { normalizeSuggestionBlockLines } from "./suggestionReferences";

/**
 * Definitions of listed vocabulary words go in word cards, not prose.
 *
 * The completion route asks the model to insert a word's :::word card instead
 * of defining it in a sentence, but the model still writes definitions as
 * prose ("The **nucleus** serves as the control center..."), often with the
 * cards repeated further down. Here a sentence that opens by defining a listed
 * word becomes that word's card, a later card for the same word is dropped,
 * and a sentence defining a word whose card is already shown above is dropped.
 */

export interface CardWord {
  ref: string;
  phrase: string;
  /** The word's dictionary definition, which its card shows. */
  definition?: string;
}

export interface WordCardOptions {
  /**
   * The completion carries on the text before the caret, so its first sentence
   * may finish one the instructor started and must stay prose.
   */
  continuesText?: boolean;
}

const WORD_CARD_LINE = /^[ \t]*:::word\[(w\d+)\][ \t]*$/;
const BLOCK_CODE_LINE = /^[ \t]{0,3}(?:[-+*][ \t]+|\d{1,9}[.)][ \t]+)?:::/;
const FENCE_LINE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+)(.*)$/;
const NON_PROSE = /^[ \t]*(?:#{1,6}[ \t]|>|\|)/;
const SENTENCE_BREAK = /(?<=[.!?]["'”’)\]*_]*)\s+(?=[*_"“‘(\[]*\p{Lu})/u;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The phrase, and its plural or singular, longest first. */
function termVariants(phrase: string): string[] {
  const term = phrase.trim();
  const variants = new Set([term]);
  if (/es$/i.test(term)) variants.add(term.slice(0, -2));
  if (/s$/i.test(term)) variants.add(term.slice(0, -1));
  else {
    variants.add(`${term}s`);
    variants.add(`${term}es`);
  }
  return [...variants]
    .filter((variant) => variant.length >= 2)
    .sort((a, b) => b.length - a.length);
}

// "is" or "are" alone defines unless it introduces a state or a place
// ("is surrounded by", "are found in", "is often called" ...).
const NOT_A_DEFINITION =
  "(?:not|also|often|usually|sometimes|typically|only|found|made|seen|held|kept|located|surrounded|\\p{L}+ed)\\b";

// A short opening phrase may come before the word ("In eukaryotic cells, the
// nucleus serves as ..."), and a short aside after it ("Ribosomes, on the other
// hand, are ...").
const LEAD_IN = "(?:[^,.;:!?\\n]{1,60},\\s+)?";
const ASIDE = "(?:,\\s*[^,.;:!?\\n]{1,40},)?";

function definitionPattern(phrase: string): RegExp {
  const term = termVariants(phrase).map(escapeRegExp).join("|");
  const marked = `(?:\\*\\*|__|\\*|_)?(?:${term})(?:\\*\\*|__|\\*|_)?`;
  return new RegExp(
    `^${LEAD_IN}(?:(?:the|a|an)\\s+)?${marked}(?:\\s*\\([^)]{0,80}\\))?${ASIDE}(?:` +
      `,?\\s+(?:` +
      `(?:is|are)\\s+(?:defined|known|described)\\s+as` +
      `|can\\s+be\\s+(?:defined|described)\\s+as` +
      `|(?:is|are|was|were)\\s+(?!${NOT_A_DEFINITION})` +
      `|refers?\\s+to|means?|serves?\\s+as|acts?\\s+as|functions?\\s+as|describes?` +
      `)` +
      `|\\s*(?::|[—–]|\\s-)\\s+\\S)`,
    "iu",
  );
}

const STOP_WORDS = new Set([
  "about", "also", "among", "and", "are", "because", "been", "being", "between", "both",
  "but", "called", "can", "could", "does", "each", "either", "even", "every", "for", "from",
  "have", "here", "into", "its", "known", "like", "many", "more", "most", "much", "often",
  "only", "other", "over", "referred", "same", "some", "such", "than", "that", "their",
  "them", "then", "there", "these", "they", "this", "those", "through", "under", "very",
  "well", "were", "what", "when", "where", "which", "while", "with", "within", "would",
]);

/** Meaningful words, lightly stemmed: "Cells" and "cell's" both give "cell". */
function contentWords(text: string): string[] {
  return (text.toLowerCase().match(/\p{L}[\p{L}'’-]*/gu) ?? [])
    .map((word) => word.replace(/['’]s$/u, "").replace(/(?<=\p{L}{3})s$/u, ""))
    .filter((word) => word.length >= 4 && !STOP_WORDS.has(word));
}

/** Content words a sentence needs to share with the definition, at least. */
const MIN_SHARED_WORDS = 3;
/** Share of the sentence's own content words that must come from the definition. */
const MIN_SHARED_SHARE = 0.4;
/** The word must come this early, as the sentence's subject. */
const SUBJECT_WITHIN_WORDS = 12;
/**
 * A sentence after a card that repeats this much of the card's definition,
 * without naming the word ("These small structures are composed of RNA and
 * proteins..."), only says the card again.
 */
const REPEAT_SHARE = 0.6;

/** How many of the sentence's content words, and what share of them, come from the definition. */
function sharedWithDefinition(sentence: string, phrase: string, definition: string) {
  const own = new Set(contentWords(phrase));
  const words = [...new Set(contentWords(sentence))].filter((word) => !own.has(word));
  const defined = new Set(contentWords(definition));
  const shared = words.filter((word) => defined.has(word)).length;
  return { shared, share: words.length ? shared / words.length : 0 };
}

/**
 * A sentence that names the word early and repeats its definition is a prose
 * definition, however it is phrased ("is often referred to as the control
 * center of eukaryotic cells" against "The control center of eukaryotic
 * cells, ..."). Returns the share of the sentence's words that come from the
 * definition, or 0 when it is not a restatement.
 */
function definitionOverlap(sentence: string, phrase: string, definition: string | undefined): number {
  if (!definition?.trim()) return 0;
  const terms = termVariants(phrase).map(escapeRegExp).join("|");
  const mention = new RegExp(`(?:^|[^\\p{L}])(?:${terms})(?![\\p{L}])`, "iu").exec(sentence);
  if (!mention) return 0;
  const before = sentence.slice(0, mention.index).match(/\S+/g)?.length ?? 0;
  if (before >= SUBJECT_WITHIN_WORDS) return 0;
  const { shared, share } = sharedWithDefinition(sentence, phrase, definition);
  return shared >= MIN_SHARED_WORDS && share >= MIN_SHARED_SHARE ? share : 0;
}

type Piece = { kind: "text"; text: string } | { kind: "card"; ref: string };

/**
 * Turns prose definitions of the listed words into their word cards. Returns
 * the markdown unchanged when no listed word is defined in prose.
 */
export function definitionsAsWordCards(
  markdown: string,
  vocabulary: CardWord[] | undefined,
  options: WordCardOptions = {},
): string {
  const words = (vocabulary ?? [])
    .filter((word) => /^w\d+$/.test(word.ref) && word.phrase?.trim())
    .map((word) => ({
      ref: word.ref,
      phrase: word.phrase,
      definition: word.definition,
      pattern: definitionPattern(word.phrase),
    }))
    // Longer phrases first, so "Nuclear envelope" wins over "Nucleus"-like stems.
    .sort((a, b) => b.pattern.source.length - a.pattern.source.length);
  if (words.length === 0) return markdown;

  // Leading whitespace decides where an inline completion lands; keep it.
  const leading = /^\s*/.exec(markdown)![0];
  const lines = normalizeSuggestionBlockLines(markdown.slice(leading.length)).split("\n");
  // Words whose cards the reader has already seen, in order.
  const shown = new Set<string>();
  // A sentence can name two listed words ("The nucleus is enclosed by the
  // nuclear envelope, a double membrane with pores..."): it defines the one
  // whose definition it repeats most closely. A word whose card is not shown
  // yet comes first, so the sentence becomes that card instead of being
  // dropped as a repeat of the card above.
  const bestRestatement = (text: string) => {
    let best: (typeof words)[number] | undefined;
    let bestShare = 0;
    let bestNew: (typeof words)[number] | undefined;
    let bestNewShare = 0;
    for (const word of words) {
      const share = definitionOverlap(text, word.phrase, word.definition);
      if (share > bestShare) [best, bestShare] = [word, share];
      if (!shown.has(word.ref) && share > bestNewShare) [bestNew, bestNewShare] = [word, share];
    }
    return bestNew ?? best;
  };
  const definedWord = (sentence: string) => {
    const text = sentence.trim();
    return (
      words.find(({ pattern }) => pattern.test(text)) ??
      bestRestatement(text)
    )?.ref;
  };
  const byRef = new Map(words.map((word) => [word.ref, word]));
  // Once a word's card is shown, a later sentence about the word is dropped
  // only when it says the definition again; "The nucleus is responsible for
  // regulating gene expression" adds to the card and stays.
  const repeatsCard = (sentence: string, ref: string, named: boolean) => {
    const word = byRef.get(ref);
    if (!word?.definition?.trim()) return named;
    if (named) return definitionOverlap(sentence, word.phrase, word.definition) > 0;
    const { shared, share } = sharedWithDefinition(sentence, word.phrase, word.definition);
    return shared >= MIN_SHARED_WORDS && share >= REPEAT_SHARE;
  };
  // The card the reader saw last; the sentences after it may repeat it.
  let lastCard: string | undefined;

  const placed = new Set<string>();
  const output: Array<{ pieces: Piece[]; prose: boolean }> = [];
  const leadIns = new Set<number>();
  let changed = false;
  let fence: { marker: string; length: number } | null = null;
  let firstContent = true;

  // Splits prose into sentences and replaces defining ones with cards.
  const rewrite = (text: string, protectFirstSentence: boolean): Piece[] => {
    const pieces: Piece[] = [];
    let buffer: string[] = [];
    const flush = () => {
      if (buffer.length) pieces.push({ kind: "text", text: buffer.join(" ") });
      buffer = [];
    };
    text.split(SENTENCE_BREAK).forEach((sentence, index) => {
      const protectedSentence = protectFirstSentence && index === 0;
      const ref = protectedSentence ? undefined : definedWord(sentence);
      if (!ref) {
        if (!protectedSentence && lastCard && repeatsCard(sentence, lastCard, false)) {
          changed = true;
          return;
        }
        buffer.push(sentence.trim());
        return;
      }
      if (shown.has(ref)) {
        // Its card is already above.
        if (repeatsCard(sentence, ref, true)) changed = true;
        else buffer.push(sentence.trim());
        return;
      }
      changed = true;
      flush();
      pieces.push({ kind: "card", ref });
      shown.add(ref);
      placed.add(ref);
      lastCard = ref;
    });
    flush();
    return pieces;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = FENCE_LINE.exec(line);
    if (fence || fenceMatch) {
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        if (!fence) fence = { marker, length: fenceMatch[1].length };
        else if (fence.marker === marker && fenceMatch[1].length >= fence.length) fence = null;
      }
      output.push({ pieces: [{ kind: "text", text: line }], prose: false });
      firstContent = false;
      continue;
    }
    if (!line.trim()) {
      output.push({ pieces: [{ kind: "text", text: line }], prose: false });
      continue;
    }
    const card = WORD_CARD_LINE.exec(line);
    if (card) {
      if (placed.has(card[1])) {
        // Moved up to where the word was defined.
        changed = true;
        const before = [...output].reverse().find((entry) => entry.pieces.some((piece) => piece.kind === "card" || piece.text.trim()));
        if (before?.prose && before.pieces.at(-1)?.kind === "text" &&
            /:\s*$/.test((before.pieces.at(-1) as { text: string }).text)) {
          leadIns.add(output.indexOf(before));
        }
        continue;
      }
      shown.add(card[1]);
      lastCard = card[1];
      output.push({ pieces: [{ kind: "text", text: line }], prose: false });
      firstContent = false;
      continue;
    }
    if (BLOCK_CODE_LINE.test(line) || NON_PROSE.test(line)) {
      output.push({ pieces: [{ kind: "text", text: line }], prose: false });
      firstContent = false;
      continue;
    }
    const protect = Boolean(options.continuesText) && firstContent && index === 0;
    firstContent = false;
    const item = LIST_ITEM.exec(line);
    if (item) {
      const pieces = rewrite(item[2], protect);
      if (pieces[0]?.kind === "text") pieces[0] = { kind: "text", text: item[1] + pieces[0].text };
      output.push({ pieces, prose: true });
      continue;
    }
    // A paragraph runs until a blank line or a line that is not prose.
    let end = index;
    while (
      end + 1 < lines.length && lines[end + 1].trim() &&
      !FENCE_LINE.test(lines[end + 1]) && !BLOCK_CODE_LINE.test(lines[end + 1]) &&
      !NON_PROSE.test(lines[end + 1]) && !LIST_ITEM.test(lines[end + 1])
    ) end += 1;
    output.push({ pieces: rewrite(lines.slice(index, end + 1).join("\n"), protect), prose: true });
    index = end;
  }
  if (!changed) return markdown;

  // A lead-in such as "Let's look at these words:" whose cards moved away.
  for (const position of leadIns) {
    const next = output.slice(position + 1).find((entry) =>
      entry.pieces.some((piece) => piece.kind === "card" || piece.text.trim()));
    const leadsIntoBlock = next && (!next.prose || next.pieces[0]?.kind === "card");
    if (!leadsIntoBlock) output[position] = { pieces: [], prose: true };
  }

  const text = output
    .map(({ pieces }) => pieces
      .map((piece) => (piece.kind === "card" ? `\n:::word[${piece.ref}]\n` : piece.text))
      .join("\n"))
    .join("\n");
  // Cards need a blank line on each side; collapse the extra ones.
  const body = text.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").replace(/\n+$/, "");
  return leading + body + (/\n$/.test(markdown) && !/^\s*$/.test(markdown) ? "\n" : "");
}
