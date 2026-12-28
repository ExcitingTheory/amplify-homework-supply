/**
 * "Advanced Japanese Verbs": the Japanese 101 lesson that opens later. It is
 * assigned with an opening date, needs XP to unlock, and is what the last
 * Tokyo Quest chapter rewards, so it has to be a real published lesson.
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

const block = { version: 1, direction: null, format: "", indent: 0 };

const heading = (tag: "h1" | "h2", value: string) => ({
  ...block,
  type: "heading",
  tag,
  children: [text(value)],
});

const paragraph = (value: string) => ({
  ...block,
  type: "paragraph",
  textFormat: 0,
  textStyle: "",
  children: [text(value)],
});

const VERBS: Array<[string, string]> = [
  ["食べる (taberu, to eat)", "食べます → 食べて → 食べた"],
  ["飲む (nomu, to drink)", "飲みます → 飲んで → 飲んだ"],
  ["行く (iku, to go)", "行きます → 行って → 行った"],
  ["する (suru, to do)", "します → して → した"],
];

export const japaneseVerbsContent = {
  root: {
    ...block,
    type: "root",
    children: [
      heading("h1", "Advanced Japanese Verbs"),
      paragraph(
        "Japanese verbs change their ending instead of adding words like \"did\" or \"please\". Learn three forms and you can already say a great deal.",
      ),
      heading("h2", "Polite form, て-form and past"),
      {
        ...block,
        type: "list",
        listType: "bullet",
        start: 1,
        tag: "ul",
        children: VERBS.map(([verb, forms], index) => ({
          ...block,
          type: "listitem",
          value: index + 1,
          children: [text(`${verb}  `, 1), text(forms)],
        })),
      },
      paragraph(
        "行く is the exception to watch: its て-form is 行って, not 行いて.",
      ),
      heading("h2", "Practice"),
      paragraph("What is the て-form of 飲む (nomu, to drink)?"),
      {
        type: "quiz",
        version: 1,
        data: [
          { id: "jpn-verbs-quiz-1", answer: "飲んで (nonde)", correct: true },
          { id: "jpn-verbs-quiz-2", answer: "飲みて (nomite)", correct: false },
          { id: "jpn-verbs-quiz-3", answer: "飲って (notte)", correct: false },
          { id: "jpn-verbs-quiz-4", answer: "飲いて (noite)", correct: false },
        ],
      },
    ],
  },
};
