import * as Y from "yjs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createLexicalYjsSeedUpdate,
  createCollabProjector,
  type CollabProjectionGraphql,
} from "./collabProjection";

function createWorkbookDoc() {
  const doc = new Y.Doc();
  doc.getMap("workbookData").set("completed", {
    complete: true,
    accuracy: 80,
  });
  doc.getMap("workbookData").set("incomplete", {
    complete: false,
    accuracy: 60,
  });
  doc.getMap("feedback").set("completed", { text: "Good work" });
  return doc;
}

describe("collaboration projections", () => {
  it("projects the shared Lexical root to the Unit draft and bumps contentVersion", async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> =
      [];
    const graphql: CollabProjectionGraphql = async (request) => {
      calls.push(request);
      return request.query.includes("getUnit")
        ? {
            data: {
              getUnit: {
                id: "unit-1",
                identityId: "identity-1",
                contentVersion: 4,
                draftContentHash: null,
                _version: 9,
              },
            },
          }
        : { data: { updateUnit: { id: "unit-1", _version: 10 } } };
    };
    const drafts: Array<{
      identityId: string;
      unitId: string;
      content: string;
    }> = [];
    const doc = new Y.Doc();
    Y.applyUpdate(
      doc,
      createLexicalYjsSeedUpdate(
        JSON.stringify({
          root: {
            children: [
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: "normal",
                    style: "",
                    text: "Shared draft",
                    type: "text",
                    version: 1,
                  },
                ],
                direction: null,
                format: "",
                indent: 0,
                type: "paragraph",
                version: 1,
              },
            ],
            direction: null,
            format: "",
            indent: 0,
            type: "root",
            version: 1,
          },
        }),
      ),
    );

    await createCollabProjector(graphql, {
      putDraft: async (identityId, unitId, content) => {
        drafts.push({ identityId, unitId, content });
      },
    })({ env: "sandbox", docType: "unit", docId: "unit-1" }, doc);

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      identityId: "identity-1",
      unitId: "unit-1",
    });
    expect(JSON.parse(drafts[0].content).root.children[0].children[0].text).toBe(
      "Shared draft",
    );
    expect(calls[1].variables?.input).toMatchObject({
      id: "unit-1",
      _version: 9,
      contentVersion: 5,
    });
    expect(calls[1].variables?.input).toHaveProperty(
      "draftContentHash",
      createHash("sha256").update(drafts[0].content).digest("hex"),
    );
    doc.destroy();
  });

  it("does not bump contentVersion again after a successful Unit projection", async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> =
      [];
    const drafts: string[] = [];
    let projectedHash: string | null = null;
    const graphql: CollabProjectionGraphql = async (request) => {
      calls.push(request);
      if (request.query.includes("getUnit")) {
        return {
          data: {
            getUnit: {
              id: "unit-1",
              identityId: "identity-1",
              contentVersion: projectedHash ? 5 : 4,
              draftContentHash: projectedHash,
              _version: projectedHash ? 10 : 9,
            },
          },
        };
      }
      projectedHash = String(
        (request.variables?.input as Record<string, unknown>)
          .draftContentHash,
      );
      return { data: { updateUnit: { id: "unit-1", _version: 10 } } };
    };
    const doc = new Y.Doc();
    Y.applyUpdate(
      doc,
      createLexicalYjsSeedUpdate(
        JSON.stringify({
          root: {
            children: [],
            direction: null,
            format: "",
            indent: 0,
            type: "root",
            version: 1,
          },
        }),
      ),
    );
    const projector = createCollabProjector(graphql, {
      putDraft: async (_identityId, _unitId, content) => {
        drafts.push(content);
      },
    });

    await projector({ env: "sandbox", docType: "unit", docId: "unit-1" }, doc);
    await projector({ env: "sandbox", docType: "unit", docId: "unit-1" }, doc);

    expect(drafts).toHaveLength(1);
    expect(calls.filter((call) => call.query.includes("mutation UpdateUnit")))
      .toHaveLength(1);
    doc.destroy();
  });

  it("projects ParsedContent through its page chunks without losing untouched lists", async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> =
      [];
    const existingChunk = {
      id: "document-1-chunk-0",
      _version: 3,
      _deleted: false,
      documentID: "document-1",
      fileID: "file-1",
      chunkIndex: 0,
      chunkCount: 1,
      vocabularyJSON: [{ word: "term", definition: "old", pages: [1] }],
      summariesJSON: [{ title: "Summary", content: "Text" }],
      objectivesJSON: [{ objective: "Learn" }],
      conceptsJSON: [{ concept: "Concept" }],
      questionsJSON: [{ prompt: "Question", answer: "Answer", pages: [1] }],
      pendingMediaJSON: [],
    };
    const graphql: CollabProjectionGraphql = async (request) => {
      calls.push(request);
      if (request.query.includes("getParsedContent(id:")) {
        return {
          data: {
            getParsedContent: {
              id: existingChunk.id,
              documentID: "document-1",
              fileID: "file-1",
              _deleted: false,
            },
          },
        };
      }
      if (request.query.includes("ListParsedContentChunks")) {
        return {
          data: {
            getDocument: {
              parsedContent: { items: [existingChunk], nextToken: null },
            },
          },
        };
      }
      return {
        data: {
          updateParsedContent: { id: existingChunk.id, _version: 4 },
        },
      };
    };
    const doc = new Y.Doc();
    doc.getMap("parsedContent").set("vocabularyJSON", [
      { word: "term", definition: "updated", pages: [1], ignored: "drop" },
    ]);

    await createCollabProjector(graphql)(
      { env: "sandbox", docType: "parsedContent", docId: existingChunk.id },
      doc,
    );

    const update = calls.find((call) =>
      call.query.includes("mutation UpdateParsedContent"),
    );
    expect(update?.variables?.input).toMatchObject({
      id: existingChunk.id,
      _version: 3,
      vocabularyJSON: [{ word: "term", definition: "updated", pages: [1] }],
      summariesJSON: [{ title: "Summary", content: "Text" }],
      objectivesJSON: [{ objective: "Learn" }],
      conceptsJSON: [{ concept: "Concept" }],
      questionsJSON: [{ prompt: "Question", answer: "Answer", pages: [1] }],
      pendingMediaJSON: [],
    });
    doc.destroy();
  });

  it("saves only tutors' feedback from the workbook, with the current Grade version", async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> =
      [];
    const responses = [
      {
        data: {
          getGrade: {
            id: "grade-1",
            data: {},
            feedback: {},
            percentComplete: 0,
            accuracy: 0,
            complete: false,
            _version: 7,
          },
        },
      },
      { data: { updateGrade: { id: "grade-1", _version: 8 } } },
    ];
    const graphql: CollabProjectionGraphql = async (request) => {
      calls.push(request);
      return responses.shift() ?? {};
    };
    const doc = createWorkbookDoc();

    await createCollabProjector(graphql)(
      { env: "sandbox", docType: "workbook", docId: "grade-1" },
      doc,
    );

    expect(calls).toHaveLength(2);
    // Block data, scores and completion are the gradeAction backend's.
    expect(calls[1].variables?.input).toEqual({
      id: "grade-1",
      _version: 7,
      feedback: JSON.stringify({ completed: { text: "Good work" } }),
    });
    doc.destroy();
  });

  it("does not mark a grade complete because every touched block is", async () => {
    const doc = new Y.Doc();
    doc.getMap("workbookData").set("only-block", { complete: true, accuracy: 100 });
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const graphql: CollabProjectionGraphql = async (request) => {
      calls.push(request);
      return calls.length === 1
        ? {
            data: {
              getGrade: {
                id: "grade-1",
                data: {},
                feedback: {},
                percentComplete: null,
                accuracy: null,
                complete: false,
                _version: 3,
              },
            },
          }
        : {};
    };

    await createCollabProjector(graphql)(
      { env: "sandbox", docType: "workbook", docId: "grade-1" },
      doc,
    );

    expect(calls).toHaveLength(1);
    doc.destroy();
  });

  it("skips a Grade update when the projection is unchanged", async () => {
    const doc = createWorkbookDoc();
    const calls: string[] = [];
    const graphql: CollabProjectionGraphql = async ({ query }) => {
      calls.push(query);
      return {
        data: {
          getGrade: {
            id: "grade-1",
            data: {
              incomplete: { accuracy: 60, complete: false },
              completed: { accuracy: 80, complete: true },
            },
            feedback: { completed: { text: "Good work" } },
            percentComplete: 50,
            accuracy: 70,
            complete: false,
            _version: 7,
          },
        },
      };
    };

    await createCollabProjector(graphql)(
      { env: "sandbox", docType: "workbook", docId: "grade-1" },
      doc,
    );

    expect(calls).toHaveLength(1);
    doc.destroy();
  });

  it("does not issue GraphQL requests for document types without a projection", async () => {
    const graphql: CollabProjectionGraphql = async () => {
      throw new Error("Unexpected GraphQL request");
    };
    const doc = new Y.Doc();

    await expect(
      createCollabProjector(graphql)(
        { env: "sandbox", docType: "chat", docId: "section-1" },
        doc,
      ),
    ).resolves.toBeUndefined();
    doc.destroy();
  });
});
