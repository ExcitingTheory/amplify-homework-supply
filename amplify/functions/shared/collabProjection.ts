import { createHash } from "node:crypto";
import { Y } from "../../../src/yjs/yjs";
import type { CollabDocLocation } from "./collabStorage";
import {
  mergeParsedContentChunks,
  saveParsedContentChunks,
} from "./parsedContentChunks";
import {
  createGraphqlParsedContentStore,
  listParsedContentChunksByRelation,
} from "./parsedContentGraphql";
import {
  PARSED_CONTENT_LISTS_SELECTION,
  toEntryList,
} from "./parsedContentLists";
import { createLexicalYjsSeedUpdate, projectLexicalYjsUpdate } from "./collabLexical";

const GET_GRADE_PROJECTION = /* GraphQL */ `
  query GetGradeProjection($id: ID!) {
    getGrade(id: $id) {
      id
      data
      feedback
      percentComplete
      accuracy
      complete
      _version
    }
  }
`;

const GET_UNIT_PROJECTION = /* GraphQL */ `
  query GetUnitProjection($id: ID!) {
    getUnit(id: $id) {
      id
      identityId
      contentVersion
      draftContentHash
      _version
    }
  }
`;

const UPDATE_UNIT_PROJECTION = /* GraphQL */ `
  mutation UpdateUnitProjection($input: UpdateUnitInput!) {
    updateUnit(input: $input) {
      id
      _version
    }
  }
`;

const GET_PARSED_CONTENT_PROJECTION = /* GraphQL */ `
  query GetParsedContentProjection($id: ID!) {
    getParsedContent(id: $id) {
      id
      documentID
      fileID
      _deleted
    }
  }
`;

const UPDATE_GRADE_PROJECTION = /* GraphQL */ `
  mutation UpdateGradeProjection($input: UpdateGradeInput!) {
    updateGrade(input: $input) {
      id
      _version
    }
  }
`;

interface GradeProjectionRecord {
  id: string;
  data: unknown;
  feedback: unknown;
  percentComplete: number | null;
  accuracy: number | null;
  complete: boolean | null;
  _version: number | null;
}

interface UnitProjectionRecord {
  id: string;
  identityId: string | null;
  contentVersion: number | null;
  draftContentHash: string | null;
  _version: number | null;
}

interface ParsedContentProjectionRecord {
  id: string;
  documentID: string;
  fileID: string | null;
  _deleted: boolean | null;
}

export interface CollabProjectionResponse<T> {
  data?: T;
  errors?: Array<{ message?: string }>;
}

export type CollabProjectionGraphql = (request: {
  query: string;
  variables?: Record<string, unknown>;
}) => Promise<CollabProjectionResponse<Record<string, unknown>>>;

export interface WorkbookProjection {
  data: Record<string, unknown>;
  feedback: Record<string, unknown>;
  percentComplete: number;
  accuracy: number;
  complete: boolean;
}

export interface UnitDraftWriter {
  putDraft(identityId: string, unitId: string, content: string): Promise<void>;
}

const PARSED_CONTENT_ENTRY_FIELDS = {
  vocabularyJSON: [
    "word",
    "definition",
    "context",
    "pages",
    "wordID",
    "occurrences",
    "edited",
  ],
  summariesJSON: ["title", "content", "pageRange"],
  conceptsJSON: ["concept", "description", "relatedVocabulary"],
  questionsJSON: [
    "prompt",
    "answer",
    "hint",
    "questionType",
    "difficulty",
    "pages",
    "questionID",
    "subject",
    "field",
    "sourceText",
    "accept",
  ],
} as const;

function mapToRecord(map: Y.Map<unknown>): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  map.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function pickParsedContentEntries(
  value: unknown,
  fields: readonly string[],
): Array<Record<string, unknown>> {
  return toEntryList(value)
    .filter((entry) => typeof entry === "object")
    .map((entry) =>
      Object.fromEntries(
        fields
          .map((field) => [field, (entry as Record<string, unknown>)[field]] as const)
          .filter(([, fieldValue]) => fieldValue !== null && fieldValue !== undefined),
      ),
    );
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalizeJson(entry)]),
  );
}

