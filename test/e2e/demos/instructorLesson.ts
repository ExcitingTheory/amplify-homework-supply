import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { recordingSettings } from "./recordingConfig.mjs";

const lessonPath = resolve(recordingSettings().outputDir, "instructor-lesson.json");

export interface InstructorLesson {
  unitId: string;
  assignmentId: string;
  sectionId: string;
  aiQuestionPrompt: string;
  aiQuestionAnswer: string;
  customQuestionPrompt: string;
  customQuestionAnswer: string;
  answerWordById: Record<string, string>;
}

export function parseInstructorLesson(value: unknown): InstructorLesson {
  if (!value || typeof value !== "object") {
    throw new Error("Instructor lesson must be an object");
  }
  if (
    !("unitId" in value) || typeof value.unitId !== "string" || !value.unitId.trim() ||
    !("assignmentId" in value) || typeof value.assignmentId !== "string" || !value.assignmentId.trim() ||
    !("sectionId" in value) || typeof value.sectionId !== "string" || !value.sectionId.trim() ||
    !("aiQuestionPrompt" in value) || typeof value.aiQuestionPrompt !== "string" || !value.aiQuestionPrompt.trim() ||
    !("aiQuestionAnswer" in value) || typeof value.aiQuestionAnswer !== "string" || !value.aiQuestionAnswer.trim() ||
    !("customQuestionPrompt" in value) || typeof value.customQuestionPrompt !== "string" || !value.customQuestionPrompt.trim() ||
    !("customQuestionAnswer" in value) || typeof value.customQuestionAnswer !== "string" || !value.customQuestionAnswer.trim() ||
    !("answerWordById" in value) || !value.answerWordById || typeof value.answerWordById !== "object" ||
    Array.isArray(value.answerWordById) || Object.entries(value.answerWordById).length === 0 ||
    !Object.entries(value.answerWordById).every(([id, word]) =>
      id.trim() && typeof word === "string" && word.trim())
  ) {
    throw new Error("Instructor lesson details are incomplete; finish the instructor recording first");
  }
  return {
    unitId: value.unitId,
    assignmentId: value.assignmentId,
    sectionId: value.sectionId,
    aiQuestionPrompt: value.aiQuestionPrompt,
    aiQuestionAnswer: value.aiQuestionAnswer,
    customQuestionPrompt: value.customQuestionPrompt,
    customQuestionAnswer: value.customQuestionAnswer,
    answerWordById: Object.fromEntries(Object.entries(value.answerWordById)),
  };
}

/**
 * What students type in the lesson's vocabulary answer block. Demo 1 adds it
 * in its default mode, which shows each word and asks for its definition, so
 * the answers are definitions in a student's own words, not the words.
 */
const STUDENT_DEFINITIONS: Record<string, string> = {
  mitochondria: "The part of the cell that turns food into energy the cell can use",
  "cell wall": "A stiff layer outside the cell membrane that supports and protects a plant cell",
};

export function studentDefinitionFor(word: string): string {
  const definition = STUDENT_DEFINITIONS[word.trim().toLowerCase()];
  if (!definition) throw new Error(`No student definition written for "${word}"`);
  return definition;
}

export function loadInstructorLesson(): InstructorLesson {
  return parseInstructorLesson(JSON.parse(readFileSync(lessonPath, "utf8")));
}

export function saveInstructorLesson(lesson: InstructorLesson): void {
  writeFileSync(lessonPath, JSON.stringify(parseInstructorLesson(lesson), null, 2));
}
