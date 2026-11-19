import type { CollabAccessTableConfig } from "./collabAccessRepository";

type RequiredEnvironmentVariable = (name: string) => string;

export function createCollabAccessTableConfig(
  requiredEnvironmentVariable: RequiredEnvironmentVariable,
): CollabAccessTableConfig {
  return {
    unit: requiredEnvironmentVariable("COLLAB_UNIT_TABLE_NAME"),
    collaboratorAccess: {
      tableName: requiredEnvironmentVariable(
        "COLLAB_COLLABORATOR_ACCESS_TABLE_NAME",
      ),
      byUnitId: "byUnitId",
    },
    word: requiredEnvironmentVariable("COLLAB_WORD_TABLE_NAME"),
    question: requiredEnvironmentVariable("COLLAB_QUESTION_TABLE_NAME"),
    file: requiredEnvironmentVariable("COLLAB_FILE_TABLE_NAME"),
    document: requiredEnvironmentVariable("COLLAB_DOCUMENT_TABLE_NAME"),
    parsedContent: requiredEnvironmentVariable(
      "COLLAB_PARSED_CONTENT_TABLE_NAME",
    ),
    unitWord: {
      tableName: requiredEnvironmentVariable("COLLAB_UNIT_WORD_TABLE_NAME"),
      byWordId: "byWordId",
    },
    questionUnit: {
      tableName: requiredEnvironmentVariable(
        "COLLAB_QUESTION_UNIT_TABLE_NAME",
      ),
      byQuestionId: "byQuestionId",
    },
    unitFile: {
      tableName: requiredEnvironmentVariable("COLLAB_UNIT_FILE_TABLE_NAME"),
      byFileId: "byFileId",
    },
    grade: requiredEnvironmentVariable("COLLAB_GRADE_TABLE_NAME"),
    practiceSession: requiredEnvironmentVariable(
      "COLLAB_PRACTICE_SESSION_TABLE_NAME",
    ),
    homeworkRoom: requiredEnvironmentVariable(
      "COLLAB_HOMEWORK_ROOM_TABLE_NAME",
    ),
    squad: requiredEnvironmentVariable("COLLAB_SQUAD_TABLE_NAME"),
  };
}