function normalizeJson(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    try {
      return JSON.stringify(canonicalizeJson(JSON.parse(value)));
    } catch {
      return value;
    }
  }
  return JSON.stringify(canonicalizeJson(value)) ?? null;
}

function buildWorkbookProjection(doc: Y.Doc): WorkbookProjection {
  const data = mapToRecord(doc.getMap("workbookData"));
  const feedback = mapToRecord(doc.getMap("feedback"));
  const blocks = Object.values(data);
  const completedBlocks = blocks.filter(
    (block) =>
      typeof block === "object" &&
      block !== null &&
      (block as Record<string, unknown>).complete === true,
  );
  const accuracies = blocks
    .map((block) =>
      typeof block === "object" && block !== null
        ? (block as Record<string, unknown>).accuracy
        : undefined,
    )
    .filter((accuracy): accuracy is number => typeof accuracy === "number");
  const percentComplete =
    blocks.length > 0
      ? Math.round((completedBlocks.length / blocks.length) * 100)
      : 0;
  const accuracy =
    accuracies.length > 0
      ? Math.round(
          accuracies.reduce((sum, value) => sum + value, 0) / accuracies.length,
        )
      : 0;

  return {
    data,
    feedback,
    percentComplete,
    accuracy,
    complete: percentComplete === 100,
  };
}

function assertNoGraphqlErrors<T>(
  response: CollabProjectionResponse<T>,
  operation: string,
): void {
  if (response.errors?.length) {
    throw new Error(
      `${operation}: ${response.errors
        .map((error) => error.message ?? "Unknown GraphQL error")
        .join("; ")}`,
    );
  }
}

async function projectUnit(
  graphql: CollabProjectionGraphql,
  writer: UnitDraftWriter,
  location: CollabDocLocation,
  doc: Y.Doc,
): Promise<void> {
  const response = await graphql({
    query: GET_UNIT_PROJECTION,
    variables: { id: location.docId },
  });
  assertNoGraphqlErrors(response, `Could not read Unit ${location.docId}`);
  const existing = response.data?.getUnit as UnitProjectionRecord | null;
  if (!existing) {
    // The unit was deleted (or reseeded away); its collaboration log has
    // nothing left to project into. Failing here would block the persisted
    // acknowledgement and retry forever.
    console.warn(`[collabProjection] Unit ${location.docId} no longer exists; skipping projection`);
    return;
  }
  if (!existing.identityId) {
    throw new Error(`Unit ${location.docId} has no identityId for projection`);
  }
  const contentVersion = existing.contentVersion ?? 0;
  if (!Number.isSafeInteger(contentVersion) || contentVersion < 0) {
    throw new Error(`Unit ${location.docId} has an invalid contentVersion`);
  }

  const content = JSON.stringify(
    projectLexicalYjsUpdate(Y.encodeStateAsUpdate(doc)),
  );
  const draftContentHash = createHash("sha256")
    .update(content)
    .digest("hex");
  if (existing.draftContentHash === draftContentHash) return;

  await writer.putDraft(existing.identityId, location.docId, content);

  const updateResponse = await graphql({
    query: UPDATE_UNIT_PROJECTION,
    variables: {
      // _version is a plain field here (no conflict resolution), and units
      // created by the app don't set it; pass it through only when present.
      input: {
        id: location.docId,
        ...(existing._version == null ? {} : { _version: existing._version }),
        contentVersion: contentVersion + 1,
        draftContentHash,
      },
    },
  });
  assertNoGraphqlErrors(
    updateResponse,
    `Could not project Unit ${location.docId}`,
  );
}

