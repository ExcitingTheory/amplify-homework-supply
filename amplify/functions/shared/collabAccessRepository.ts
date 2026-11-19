import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  type GetCommandInput,
  type GetCommandOutput,
  type QueryCommandInput,
  type QueryCommandOutput,
} from "@aws-sdk/lib-dynamodb";
import type {
  CollabAccessRepository,
  CollabCollaboratorRecord,
  CollabGradeRecord,
  CollabHomeworkRoomRecord,
  CollabParsedContentRecord,
  CollabPracticeSessionRecord,
  CollabSquadRecord,
  CollabUnitRecord,
} from "./collabAccess";

export interface CollabDynamoClient {
  get(input: GetCommandInput): Promise<GetCommandOutput>;
  query(input: QueryCommandInput): Promise<QueryCommandOutput>;
}

export interface CollabAccessTableConfig {
  unit: string;
  collaboratorAccess: {
    tableName: string;
    byUnitId: string;
  };
  word: string;
  question: string;
  file: string;
  document: string;
  parsedContent: string;
  unitWord: {
    tableName: string;
    byWordId: string;
  };
  questionUnit: {
    tableName: string;
    byQuestionId: string;
  };
  unitFile: {
    tableName: string;
    byFileId: string;
  };
  grade: string;
  practiceSession: string;
  homeworkRoom: string;
  squad: string;
}

function isDeleted(record: Record<string, unknown>): boolean {
  return (
    record._deleted === true ||
    (typeof record.deletedAt === "string" && record.deletedAt.length > 0)
  );
}

export function createDefaultCollabDynamoClient(): CollabDynamoClient {
  const documentClient = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: process.env.AWS_REGION || "us-east-1" }),
  );
  return {
    get: (input) => documentClient.send(new GetCommand(input)),
    query: (input) => documentClient.send(new QueryCommand(input)),
  };
}

export class DynamoCollabAccessRepository implements CollabAccessRepository {
  constructor(
    private readonly client: CollabDynamoClient,
    private readonly tables: CollabAccessTableConfig,
  ) {}

  getUnit(id: string): Promise<CollabUnitRecord | null> {
    return this.getById<CollabUnitRecord>(this.tables.unit, id);
  }

  async listCollaboratorsForUnit(
    unitId: string,
  ): Promise<CollabCollaboratorRecord[]> {
    return this.queryRelatedRecords(
      this.tables.collaboratorAccess.tableName,
      this.tables.collaboratorAccess.byUnitId,
      "unitID",
      unitId,
    );
  }

  getWord(id: string): Promise<Record<string, unknown> | null> {
    return this.getById(this.tables.word, id);
  }

  getQuestion(id: string): Promise<Record<string, unknown> | null> {
    return this.getById(this.tables.question, id);
  }

  getFile(id: string): Promise<Record<string, unknown> | null> {
    return this.getById(this.tables.file, id);
  }

  getDocument(id: string): Promise<Record<string, unknown> | null> {
    return this.getById(this.tables.document, id);
  }

  getParsedContent(id: string): Promise<CollabParsedContentRecord | null> {
    return this.getById<CollabParsedContentRecord>(
      this.tables.parsedContent,
      id,
    );
  }

  async listUnitIdsForWord(wordId: string): Promise<string[]> {
    return this.unitIdsForRelatedRecord(
      this.tables.unitWord.tableName,
      this.tables.unitWord.byWordId,
      "wordID",
      wordId,
    );
  }

  async listUnitIdsForQuestion(questionId: string): Promise<string[]> {
    return this.unitIdsForRelatedRecord(
      this.tables.questionUnit.tableName,
      this.tables.questionUnit.byQuestionId,
      "questionID",
      questionId,
    );
  }

  async listUnitIdsForFile(fileId: string): Promise<string[]> {
    return this.unitIdsForRelatedRecord(
      this.tables.unitFile.tableName,
      this.tables.unitFile.byFileId,
      "fileID",
      fileId,
    );
  }

  getGrade(id: string): Promise<CollabGradeRecord | null> {
    return this.getById<CollabGradeRecord>(this.tables.grade, id);
  }

  getPracticeSession(id: string): Promise<CollabPracticeSessionRecord | null> {
    return this.getById<CollabPracticeSessionRecord>(
      this.tables.practiceSession,
      id,
    );
  }

  getHomeworkRoom(id: string): Promise<CollabHomeworkRoomRecord | null> {
    return this.getById<CollabHomeworkRoomRecord>(this.tables.homeworkRoom, id);
  }

  getSquad(id: string): Promise<CollabSquadRecord | null> {
    return this.getById<CollabSquadRecord>(this.tables.squad, id);
  }

  private async getById<T extends Record<string, unknown>>(
    tableName: string,
    id: string,
  ): Promise<T | null> {
    const result = await this.client.get({
      TableName: tableName,
      Key: { id },
      ConsistentRead: true,
    });
    return (result.Item as T | undefined) ?? null;
  }

  private async queryRelatedRecords<T extends Record<string, unknown>>(
    tableName: string,
    indexName: string,
    foreignKey: string,
    foreignId: string,
  ): Promise<T[]> {
    const records: T[] = [];
    let exclusiveStartKey: QueryCommandInput["ExclusiveStartKey"];

    do {
      const page = await this.client.query({
        TableName: tableName,
        IndexName: indexName,
        KeyConditionExpression: "#foreignKey = :foreignId",
        ExpressionAttributeNames: { "#foreignKey": foreignKey },
        ExpressionAttributeValues: { ":foreignId": foreignId },
        ConsistentRead: false,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      });

      const indexedRecords = page.Items ?? [];
      for (let index = 0; index < indexedRecords.length; index += 25) {
        const batch = indexedRecords.slice(index, index + 25);
        // Wrap each record in an array so Promise.all yields T[] rather than Awaited<T>.
        const currentRecords = await Promise.all(
          batch.map(async (indexedRecord): Promise<T[]> => {
            if (typeof indexedRecord.id !== "string") {
              throw new Error("Collaboration relationship index record has no id");
            }
            const currentRecord = await this.getById<T>(
              tableName,
              indexedRecord.id,
            );
            if (
              !currentRecord ||
              isDeleted(currentRecord) ||
              currentRecord[foreignKey] !== foreignId
            ) {
              return [];
            }
            return [currentRecord];
          }),
        );
        for (const currentRecord of currentRecords) {
          records.push(...currentRecord);
        }
      }

      exclusiveStartKey = page.LastEvaluatedKey;
    } while (exclusiveStartKey);

    return records;
  }

  private async unitIdsForRelatedRecord(
    tableName: string,
    indexName: string,
    foreignKey: string,
    foreignId: string,
  ): Promise<string[]> {
    const relations = await this.queryRelatedRecords<Record<string, unknown>>(
      tableName,
      indexName,
      foreignKey,
      foreignId,
    );
    const unitIds = relations.map((relation) => relation.unitID);
    if (unitIds.some((unitId) => typeof unitId !== "string")) {
      throw new Error("Collaboration relationship record has no unitID");
    }
    return [
      ...new Set(
        unitIds.filter((unitId): unitId is string => typeof unitId === "string"),
      ),
    ];
  }
}
