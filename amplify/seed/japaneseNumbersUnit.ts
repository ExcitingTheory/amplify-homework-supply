/**
 * "Japanese Numbers": a published Japanese unit that the seed leaves
 * unassigned, so there is always a lesson that fits Japanese 101 still to be
 * scheduled (feature video 7 assigns it, then removes the assignment).
 */

const text = (value: string, format = 0) => ({
  type: "text",
  text: value,
  format,
  detail: 0,
  mode: "normal",
  style: "",
  version: 1,
});

const heading = (tag: "h1" | "h2", value: string) => ({
  type: "heading",
  version: 1,
  tag,
  direction: null,
  format: "",
  indent: 0,
  children: [text(value)],
});

const paragraph = (...children: ReturnType<typeof text>[]) => ({
  type: "paragraph",
  version: 1,
  direction: null,
  format: "",
  indent: 0,
  textFormat: 0,
  textStyle: "",
  children,
});

const NUMBERS: Array<[string, string, string]> = [
  ["1", "いち", "ichi"],
  ["2", "に", "ni"],
  ["3", "さん", "san"],
  ["4", "よん / し", "yon / shi"],
  ["5", "ご", "go"],
  ["6", "ろく", "roku"],
  ["7", "なな / しち", "nana / shichi"],
  ["8", "はち", "hachi"],
  ["9", "きゅう / く", "kyū / ku"],
  ["10", "じゅう", "jū"],
];

export const JAPANESE_NUMBERS_UNIT = {
  name: "Japanese Numbers",
  description: "Counting from one to ten, and saying how many",
};

export const japaneseNumbersContent = {
  root: {
    type: "root",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    children: [
      heading("h1", "Japanese Numbers - Unit 2"),
      paragraph(text("Count from one to ten in Japanese, then use the numbers to say how many of something you have.")),
      heading("h2", "One to ten"),
      {
        type: "list",
        version: 1,
        listType: "bullet",
        start: 1,
        tag: "ul",
        direction: null,
        format: "",
        indent: 0,
        children: NUMBERS.map(([digit, kana, romaji], index) => ({
          type: "listitem",
          version: 1,
          value: index + 1,
          direction: null,
          format: "",
          indent: 0,
          children: [text(`${digit}  `, 1), text(`${kana} (${romaji})`)],
        })),
      },
      paragraph(text("Four, seven and nine each have two readings. Use よん, なな and きゅう when counting aloud.")),
      heading("h2", "Practice"),
      paragraph(text("What is 3 in Japanese?")),
      {
        type: "quiz",
        version: 1,
        data: [
          { id: "jpn-numbers-quiz-1", answer: "さん (san)", correct: true },
          { id: "jpn-numbers-quiz-2", answer: "ご (go)", correct: false },
          { id: "jpn-numbers-quiz-3", answer: "はち (hachi)", correct: false },
          { id: "jpn-numbers-quiz-4", answer: "に (ni)", correct: false },
        ],
      },
      paragraph(text("Say your phone number aloud in Japanese, one digit at a time.")),
    ],
  },
};
