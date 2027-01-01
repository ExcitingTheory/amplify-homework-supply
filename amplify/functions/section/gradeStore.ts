/**
 * GradeStore for gradeAction, over the Lambda's IAM GraphQL client.
 */

import {
  GradeConflictError,
  type AssignmentFacts,
  type GradeStore,
  type PracticeSessionFacts,
  type SectionFacts,
  type StoredGrade,
  type StoredResponse,
} from "./gradeWrites";
import { isConditionalCheckFailure } from "../shared/concurrency";

const GRADE_FIELDS = /* GraphQL */ `
  id
  owner
  _deleted
  unitID
  sectionID
  instructorGroup
  identityId
  verifiedStorageIdentity
  data
  feedback
  accuracy
  complete
  percentComplete
  outsideSectionDateRange
  gradedBlockCount
  latePolicy
  practiceSessionID
  attempt
  files
  timerStarted
  unitVersion
  reviewRoomId
  reviewerIds
  peerReviewGroup
  aiReviewSummary
  nailedItCount
  engagedTimeMs
  reviewedAt
  reviewedBy
  _version
  createdAt
  updatedAt
`;

const ATTEMPT_FIELDS = /* GraphQL */ `
  inputMethod
  text
  transcript
  audioPath
  imagePath
  strokeCount
  verdict
  correct
  score
  reason
  needsReview
  submittedAt
`;

const RESPONSE_SUMMARY_FIELDS = /* GraphQL */ `
  id
  gradeID
  owner
  blockKey
  questionKey
  blockRef
  parentBlockRef
  parentQuestionKey
  slideBlockCount
  blockType
  questionCount
  mode
  blockModes
  verdict
  correct
  score
  reason
  selected
  attempts
  text
  transcript
  audioPath
`;

export const RESPONSE_FIELDS = /* GraphQL */ `
  ${RESPONSE_SUMMARY_FIELDS}
  inputMethod
  prompt
  imagePath
  confidence
  needsReview
  verdictNonce
  submittedAt
  strokes {
    version
    startedAt
    tolerance
    truncated
    total
    strokes {
      order
      startMs
      durationMs
      points
      times
      restored
      erasedMs
      color
      width
      pointCount
    }
  }
  history {
    ${ATTEMPT_FIELDS}
  }
`;

const GET_GRADE = /* GraphQL */ `
  query GradeActionGetGrade($id: ID!) {
    getGrade(id: $id) { ${GRADE_FIELDS} }
  }
`;

const CREATE_GRADE = /* GraphQL */ `
  mutation GradeActionCreateGrade($input: CreateGradeInput!) {
    createGrade(input: $input) { ${GRADE_FIELDS} }
  }
`;

const UPDATE_GRADE = /* GraphQL */ `
  mutation GradeActionUpdateGrade(
    $input: UpdateGradeInput!
    $condition: ModelGradeConditionInput
  ) {
    updateGrade(input: $input, condition: $condition) { ${GRADE_FIELDS} }
  }
`;

const GET_RESPONSE = /* GraphQL */ `
  query GradeActionGetResponse($id: ID!) {
    getGradeResponse(id: $id) { ${RESPONSE_FIELDS} }
  }
`;

const CREATE_RESPONSE = /* GraphQL */ `
  mutation GradeActionCreateResponse($input: CreateGradeResponseInput!) {
    createGradeResponse(input: $input) { id }
  }
`;

const UPDATE_RESPONSE = /* GraphQL */ `
  mutation GradeActionUpdateResponse($input: UpdateGradeResponseInput!) {
    updateGradeResponse(input: $input) { id }
  }
`;

const LIST_RESPONSES = /* GraphQL */ `
  query GradeActionListResponses($gradeID: ID!, $nextToken: String) {
    listGradeResponseByGradeIDAndBlockKey(
      gradeID: $gradeID
      limit: 1000
      nextToken: $nextToken
    ) {
      items { ${RESPONSE_SUMMARY_FIELDS} }
      nextToken
    }
  }
`;

const GET_UNIT = /* GraphQL */ `
  query GradeActionGetUnit($id: ID!) {
    getUnit(id: $id) {
      id
      owner
      _version
      timeLimitSeconds
    }
  }
`;

const GET_SECTION = /* GraphQL */ `
  query GradeActionGetSection($id: ID!) {
    getSection(id: $id) {
      id
      acceptWorkOutsideSectionDates
      startDate
      endDate
      timezone
      lateWorkPolicy {
        acceptLateWork
        scorePenaltyPercent
        xpPenaltyPercent
      }
      latePolicyOverrides {
        unitID
        acceptLateWork
        scorePenaltyPercent
        xpPenaltyPercent
      }
    }
  }
`;

const LIST_ASSIGNMENTS = /* GraphQL */ `
  query GradeActionListAssignments(
    $filter: ModelAssignmentFilterInput
    $nextToken: String
  ) {
    listAssignments(filter: $filter, limit: 1000, nextToken: $nextToken) {
      items {
        id
        sectionID
        learner
        dueDate
        availableUntil
        allowLateCompletion
        lateStatus
        _version
      }
      nextToken
    }
  }
`;

const UPDATE_ASSIGNMENT = /* GraphQL */ `
  mutation GradeActionUpdateAssignment($input: UpdateAssignmentInput!) {
    updateAssignment(input: $input) { id }
  }
`;