async function projectParsedContent(
  graphql: CollabProjectionGraphql,
  location: CollabDocLocation,
  doc: Y.Doc,
): Promise<void> {
  const response = await graphql({
    query: GET_PARSED_CONTENT_PROJECTION,
    variables: { id: location.docId },
  });
  assertNoGraphqlErrors(
    response,
    `Could not read ParsedContent ${location.docId}`,
  );
  const existing = response.data?.getParsedContent as ParsedContentProjectionRecord | null;
  if (!existing || existing._deleted) {
    throw new Error(
      `ParsedContent ${location.docId} was not found for projection`,
    );
  }
  if (!existing.documentID) {
    throw new Error(
      `ParsedContent ${location.docId} has no documentID for projection`,
    );
  }

  const sharedContent = doc.getMap("parsedContent");
  const changedFields = (
    Object.keys(PARSED_CONTENT_ENTRY_FIELDS) as Array<
      keyof typeof PARSED_CONTENT_ENTRY_FIELDS
    >
  ).filter((field) => sharedContent.has(field));
  if (changedFields.length === 0) return;

  const chunks = await listParsedContentChunksByRelation(
    graphql,
    { type: "Document", id: existing.documentID },
    PARSED_CONTENT_LISTS_SELECTION,
  );
  const merged = mergeParsedContentChunks(chunks);
  if (!merged) {
    throw new Error(
      `ParsedContent ${location.docId} has no live chunks for projection`,
    );
  }

  const content = {
    vocabularyJSON: merged.vocabularyJSON,
    summariesJSON: merged.summariesJSON,
    objectivesJSON: merged.objectivesJSON,
    conceptsJSON: merged.conceptsJSON,
    questionsJSON: merged.questionsJSON,
    pendingMediaJSON: merged.pendingMediaJSON,
  };
  for (const field of changedFields) {
    content[field] = pickParsedContentEntries(
      sharedContent.get(field),
      PARSED_CONTENT_ENTRY_FIELDS[field],
    );
  }

  await saveParsedContentChunks(
    createGraphqlParsedContentStore(
      graphql,
      existing.documentID,
      PARSED_CONTENT_LISTS_SELECTION,
    ),
    {
      documentID: existing.documentID,
      fileID: existing.fileID,
      content,
      skipUnchanged: true,
    },
  );
}

export function createCollabProjector(
  graphql: CollabProjectionGraphql,
  unitDraftWriter?: UnitDraftWriter,
): (location: CollabDocLocation, doc: Y.Doc) => Promise<void> {
  return async (location, doc) => {
    if (location.docType === "unit") {
      if (!unitDraftWriter) {
        throw new Error("Unit projection requires an S3 draft writer");
      }
      await projectUnit(graphql, unitDraftWriter, location, doc);
      return;
    }
    if (location.docType === "parsedContent") {
      await projectParsedContent(graphql, location, doc);
      return;
    }
    if (location.docType !== "workbook") return;

    const response = await graphql({
      query: GET_GRADE_PROJECTION,
      variables: { id: location.docId },
    });
    assertNoGraphqlErrors(response, `Could not read Grade ${location.docId}`);
    const existing = response.data?.getGrade as GradeProjectionRecord | null;
    if (!existing) {
      console.warn(`[collabProjection] Grade ${location.docId} no longer exists; skipping projection`);
      return;
    }

    // Only tutors' feedback is saved from the shared workbook. Block data,
    // scores and completion belong to the gradeAction backend, which decides
    // them from verified answers (section/gradeWrites.ts). Writing the
    // workbook's own copies here overwrote the decided grade: a workbook that
    // held only the blocks touched so far counted as 100% complete, which
    // finished grades early (a "Unit completed" screen after one exercise).
    const projection = buildWorkbookProjection(doc);
    if (normalizeJson(existing.feedback) === normalizeJson(projection.feedback)) {
      return;
    }

    const updateResponse = await graphql({
      query: UPDATE_GRADE_PROJECTION,
      variables: {
        input: {
          id: location.docId,
          ...(existing._version == null ? {} : { _version: existing._version }),
          feedback: JSON.stringify(projection.feedback),
        },
      },
    });
    assertNoGraphqlErrors(
      updateResponse,
      `Could not project workbook Grade ${location.docId}`,
    );
  };
}

export { buildWorkbookProjection };
export { createLexicalYjsSeedUpdate };
