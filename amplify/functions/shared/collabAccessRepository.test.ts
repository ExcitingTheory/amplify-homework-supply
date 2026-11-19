import { describe, expect, it, vi } from "vitest";
import {
  DynamoCollabAccessRepository,
  type CollabAccessTableConfig,
  type CollabDynamoClient,
} from "./collabAccessRepository";

const tables: CollabAccessTableConfig = {
  unit: "unit-table",
  collaboratorAccess: {
    tableName: "collaborator-access-table",
    byUnitId: "collaborator-by-unit",
  },
  word: "word-table",
  question: "question-table",
  file: "file-table",
  document: "document-table",
  parsedContent: "parsed-content-table",
  unitWord: { tableName: "unit-word-table", byWordId: "unit-word-by-word" },
  questionUnit: {
    tableName: "question-unit-table",
    byQuestionId: "question-unit-by-question",
  },
  unitFile: { tableName: "unit-file-table", byFileId: "unit-file-by-file" },
  grade: "grade-table",
  practiceSession: "practice-session-table",
  homeworkRoom: "homework-room-table",
  squad: "squad-table",
};

describe("DynamoCollabAccessRepository", () => {
  it("uses strongly consistent reads for records addressed by ID", async () => {
    const get = vi
      .fn<CollabDynamoClient["get"]>()
      .mockResolvedValue({ Item: { id: "unit-1" }, $metadata: {} });
    const query = vi.fn<CollabDynamoClient["query"]>();
    const repository = new DynamoCollabAccessRepository(
      { get, query },
      tables,
    );

    await expect(repository.getUnit("unit-1")).resolves.toEqual({
      id: "unit-1",
    });
    expect(get).toHaveBeenCalledWith({
      TableName: "unit-table",
      Key: { id: "unit-1" },
      ConsistentRead: true,
    });
  });

  it("reads Document and ParsedContent records from their configured tables", async () => {
    const get = vi
      .fn<CollabDynamoClient["get"]>()
      .mockResolvedValueOnce({
        Item: { id: "document-1", owner: "user-1" },
        $metadata: {},
      })
      .mockResolvedValueOnce({
        Item: { id: "parsed-1", documentID: "document-1" },
        $metadata: {},
      });
    const repository = new DynamoCollabAccessRepository(
      { get, query: vi.fn<CollabDynamoClient["query"]>() },
      tables,
    );

    await expect(repository.getDocument("document-1")).resolves.toEqual({
      id: "document-1",
      owner: "user-1",
    });
    await expect(repository.getParsedContent("parsed-1")).resolves.toEqual({
      id: "parsed-1",
      documentID: "document-1",
    });
    expect(get).toHaveBeenNthCalledWith(1, {
      TableName: "document-table",
      Key: { id: "document-1" },
      ConsistentRead: true,
    });
    expect(get).toHaveBeenNthCalledWith(2, {
      TableName: "parsed-content-table",
      Key: { id: "parsed-1" },
      ConsistentRead: true,
    });
  });

  it("confirms GSI results against the base table before granting linked access", async () => {
    const query = vi.fn<CollabDynamoClient["query"]>().mockResolvedValue({
      Items: [{ id: "join-1", wordID: "word-1" }],
      $metadata: {},
    });
    const get = vi.fn<CollabDynamoClient["get"]>().mockResolvedValue({
      Item: {
        id: "join-1",
        wordID: "word-1",
        unitID: "unit-1",
      },
      $metadata: {},
    });
    const repository = new DynamoCollabAccessRepository({ get, query }, tables);

    await expect(repository.listUnitIdsForWord("word-1")).resolves.toEqual([
      "unit-1",
    ]);
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        TableName: "unit-word-table",
        IndexName: "unit-word-by-word",
        ConsistentRead: false,
        ExpressionAttributeValues: { ":foreignId": "word-1" },
      }),
    );
    expect(get).toHaveBeenCalledWith({
      TableName: "unit-word-table",
      Key: { id: "join-1" },
      ConsistentRead: true,
    });
  });

  it("ignores stale GSI entries when the consistent base-table read no longer finds the link", async () => {
    const query = vi.fn<CollabDynamoClient["query"]>().mockResolvedValue({
      Items: [{ id: "deleted-join", wordID: "word-1" }],
      $metadata: {},
    });
    const get = vi.fn<CollabDynamoClient["get"]>().mockResolvedValue({
      $metadata: {},
    });
    const repository = new DynamoCollabAccessRepository({ get, query }, tables);

    await expect(repository.listUnitIdsForWord("word-1")).resolves.toEqual([]);
  });
});
