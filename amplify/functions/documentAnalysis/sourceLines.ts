/**
 * Lines of extracted page text, and the wrapped lines that finish an entry.
 *
 * PDF text comes out one visual line at a time, so a glossary entry or a
 * labelled fact that runs past the margin goes on in the next line:
 *
 *   Nucleus - The control center of eukaryotic cells, containing the cell's genetic material (DNA). It is surrounded by a
 *   double membrane called the nuclear envelope.
 *
 * Parsers that read single lines cut such entries off mid-sentence, and the cut
 * definition reaches word cards and question answers.
 */

export interface PageLine {
  /** The line without surrounding whitespace. */
  text: string;
  /** Offset of the untrimmed line in the page text. */
  start: number;
  /** Offset just past the untrimmed line (before its line break). */
  end: number;
}

export function pageLines(text: string): PageLine[] {
  const lines: PageLine[] = [];
  const breaks = /\r?\n/g;
  let start = 0;
  for (let match = breaks.exec(text); match; match = breaks.exec(text)) {
    lines.push({ text: text.slice(start, match.index).trim(), start, end: match.index });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start).trim(), start, end: text.length });
  return lines;
}

export function isHeadingLike(line: string): boolean {
  if (/^#{1,6}\s/.test(line)) return true;
  if (/^(?:chapter|section|unit|part|lesson|module|appendix)\b/i.test(line)) {
    return true;
  }
  // "All caps" only means something for scripts that have case.
  const isAllCaps = /\p{Lu}/u.test(line) && !/\p{Ll}/u.test(line);
  const words = line.match(/\p{L}{2,}/gu) ?? [];
  return isAllCaps && words.length >= 3;
}

/** A line that starts its own entry: "Term - definition" or "Label: value". */
export function startsEntry(line: string): boolean {
  const glossary = line.match(/^(.{1,100}?)\s+[—–-]\s+\S/u);
  if (glossary) {
    const term = glossary[1].replace(/[*_`]/g, "").trim();
    if (/^[\p{L}][\p{L}\p{M}\p{N}' ():,-]*$/u.test(term) && term.split(/\s+/).length <= 8) {
      return true;
    }
  }
  const label = line.match(/^([^:\n]{1,100}):\s*\S/);
  return Boolean(label && label[1].trim().split(/\s+/).length <= 6);
}

const LIST_ITEM = /^(?:[-*•▪◦‣]|\d+[.)]|[a-z][.)])\s+\S/iu;
const ENDS_SENTENCE = /[.!?;:。！？]["'”’)\]]*$/u;
const STARTS_CONTINUATION = /^[\p{Ll}\p{N}(“"'‘[]/u;
/** Lines this long can be wrapped; shorter ones ended on their own. */
const MIN_WRAPPED_LENGTH = 50;
const WRAPPED_SHARE_OF_WIDEST = 0.7;

/**
 * How many lines after `lines[index]` continue it because the line was
 * wrapped. A line continues the one before it when that line runs close to the
 * widest line on the page (so it reached the margin), has not finished its
 * sentence (or the next line plainly carries on, in lower case or a bracket),
 * and the next line is not blank, a heading, a list item or a new entry.
 */
export function wrappedLineCount(lines: PageLine[], index: number): number {
  const widest = Math.max(0, ...lines.map((line) => line.text.length));
  const wrapsAt = Math.max(MIN_WRAPPED_LENGTH, Math.floor(widest * WRAPPED_SHARE_OF_WIDEST));
  let count = 0;
  for (let next = index + 1; next < lines.length; next += 1) {
    const current = lines[next - 1].text;
    const following = lines[next].text;
    if (!following || current.length < wrapsAt) break;
    if (isHeadingLike(following) || LIST_ITEM.test(following) || startsEntry(following)) break;
    if (ENDS_SENTENCE.test(current) && !STARTS_CONTINUATION.test(following)) break;
    count += 1;
  }
  return count;
}

/** An entry with its wrapped lines: the text read as one line, and its exact source. */
export function entryWithWrappedLines(
  pageText: string,
  lines: PageLine[],
  index: number,
): { text: string; sourceText: string; lastIndex: number } {
  const lastIndex = index + wrappedLineCount(lines, index);
  const parts = lines.slice(index, lastIndex + 1).map((line) => line.text);
  return {
    text: parts.join(" "),
    // Evidence is located by an exact match in the page text, so keep the
    // original line breaks here.
    sourceText: pageText.slice(lines[index].start, lines[lastIndex].end).trim(),
    lastIndex,
  };
}
