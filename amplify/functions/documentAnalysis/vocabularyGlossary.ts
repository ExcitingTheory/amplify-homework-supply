import type { VocabularySourcePage } from "./vocabularySelection.js";
import { entryWithWrappedLines, pageLines } from "./sourceLines.js";

const GLOSSARY_ENTRY = /^(.{1,100}?)\s+[—–-]\s+(\S.*)$/u;

export function sourceDefinitions(pages: VocabularySourcePage[]) {
  const glossary = new Map<string, { term: string; page: number; sourceText: string; definition: string }>();
  for (const page of pages) {
    const lines = pageLines(page.text);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].text;
      if (/^(?:#{1,6}\s|(?:chapter|section|unit|part|lesson|module|appendix)\b)/i.test(line)) continue;
      if (!GLOSSARY_ENTRY.test(line)) continue;
      // A definition that ran past the margin goes on in the next lines.
      const entry = entryWithWrappedLines(page.text, lines, index);
      const match = entry.text.match(GLOSSARY_ENTRY);
      if (!match) continue;
      const term = match[1].replace(/\s*\(singular:[^)]+\)\s*$/i, "").replace(/[*_`]/g, "").trim();
      if (!/^[\p{L}][\p{L}\p{M}' ()-]*$/u.test(term) || term.split(/\s+/).length > 8) continue;
      let last = entry.lastIndex;
      const continuation: string[] = [];
      for (let next = last + 1; next < lines.length && /^\d+[.)]\s+\S/.test(lines[next].text); next += 1) {
        continuation.push(page.text.slice(lines[next].start, lines[next].end));
        last = next;
      }
      const key = term.normalize("NFKC").toLowerCase().trim();
      if (!glossary.has(key)) glossary.set(key, {
        term, page: page.pageNumber,
        sourceText: page.text.slice(lines[index].start, lines[last].end).trim(),
        definition: [match[2].trim(), ...continuation].join("\n"),
      });
      index = last;
    }
  }
  return [...glossary.values()];
}
