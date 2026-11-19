import type {
  GTVocab,
  ThothCard,
} from "../../test/integration/thoth/scoreExtraction";
import type { CallResponseScript } from "../../src/utils/callResponse/script";
import { computeResponseWindow } from "../../src/utils/callResponse/responseWindow";

const GLOSSARY_CARD_SETS: Record<string, string[]> = {
  "ref-glossary-qabalah": ["sephiroth", "worlds", "hebrewLetters"],
  "ref-glossary-astrology": ["planets", "signs", "elements"],
  "ref-glossary-tarot": ["glossary"],
  "ref-glossary-colour-chakra": ["other"],
};

const FIELD_ORDER = [
  /^(number|rank|suit|title)$/i,
  /(planet|element|sign|decan)/i,
  /(hebrew|letter)/i,
  /(path|tree|seph|join|connect)/i,
  /(zodiac|date|degree|span)/i,
  /(court|rank)/i,
  /(colour|color|scale|chakra)/i,
];

function fieldLabel(field: string): string {
  return field
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function fieldOrder(field: string): number {
  const index = FIELD_ORDER.findIndex((pattern) => pattern.test(field));
  return index === -1 ? FIELD_ORDER.length : index;
}

export function buildCallResponseScript(
  card: ThothCard,
  vocabulary: GTVocab[] = [],
): CallResponseScript {
  const glossarySets = GLOSSARY_CARD_SETS[card.key];
  const facts = glossarySets
    ? []
    : card.facts
        .map((fact, index) => ({ fact, index }))
        .filter(({ fact }) => !fact.sourceDefect)
        .sort(
          (left, right) =>
            fieldOrder(left.fact.field) - fieldOrder(right.fact.field) ||
            left.index - right.index,
        );
  const cues: CallResponseScript["cues"] = [];

  for (const { fact } of facts) {
    const label = fieldLabel(fact.field);
    const cueID = `${card.key}-${fact.field}`;
    const slide = { type: "text" as const, text: card.title };
    cues.push(
      {
        id: `${cueID}-prompt`,
        kind: "prompt",
        text: `${card.title}. ${label}?`,
        slide,
      },
      {
        id: `${cueID}-response`,
        kind: "response",
        expected: fact.value,
        accept: [...(fact.accept ?? [])],
        field: fact.field,
        ...computeResponseWindow(fact.value),
        slide,
      },
      {
        id: `${cueID}-answer`,
        kind: "answer",
        text: `${label}: ${fact.value}.`,
        slide,
      },
    );
  }

  if (glossarySets) {
    const slide = { type: "text" as const, text: card.title };
    const glossaryEntries = vocabulary.filter((entry) =>
      glossarySets.includes(entry.set),
    );
    for (const [index, entry] of glossaryEntries.entries()) {
      const cueID = `${card.key}-glossary-${index}`;
      cues.push(
        {
          id: `${cueID}-prompt`,
          kind: "prompt",
          text: entry.term,
          slide,
        },
        {
          id: `${cueID}-response`,
          kind: "response",
          expected: entry.definition,
          accept: [],
          field: `glossary:${entry.set}`,
          ...computeResponseWindow(entry.definition),
          slide,
        },
        {
          id: `${cueID}-answer`,
          kind: "answer",
          text: entry.definition,
          slide,
        },
      );
    }
  }

  return {
    id: card.key,
    title: card.title,
    voices: { narrator: "alloy", answer: "nova" },
    cues,
  };
}
