import { describe, expect, it } from "vitest";
import { parseInstructorLesson } from "../e2e/demos/instructorLesson";

describe("instructor-to-learner demo handoff", () => {
  const lesson = {
    unitId: "new-unit",
    assignmentId: "new-assignment",
    sectionId: "biology-section",
    aiQuestionPrompt: "What is cell theory?",
    aiQuestionAnswer: "All living organisms are composed of one or more cells.",
    customQuestionPrompt: "What do chloroplasts do?",
    customQuestionAnswer: "They capture light for photosynthesis.",
    answerWordById: { "word-1": "Mitochondria", "word-2": "Cell wall" },
  };

  it("preserves the new assignment and AI question", () => {
    expect(parseInstructorLesson(lesson)).toEqual(lesson);
  });

  it.each([
    null,
    {},
    { unitId: "new-unit" },
    { unitId: "", assignmentId: "assignment", sectionId: "section" },
    { unitId: "unit", assignmentId: "assignment", sectionId: "section" },
    {
      unitId: "unit", assignmentId: "assignment", sectionId: "section",
      aiQuestionPrompt: "AI question", aiQuestionAnswer: "AI answer",
    },
    { ...lesson, customQuestionAnswer: "" },
    { ...lesson, answerWordById: {} },
    { ...lesson, answerWordById: { "word-1": "" } },
    { ...lesson, answerWordById: ["Mitochondria"] },
  ])(
    "rejects an incomplete handoff without falling back to a seeded workbook: %j",
    (value) => expect(() => parseInstructorLesson(value)).toThrow(),
  );
});