const GET_PRACTICE_SESSION = /* GraphQL */ `
  query GradeActionGetPracticeSession($id: ID!) {
    getPracticeSession(id: $id) {
      id
      owner
      unitID
      sectionID
    }
  }
`;

const LIST_PRACTICE_GRADES = /* GraphQL */ `
  query GradeActionListPracticeGrades($practiceSessionID: ID!, $nextToken: String) {
    listGradeByPracticeSessionID(
      practiceSessionID: $practiceSessionID
      limit: 1000
      nextToken: $nextToken
    ) {
      items { ${GRADE_FIELDS} }
      nextToken
    }
  }
`;

const LIST_PLATFORM_SETTINGS = /* GraphQL */ `
  query GradeActionPlatformSettings {
    listPlatformSettings(limit: 1) {
      items { id defaultAcceptWorkOutsideSectionDates }
    }
  }
`;

type GraphqlRunner = (args: {
  query: string;
  variables?: Record<string, unknown>;
}) => Promise<{ data?: any; errors?: Array<{ message?: string; errorType?: string }> }>;

const MAX_PAGES = 20;

export function createGradeStore(graphql: GraphqlRunner): GradeStore {
  const run = async (query: string, variables: Record<string, unknown> = {}) => {
    let result;
    try {
      result = await graphql({ query, variables });
    } catch (error: any) {
      // The Amplify client throws GraphQL errors along with partial data.
      if (isConditionalCheckFailure(error)) throw new GradeConflictError();
      throw error;
    }
    if (result?.errors?.length) {
      if (isConditionalCheckFailure(result)) throw new GradeConflictError();
      throw new Error(result.errors[0]?.message || "GraphQL request failed");
    }
    return result?.data;
  };

  return {
    async getGrade(id) {
      const data = await run(GET_GRADE, { id });
      return (data?.getGrade as StoredGrade) ?? null;
    },
    async createGrade(input) {
      const data = await run(CREATE_GRADE, { input });
      if (!data?.createGrade?.id) throw new Error("Could not create the grade");
      return data.createGrade as StoredGrade;
    },
    async updateGrade(input, expectedVersion) {
      const nextVersion = expectedVersion == null ? 1 : expectedVersion + 1;
      const condition =
        expectedVersion == null
          ? { _version: { attributeExists: false } }
          : { _version: { eq: expectedVersion } };
      const data = await run(UPDATE_GRADE, {
        input: { ...input, _version: nextVersion },
        condition,
      });
      if (!data?.updateGrade?.id) throw new Error("Could not update the grade");
      return data.updateGrade as StoredGrade;
    },
    async getResponse(id) {
      const data = await run(GET_RESPONSE, { id });
      return (data?.getGradeResponse as StoredResponse) ?? null;
    },
    async putResponse(input, exists) {
      const data = await run(exists ? UPDATE_RESPONSE : CREATE_RESPONSE, { input });
      const written = exists ? data?.updateGradeResponse : data?.createGradeResponse;
      if (!written?.id) throw new Error("Could not save the student response");
    },
    async listResponses(gradeID) {
      const items: StoredResponse[] = [];
      let nextToken: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const data = await run(LIST_RESPONSES, { gradeID, nextToken });
        const result = data?.listGradeResponseByGradeIDAndBlockKey;
        items.push(...((result?.items ?? []).filter(Boolean) as StoredResponse[]));
        nextToken = result?.nextToken ?? null;
        if (!nextToken) break;
      }
      return items;
    },
    async getUnit(id) {
      const data = await run(GET_UNIT, { id });
      return data?.getUnit ?? null;
    },
    async getSection(id) {
      const data = await run(GET_SECTION, { id });
      return (data?.getSection as SectionFacts) ?? null;
    },
    async listAssignments(unitId, sectionId) {
      const items: AssignmentFacts[] = [];
      let nextToken: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const data = await run(LIST_ASSIGNMENTS, {
          filter: { unitID: { eq: unitId }, sectionID: { eq: sectionId } },
          nextToken,
        });
        const result = data?.listAssignments;
        items.push(...((result?.items ?? []).filter(Boolean) as AssignmentFacts[]));
        nextToken = result?.nextToken ?? null;
        if (!nextToken) break;
      }
      return items;
    },
    async updateAssignment({ id, lateStatus }) {
      await run(UPDATE_ASSIGNMENT, { input: { id, lateStatus } });
    },
    async getPracticeSession(id) {
      const data = await run(GET_PRACTICE_SESSION, { id });
      return (data?.getPracticeSession as PracticeSessionFacts) ?? null;
    },
    async listPracticeGrades(practiceSessionID) {
      const items: StoredGrade[] = [];
      let nextToken: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const data = await run(LIST_PRACTICE_GRADES, { practiceSessionID, nextToken });
        const result = data?.listGradeByPracticeSessionID;
        items.push(...((result?.items ?? []).filter(Boolean) as StoredGrade[]));
        nextToken = result?.nextToken ?? null;
        if (!nextToken) break;
      }
      return items;
    },
    async platformAcceptsOutsideDates() {
      try {
        const data = await run(LIST_PLATFORM_SETTINGS);
        const value = data?.listPlatformSettings?.items?.[0]?.defaultAcceptWorkOutsideSectionDates;
        return value ?? true;
      } catch {
        return true;
      }
    },
  };
}
