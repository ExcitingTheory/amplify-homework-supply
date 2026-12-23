/**
 * Section Management Handler for Gen 2
 *
 * Handles class section management:
 * - createSectionGroup: Creates section record + Cognito groups
 * - addSelfToSection: Adds user to section + creates assignments
 * - listSectionStudents: Lists users in section's learner group (section instructors and admins only)
 * - grantCollaboratorAccess / revokeCollaboratorAccess: the only way to write
 *   unit collaborator grants (see collaboratorGrants.ts)
 * - squadAction (start, join, leave, post, delete post, edit, disband,
 *   avatar sync, team XP) and listSectionSquads: the only way students change
 *   or browse squads (see squadMembership.ts)
 */

import type { Handler } from "aws-lambda";
import { type Schema } from "../../data/resource";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { GroupManager } from "./groupManager";
import {
  grantCollaboratorAccess,
  revokeCollaboratorAccess,
  type GrantRecord,
  type GrantStore,
} from "./collaboratorGrants";
import {
  listSectionSquads,
  removeFromSectionSquads,
  runSquadAction,
  SquadConflictError,
  type SquadRecord,
  type SquadStore,
} from "./squadMembership";
import { SQUAD_FIELDS } from "../shared/squadSelection";
import {
  getSharedUnit,
  listCommunityUnits,
  SHARED_UNIT_FIELDS,
  type SharedUnit,
  type UnitSharingStore,
} from "./unitSharing";
import { revokeCollabAccessForSubs } from "./collabRevoke";
import { gradeOwnerIdentifiers } from "./gradeResponseOwnership";
import { runGradeAction, type GradeCaller } from "./gradeWrites";
import { createGradeStore } from "./gradeStore";
import {
  createNotification,
  createNotificationsForRecipients,
} from "../shared/notificationUtils";
import {
  CloudFormationClient,
  DescribeStacksCommand,
} from "@aws-sdk/client-cloudformation";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import * as crypto from "crypto";
import {
  MAX_RETRY_ATTEMPTS,
  sleep,
  backoffMs,
  isConditionalCheckFailure,
  versionGuard,
} from "../shared/concurrency";
import { resolveGradeAggregationMethod } from "../shared/gradeAggregation";
import {
  buildGradeSummary,
  computeClassStats,
  gradeRecordsFromRows,
  groupByStudent,
  mergeActivityFeed,
  mergeStudentBests,
  mergeStudentProgress,
  pickRollupAssignment,
  type GradeRecord,
} from "../shared/gradeRollup";
import { isAllowedSubmissionKey } from "./submissionKeys";

// Cache for User Pool ID discovery
let cachedUserPoolId: string | null = null;

// Cold-start cache for CloudFront signing credentials
let cfPrivateKey: string | null = null;
let cfKeyPairId: string | null = null;

// Falls back to the legacy shared path only if backend.ts hasn't set the env var
// (e.g. local unit tests invoking the handler directly).
const CF_SSM_PREFIX =
  process.env.CF_SSM_PREFIX ?? "/homework-supply/cloudfront";

/**
 * Generate a CloudFront canned-policy signed URL using Node.js built-in crypto.
 * Avoids any external signing library dependency.
 */
function signCFUrl(
  url: string,
  privateKey: string,
  keyPairId: string,
  expiresAt: number, // Unix epoch seconds
): string {
  const policy = JSON.stringify({
    Statement: [
      {
        Resource: url,
        Condition: {
          DateLessThan: { "AWS:EpochTime": expiresAt },
        },
      },
    ],
  });

  const sign = crypto.createSign("RSA-SHA1");
  sign.update(Buffer.from(policy));
  const rawSig = sign.sign(privateKey, "base64");

  // CloudFront base64 uses - _ ~ instead of + = /
  const signature = rawSig
    .replace(/\+/g, "-")
    .replace(/=/g, "_")
    .replace(/\//g, "~");

  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}Expires=${expiresAt}&Signature=${signature}&Key-Pair-Id=${keyPairId}`;
}

/**
 * Generate CloudFront custom-policy signed cookie values for a resource pattern.
 * Used by getUnitsCdnCookie to issue a 4-hour cookie covering protected/units/*.
 *
 * Returns the three cookie component values (not Set-Cookie headers).
 * The browser client sets them via document.cookie in app/providers.tsx.
 */
function signCFCookies(
  resourcePattern: string,
  privateKey: string,
  keyPairId: string,
  expiresAt: number, // Unix epoch seconds
): { policy: string; signature: string; keyPairId: string } {
  const policyObj = JSON.stringify({
    Statement: [
      {
        Resource: resourcePattern,
        Condition: {
          DateLessThan: { "AWS:EpochTime": expiresAt },
        },
      },
    ],
  });

  // Base64-encode the policy using CloudFront-safe alphabet
  const policyB64 = Buffer.from(policyObj)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/=/g, "_")
    .replace(/\//g, "~");

  const sign = crypto.createSign("RSA-SHA1");
  sign.update(Buffer.from(policyObj));
  const rawSig = sign.sign(privateKey, "base64");
  const signature = rawSig
    .replace(/\+/g, "-")
    .replace(/=/g, "_")
    .replace(/\//g, "~");

  return { policy: policyB64, signature, keyPairId };
}

/**
 * Handler for the getUnitsCdnCookie AppSync query.
 * Loads CF signing credentials from SSM (cold-start cached), then issues a
 * 4-hour signed cookie set for protected/units/* on the CDN domain.
 */
async function handleGetUnitsCdnCookie(): Promise<{
  policy: string;
  signature: string;
  keyPairId: string;
}> {
  // Load CF credentials from SSM if not already cached
  if (!cfPrivateKey || !cfKeyPairId) {
    const ssm = new SSMClient({ region: process.env.AWS_REGION });
    const [keyResult, idResult] = await Promise.all([
      ssm.send(
        new GetParameterCommand({
          Name: `${CF_SSM_PREFIX}/private-key`,
          WithDecryption: true,
        }),
      ),
      ssm.send(
        new GetParameterCommand({
          Name: `${CF_SSM_PREFIX}/key-pair-id`,
          WithDecryption: false,
        }),
      ),
    ]);
    cfPrivateKey = keyResult.Parameter?.Value ?? null;
    cfKeyPairId = idResult.Parameter?.Value ?? null;
  }

  if (!cfPrivateKey || !cfKeyPairId) {
    throw new Error("CloudFront signing credentials not found in SSM");
  }

  const cdnDomain = process.env.CDN_DOMAIN;
  if (!cdnDomain) throw new Error("CDN_DOMAIN environment variable not set");

  const resourcePattern = `https://${cdnDomain}/protected/units/*`;
  const expiresAt = Math.floor(Date.now() / 1000) + 4 * 60 * 60; // 4 hours

  return signCFCookies(resourcePattern, cfPrivateKey, cfKeyPairId, expiresAt);
}

/**
 * Discover User Pool ID from CloudFormation stack exports
 * Amplify Gen 2 exports the user pool ID in stack outputs
 */
async function getUserPoolId(): Promise<string> {
  if (cachedUserPoolId) return cachedUserPoolId;

  // Try environment variable first (if set by other means)
  if (process.env.USER_POOL_ID) {
    cachedUserPoolId = process.env.USER_POOL_ID;
    return cachedUserPoolId;
  }

  // Discover from CloudFormation - Amplify exports as amplify-{appName}-{branch}-{hash}-auth-userpool
  const cfnClient = new CloudFormationClient({
    region: process.env.AWS_REGION,
  });

  try {
    // Get stack name from Lambda function ARN or environment
    const stackName = process.env.AWS_LAMBDA_FUNCTION_NAME?.split("-")
      .slice(0, -2)
      .join("-");

    if (stackName) {
      const response = await cfnClient.send(
        new DescribeStacksCommand({ StackName: stackName }),
      );
      const stack = response.Stacks?.[0];
      const userPoolOutput = stack?.Outputs?.find(
        (o) =>
          o.OutputKey?.includes("UserPool") ||
          o.OutputKey?.includes("userPool"),
      );

      if (userPoolOutput?.OutputValue) {
        cachedUserPoolId = userPoolOutput.OutputValue;
        return cachedUserPoolId;
      }
    }
  } catch (error) {
    console.warn(
      "[getUserPoolId] Failed to discover from CloudFormation:",
      error,
    );
  }

  throw new Error(
    "USER_POOL_ID not found. Set as environment variable or ensure CloudFormation exports are available.",
  );
}

// In Gen 2, Lambda resolvers automatically get AppSync endpoint via env vars
// Configure Amplify with the endpoint for data client operations
Amplify.configure(
  {
    API: {
      GraphQL: {
        endpoint: process.env.API_ENDPOINT || "",
        region: process.env.AWS_REGION || "us-east-1",
        defaultAuthMode: "iam", // Lambda uses IAM auth to call AppSync
      },
    },
  },
  {
    Auth: {
      credentialsProvider: {
        getCredentialsAndIdentityId: async () => ({
          credentials: await fromNodeProviderChain()(),
        }),
        clearCredentialsAndIdentityId: () => {},
      },
    },
  },
);

// Raw GraphQL operations - .models API doesn't work in Lambda resolvers
const CREATE_SECTION = /* GraphQL */ `
  mutation CreateSection($input: CreateSectionInput!) {
    createSection(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      name
      code
      createdAt
    }
  }
`;

const GET_DEFAULT_SECTION_LOCATION = /* GraphQL */ `
  query GetDefaultSectionLocation {
    listPlatformSettings(limit: 1) {
      items {
        defaultSectionLocation {
          school {
            name
            address
          }
          campus
          buildingName
          roomNumber
        }
      }
    }
  }
`;

const GET_SECTION = /* GraphQL */ `
  query GetSection($id: ID!) {
    getSection(id: $id) {
      id
      _version
      _lastChangedAt
      _deleted
      name
      code
      instructor
      learner
      readableGroups
      writableGroups
    }
  }
`;

const UPDATE_SECTION = /* GraphQL */ `
  mutation UpdateSection($input: UpdateSectionInput!) {
    updateSection(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      readableGroups
      writableGroups
    }
  }
`;

const LIST_SECTIONS_BY_CODE = /* GraphQL */ `
  query ListSections($filter: ModelSectionFilterInput, $nextToken: String) {
    listSections(filter: $filter, nextToken: $nextToken) {
      items {
        id
        _version
        _lastChangedAt
        _deleted
        name
        code
        deletedAt
      }
      nextToken
    }
  }
`;

const LIST_ASSIGNMENTS = /* GraphQL */ `
  query ListAssignments(
    $filter: ModelAssignmentFilterInput
    $limit: Int
    $nextToken: String
  ) {
    listAssignments(filter: $filter, limit: $limit, nextToken: $nextToken) {
      items {
        id
        _version
        _lastChangedAt
        _deleted
        unitID
        sectionID
        learner
      }
      nextToken
    }
  }
`;

const CREATE_ASSIGNMENT = /* GraphQL */ `
  mutation CreateAssignment($input: CreateAssignmentInput!) {
    createAssignment(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
    }
  }
`;

// recomputeGradeAggregation GraphQL operations
const GET_SECTION_FOR_GRADE_RECOMPUTE = /* GraphQL */ `
  query GetSectionForGradeRecompute($id: ID!) {
    getSection(id: $id) {
      id
      _version
      gradeAggregationMethod
      gradeAggregationOverrides {
        unitID
        method
      }
    }
  }
`;

// bySectionID index — every attempt in the section, a page at a time.
const LIST_GRADES_FOR_RECOMPUTE = /* GraphQL */ `
  query ListGradesForRecompute($sectionID: ID!, $nextToken: String) {
    listGradeBySectionID(
      sectionID: $sectionID
      limit: 1000
      nextToken: $nextToken
    ) {
      items {
        id
        owner
        unitID
        complete
        accuracy
        engagedTimeMs
        createdAt
        updatedAt
        _deleted
      }
      nextToken
    }
  }
`;

const UPDATE_SECTION_STUDENT_PROGRESS = /* GraphQL */ `
  mutation UpdateSectionStudentProgress(
    $input: UpdateSectionInput!
    $condition: ModelSectionConditionInput
  ) {
    updateSection(input: $input, condition: $condition) {
      id
      _version
    }
  }
`;

const LIST_ASSIGNMENTS_FOR_GRADE_RECOMPUTE = /* GraphQL */ `
  query ListAssignmentsForGradeRecompute(
    $filter: ModelAssignmentFilterInput
    $nextToken: String
  ) {
    listAssignments(filter: $filter, limit: 1000, nextToken: $nextToken) {
      items {
        id
        unitID
        gradeSummary
        lateStatus
        _version
      }
      nextToken
    }
  }
`;

const GET_ASSIGNMENT_FOR_GRADE_RECOMPUTE = /* GraphQL */ `
  query GetAssignmentForGradeRecompute($id: ID!) {
    getAssignment(id: $id) {
      id
      gradeSummary
      _version
    }
  }
`;

const UPDATE_ASSIGNMENT_GRADE_SUMMARY = /* GraphQL */ `
  mutation UpdateAssignmentGradeSummary(
    $input: UpdateAssignmentInput!
    $condition: ModelAssignmentConditionInput
  ) {
    updateAssignment(input: $input, condition: $condition) {
      id
      _version
    }
  }
`;

// Peer Review GraphQL operations
const GET_GRADE = /* GraphQL */ `
  query GetGrade($id: ID!) {
    getGrade(id: $id) {
      id
      _version
      _lastChangedAt
      _deleted
      sectionID
      owner
    }
  }
`;

const UPDATE_GRADE = /* GraphQL */ `
  mutation UpdateGrade($input: UpdateGradeInput!) {
    updateGrade(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      reviewRoomId
      peerReviewGroup
    }
  }
`;

const CREATE_HOMEWORK_ROOM = /* GraphQL */ `
  mutation CreateHomeworkRoom($input: CreateHomeworkRoomInput!) {
    createHomeworkRoom(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      code
      gradeId
      ownerId
      sectionID
      status
      peerGroup
      invitedUserIds
    }
  }
`;

const LIST_HOMEWORK_ROOMS_BY_CODE = /* GraphQL */ `
  query ListHomeworkRoomsByCode($code: String!) {
    listHomeworkRooms(filter: { code: { eq: $code } }) {
      items {
        id
        _version
        _lastChangedAt
        _deleted
        code
        gradeId
        ownerId
        sectionID
        status
        peerGroup
        invitedUserIds
      }
    }
  }
`;

const UPDATE_HOMEWORK_ROOM = /* GraphQL */ `
  mutation UpdateHomeworkRoom($input: UpdateHomeworkRoomInput!) {
    updateHomeworkRoom(input: $input) {
      id
      _version
      _lastChangedAt
      _deleted
      invitedUserIds
    }
  }
`;

const LIST_GRADES_BY_SECTION = /* GraphQL */ `
  query ListGradesBySection($filter: ModelGradeFilterInput) {
    listGrades(filter: $filter) {
      items {
        id
        _version
        _lastChangedAt
        _deleted
        sectionID
        owner
      }
    }
  }
`;

// Query used by getStudentSubmissionUrl — includes identityId for path validation
const GET_GRADE_WITH_IDENTITY = /* GraphQL */ `
  query GetGradeWithIdentity($id: ID!) {
    getGrade(id: $id) {
      id
      unitID
      sectionID
      owner
      identityId
      instructorGroup
    }
  }
`;

// Query used by getStudentSubmissionUrl — includes instructor for section ownership check
const GET_SECTION_INSTRUCTOR = /* GraphQL */ `
  query GetSectionInstructor($id: ID!) {
    getSection(id: $id) {
      id
      instructor
    }
  }
`;

// Initialize client lazily to ensure environment variables are set
let client: any = null;

function getClient() {
  if (!client) {
    if (!process.env.API_ENDPOINT) {
      throw new Error(
        "API_ENDPOINT environment variable not set. Lambda must be configured as AppSync resolver.",
      );
    }
    // Create client - authMode is already set in Amplify.configure()
    // Use untyped client to avoid auto-generation of versioning fields
    console.log("[Section] Initializing untyped GraphQL client");
    client = generateClient();
  }
  return client;
}

// ============================================================================
// Collaborator grants (see collaboratorGrants.ts)
// ============================================================================

const GRANT_FIELDS = "id unitID collaboratorId permission owner grantedBy grantedAt";

const GET_UNIT_OWNER = /* GraphQL */ `
  query GetUnitOwner($id: ID!) {
    getUnit(id: $id) { id owner }
  }
`;
const LIST_GRANTS_BY_UNIT = /* GraphQL */ `
  query ListGrantsByUnit($unitID: ID!, $nextToken: String) {
    listCollaboratorAccessByUnitID(unitID: $unitID, nextToken: $nextToken) {
      items { ${GRANT_FIELDS} }
      nextToken
    }
  }
`;
const GET_GRANT = /* GraphQL */ `
  query GetGrant($id: ID!) {
    getCollaboratorAccess(id: $id) { ${GRANT_FIELDS} }
  }
`;
const CREATE_GRANT = /* GraphQL */ `
  mutation CreateGrant($input: CreateCollaboratorAccessInput!) {
    createCollaboratorAccess(input: $input) { ${GRANT_FIELDS} }
  }
`;
const UPDATE_GRANT = /* GraphQL */ `
  mutation UpdateGrant($input: UpdateCollaboratorAccessInput!) {
    updateCollaboratorAccess(input: $input) { ${GRANT_FIELDS} }
  }
`;
const DELETE_GRANT = /* GraphQL */ `
  mutation DeleteGrant($input: DeleteCollaboratorAccessInput!) {
    deleteCollaboratorAccess(input: $input) { id }
  }
`;

const LIST_PUBLISHED_UNITS = /* GraphQL */ `
  query ListPublishedUnits($nextToken: String) {
    listUnits(filter: { status: { eq: PUBLISHED } }, limit: 200, nextToken: $nextToken) {
      items { ${SHARED_UNIT_FIELDS} }
      nextToken
    }
  }
`;
const GET_SHARED_UNIT = /* GraphQL */ `
  query GetSharedUnit($id: ID!) {
    getUnit(id: $id) { ${SHARED_UNIT_FIELDS} }
  }
`;

function createUnitSharingStore(groupManager: GroupManager): UnitSharingStore {
  const grants = createGrantStore(groupManager);
  return {
    async listPublishedUnits() {
      const units: SharedUnit[] = [];
      let nextToken: string | null | undefined;
      do {
        const data = await grantQuery(LIST_PUBLISHED_UNITS, { nextToken });
        units.push(...(data?.listUnits?.items || []).filter(Boolean));
        nextToken = data?.listUnits?.nextToken;
      } while (nextToken);
      return units;
    },
    async getUnit(id) {
      const data = await grantQuery(GET_SHARED_UNIT, { id });
      return data?.getUnit ?? null;
    },
    listGrantsForUnit: (unitId) => grants.listGrantsForUnit(unitId),
  };
}

async function grantQuery(query: string, variables: Record<string, unknown>) {
  const { data, errors }: any = await getClient().graphql({ query, variables });
  if (errors?.length) {
    throw new Error(errors[0]?.message || "Collaborator access request failed");
  }
  return data;
}

function createGrantStore(groupManager: GroupManager): GrantStore {
  return {
    async getUnitOwner(unitId) {
      const data = await grantQuery(GET_UNIT_OWNER, { id: unitId });
      return data?.getUnit?.owner ?? null;
    },
    async listGrantsForUnit(unitId) {
      const grants: GrantRecord[] = [];
      let nextToken: string | null | undefined;
      do {
        const data = await grantQuery(LIST_GRANTS_BY_UNIT, { unitID: unitId, nextToken });
        const page = data?.listCollaboratorAccessByUnitID;
        grants.push(...(page?.items || []).filter(Boolean));
        nextToken = page?.nextToken;
      } while (nextToken);
      return grants;
    },
    async getGrant(id) {
      const data = await grantQuery(GET_GRANT, { id });
      return data?.getCollaboratorAccess ?? null;
    },
    async createGrant(input) {
      const data = await grantQuery(CREATE_GRANT, { input });
      return data.createCollaboratorAccess;
    },
    async updateGrant(input) {
      const data = await grantQuery(UPDATE_GRANT, { input });
      return data.updateCollaboratorAccess;
    },
    async deleteGrant(id) {
      await grantQuery(DELETE_GRANT, { input: { id } });
    },
    getUserGroups: (username) => groupManager.listGroupsForUser(username),
  };
}

function grantCaller(
  userId: string,
  username: string | undefined,
  claims: Record<string, any>,
) {
  const rawGroups = claims["cognito:groups"];
  const groups: string[] = Array.isArray(rawGroups)
    ? rawGroups
    : typeof rawGroups === "string"
      ? rawGroups.split(/[,\s]+/).filter(Boolean)
      : [];
  return { sub: userId, username, groups };
}

// ============================================================================
// Squads (see squadMembership.ts)
// ============================================================================

const GET_SQUAD = /* GraphQL */ `
  query GetSquad($id: ID!) {
    getSquad(id: $id) { ${SQUAD_FIELDS} }
  }
`;
const LIST_SQUADS_BY_SECTION = /* GraphQL */ `
  query ListSquadsBySection($sectionID: String!, $nextToken: String) {
    listSquadBySectionID(sectionID: $sectionID, nextToken: $nextToken) {
      items { ${SQUAD_FIELDS} }
      nextToken
    }
  }
`;
const CREATE_SQUAD = /* GraphQL */ `
  mutation CreateSquad($input: CreateSquadInput!) {
    createSquad(input: $input) { ${SQUAD_FIELDS} }
  }
`;
const UPDATE_SQUAD = /* GraphQL */ `
  mutation UpdateSquad($input: UpdateSquadInput!, $condition: ModelSquadConditionInput) {
    updateSquad(input: $input, condition: $condition) { ${SQUAD_FIELDS} }
  }
`;
const DELETE_SQUAD = /* GraphQL */ `
  mutation DeleteSquad($input: DeleteSquadInput!, $condition: ModelSquadConditionInput) {
    deleteSquad(input: $input, condition: $condition) { ${SQUAD_FIELDS} }
  }
`;

async function squadQuery(query: string, variables: Record<string, unknown>) {
  let result: any;
  try {
    result = await getClient().graphql({ query, variables });
  } catch (err) {
    if (isConditionalCheckFailure(err)) throw new SquadConflictError();
    throw err;
  }
  if (result?.errors?.length) {
    if (isConditionalCheckFailure(result)) throw new SquadConflictError();
    throw new Error(result.errors[0]?.message || "Squad request failed");
  }
  return result?.data;
}

function createSquadStore(): SquadStore {
  return {
    async getSquad(id) {
      const data = await squadQuery(GET_SQUAD, { id });
      return (data?.getSquad as SquadRecord) ?? null;
    },
    async listSquadsBySection(sectionId) {
      const squads: SquadRecord[] = [];
      let nextToken: string | null | undefined;
      do {
        const data = await squadQuery(LIST_SQUADS_BY_SECTION, { sectionID: sectionId, nextToken });
        const page = data?.listSquadBySectionID;
        squads.push(...(page?.items || []).filter(Boolean));
        nextToken = page?.nextToken;
      } while (nextToken);
      return squads;
    },
    async createSquad(input) {
      const data = await squadQuery(CREATE_SQUAD, { input });
      return data.createSquad;
    },
    async updateSquad(id, expectedVersion, patch) {
      const guard = versionGuard(expectedVersion);
      const data = await squadQuery(UPDATE_SQUAD, {
        input: { ...patch, id, _version: guard.nextVersion },
        condition: guard.condition,
      });
      return data.updateSquad;
    },
    async deleteSquad(id, expectedVersion) {
      await squadQuery(DELETE_SQUAD, {
        input: { id },
        condition: versionGuard(expectedVersion).condition,
      });
    },
    now: () => new Date().toISOString(),
  };
}

export const handler: Handler = async (event: any, context: any) => {
  // Extract operation name from AppSync event
  const operationName = event.info?.fieldName || event.fieldName;
  const args = event.arguments || {};

  if (!operationName) {
    console.error(
      "[Section Handler] No operation name found in event:",
      JSON.stringify(event, null, 2),
    );
    throw new Error("Unable to determine operation name from event");
  }

  // Extract userId from AppSync identity (Gen 2 pattern)
  const userId = event.identity?.sub;
  const username = event.identity?.username;
  const claims = event.identity?.claims || {};

  if (!userId) {
    console.error(
      "[Section Handler] No user identity found in event:",
      JSON.stringify(event, null, 2),
    );
    throw new Error("Unauthorized: User ID not found in event context");
  }
  if (
    operationName === "createSectionGroup" &&
    !grantCaller(userId, username, claims).groups.some(
      (group) => group === "Instructors" || group === "Admins",
    )
  ) {
    throw new Error("Unauthorized: only instructors may create sections");
  }

  // gradeAction carries student answers; log only which action ran.
  const loggedArgs =
    operationName === "gradeAction" ? { action: args.action } : args;
  console.log(`[Section Handler] ${operationName}`, {
    userId,
    username,
    args: loggedArgs,
  });

  try {
    const userPoolId = await getUserPoolId();
    const groupManager = new GroupManager(
      userPoolId,
      process.env.AWS_REGION || "us-east-1",
      process.env.COLLAB_GROUP_MEMBERSHIP_TABLE_NAME || "",
      revokeCollabAccessForSubs,
    );

    const squadCaller = {
      ...grantCaller(userId, username, claims),
      username: username || userId,
    };

    switch (operationName) {
      case "createSectionGroup":
        return await handleCreateSectionGroup(
          args,
          userId,
          username || userId,
          groupManager,
        );
      case "addSelfToSection":
        return await handleAddSelfToSection(
          args,
          userId,
          username || userId,
          groupManager,
        );
      case "addStudentsToSection":
        return await handleAddStudentsToSection(
          args,
          userId,
          claims,
          groupManager,
        );
      case "removeStudentFromSection":
        return await handleRemoveStudentFromSection(
          args,
          userId,
          claims,
          groupManager,
        );
      case "recomputeGradeAggregation":
        return await handleRecomputeGradeAggregation(args, userId, claims);
      case "listSectionStudents":
        return await handleListSectionStudents(
          args,
          userId,
          claims,
          groupManager,
        );
      case "createPeerReviewRoom":
        return await handleCreatePeerReviewRoom(
          args,
          userId,
          username || userId,
          groupManager,
        );
      case "joinPeerReview":
        return await handleJoinPeerReview(
          args,
          userId,
          username || userId,
          groupManager,
        );
      case "getStudentSubmissionUrl":
        return await handleGetStudentSubmissionUrl(args, userId, claims);
      case "getStudentSubmissionUrls":
        return await handleGetStudentSubmissionUrls(args, userId, claims);
      case "gradeAction":
        return await runGradeAction(
          createGradeStore((request) => getClient().graphql(request)),
          gradeActionCaller(userId, username, claims),
          { action: args.action, args: args.args },
        );
      case "getUnitsCdnCookie":
        return await handleGetUnitsCdnCookie();
      case "grantCollaboratorAccess":
        return await grantCollaboratorAccess(
          createGrantStore(groupManager),
          grantCaller(userId, username, claims),
          args,
        );
      case "revokeCollaboratorAccess":
        return await revokeCollaboratorAccess(
          createGrantStore(groupManager),
          grantCaller(userId, username, claims),
          args,
        );
      case "squadAction":
        return await runSquadAction(createSquadStore(), squadCaller, args);
      case "listSectionSquads":
        return await listSectionSquads(createSquadStore(), squadCaller, args);
      case "listCommunityUnits": {
        const units = await listCommunityUnits(
          createUnitSharingStore(groupManager),
          { ...grantCaller(userId, username, claims), userId, username: username || userId },
        );
        // Show who made each unit by name rather than by owner id.
        const names = new Map<string, string | null>();
        for (const unit of units) {
          const ownerUsername = String(unit.owner || "").split("::").pop() || "";
          if (ownerUsername && !names.has(ownerUsername)) {
            names.set(ownerUsername, await groupManager.getDisplayName(ownerUsername));
          }
          unit.ownerName = names.get(ownerUsername) ?? null;
        }
        return units;
      }
      case "getSharedUnit": {
        const unit = await getSharedUnit(
          createUnitSharingStore(groupManager),
          { ...grantCaller(userId, username, claims), userId, username: username || userId },
          args,
        );
        const ownerUsername = String(unit.owner || "").split("::").pop() || "";
        unit.ownerName = ownerUsername ? await groupManager.getDisplayName(ownerUsername) : null;
        return unit;
      }
      default:
        throw new Error(`Unknown operation: ${operationName}`);
    }
  } catch (error) {
    console.error(`[Section Handler Error] ${operationName}:`, error);
    // Ensure we throw a proper Error instance, not an object
    if (error instanceof Error) {
      throw error;
    }
    // Convert non-Error objects to Error instances
    const errorMessage =
      typeof error === "object" && error !== null
        ? JSON.stringify(error, null, 2)
        : String(error);
    throw new Error(`Section handler error: ${errorMessage}`);
  }
};

/**
 * Creates a new section with Cognito groups
 */
async function handleCreateSectionGroup(
  args: any,
  userId: string,
  username: string,
  groupManager: GroupManager,
): Promise<string> {
  const { name, description } = args;

  try {
    // Generate unique 6-character code
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    const client = getClient();

    // Pre-generate section ID for group names (we'll let DynamoDB auto-generate if needed)
    // Actually, we need to use a UUID since we need to know the ID before creation for groups
    const sectionId = crypto.randomUUID();
    let location = args.location || null;
    if (!location) {
      const { data: settingsData, errors: settingsErrors } =
        await client.graphql({ query: GET_DEFAULT_SECTION_LOCATION });
      if (settingsErrors?.length) {
        throw new Error(
          `Failed to load default section location: ${JSON.stringify(settingsErrors)}`,
        );
      }
      location =
        settingsData?.listPlatformSettings?.items?.[0]?.defaultSectionLocation ||
        null;
    }

    // Pre-calculate group names to include in CREATE (avoids need for UPDATE with _version)
    const readableGroups = [
      `section-${sectionId}-instructors`,
      `section-${sectionId}-learners`,
    ];
    const writableGroups = [`section-${sectionId}-instructors`];

    // Create section using GraphQL mutation with groups included
    // This avoids needing a separate UPDATE which would require _version
    const { data, errors } = await client.graphql({
      query: CREATE_SECTION,
      variables: {
        input: {
          id: sectionId, // Specify ID so it matches pre-calculated group names
          name,
          description: description || "",
          code,
          instructor: userId,
          // Same owner format AppSync writes for an instructor's own creates,
          // so the creator can move the section to the recycle bin.
          owner: `${userId}::${username}`,
          status: "PUBLISHED",
          location,
          readableGroups,
          writableGroups,
        },
      },
    });

    if (errors || !data?.createSection) {
      console.error("[Create Section Error]:", { data, errors });
      throw new Error(`Failed to create section: ${JSON.stringify(errors)}`);
    }

    const section = data.createSection;

    // Create Cognito groups for this section
    console.log(`[Section] Creating Cognito groups for section ${sectionId}`);
    try {
      await groupManager.createInstructorGroup(sectionId, name);
      await groupManager.createLearnerGroup(sectionId, name);

      // Add the creator as an instructor
      await groupManager.addInstructor(username, sectionId);
      console.log(
        `[Section] Groups created successfully, ${username} added as instructor`,
      );
    } catch (groupError) {
      console.error(
        `[Section] Warning: Failed to create/manage groups:`,
        groupError,
      );
      // Log full error details
      if (groupError instanceof Error) {
        console.error(`[Section] Error message: ${groupError.message}`);
        console.error(`[Section] Error stack: ${groupError.stack}`);
      } else {
        console.error(
          `[Section] Error object:`,
          JSON.stringify(groupError, null, 2),
        );
      }
      // Don't fail section creation if groups fail - groups are for authorization only
    }

    return JSON.stringify({
      sectionId,
      name,
      code,
      createdAt: section.createdAt,
      message: `Section "${name}" created with code ${code}. Instructor added to section.`,
    });
  } catch (error) {
    console.error("[Create Section Error]:", error);
    // Log detailed error information
    if (error instanceof Error) {
      console.error("[Create Section Error Details]:", {
        message: error.message,
        stack: error.stack,
        name: error.name,
      });
    } else {
      console.error(
        "[Create Section Error Object]:",
        JSON.stringify(error, null, 2),
      );
    }
    throw error;
  }
}

/**
 * Adds user to section and creates assignments for all units
 */
/**
 * Finds the section with a join code. listSections applies the filter to one
 * page of the table at a time, so the match can be on any page: keep reading
 * until it turns up or the pages run out.
 */
async function findSectionByCode(code: string): Promise<any | null> {
  const client = getClient();
  let nextToken: string | null | undefined;
  do {
    const { data, errors }: any = await client.graphql({
      query: LIST_SECTIONS_BY_CODE,
      variables: { filter: { code: { eq: code } }, nextToken },
    });
    if (errors?.length) {
      console.error("[Section] Section lookup by code failed:", errors);
      throw new Error("Section lookup failed");
    }
    // A section in the Recycle Bin can't be joined until it is restored
    const match = data?.listSections?.items?.find((s: any) => s && !s.deletedAt);
    if (match) return match;
    nextToken = data?.listSections?.nextToken;
  } while (nextToken);
  return null;
}

/** Every Assignment in a section: its own (no learner) and each learner's copies. */
async function listSectionAssignments(sectionId: string): Promise<any[]> {
  const client = getClient();
  const items: any[] = [];
  let nextToken: string | null | undefined;
  do {
    const { data }: any = await client.graphql({
      query: LIST_ASSIGNMENTS,
      variables: { filter: { sectionID: { eq: sectionId } }, limit: 1000, nextToken },
    });
    items.push(
      ...(data?.listAssignments?.items || []).filter(
        (a: any) => a != null && a.id != null && !a._deleted,
      ),
    );
    nextToken = data?.listAssignments?.nextToken;
  } while (nextToken);
  return items;
}

/**
 * Units a learner still needs a copy of. The section's own assignments have
 * no learner; copying every Assignment in the section gave a new learner a
 * copy of each other learner's copies, and joining again doubled their own.
 */
function unitsToAssign(assignments: any[], learner: string): string[] {
  const assigned = new Set(
    assignments.filter((a) => a.learner === learner).map((a) => a.unitID),
  );
  return [
    ...new Set(
      assignments
        .filter((a) => !a.learner && a.unitID && !assigned.has(a.unitID))
        .map((a) => a.unitID as string),
    ),
  ];
}

async function handleAddSelfToSection(
  args: any,
  userId: string,
  username: string,
  groupManager: GroupManager,
): Promise<string> {
  const { code } = args;

  try {
    const section = await findSectionByCode(code);
    if (!section) {
      console.error("[Section] Section not found with code:", code);
      throw new Error(`No section found with code ${code}`);
    }

    const sectionId = section.id;
    const client = getClient();

    // Add user to section learner group
    await groupManager.addLearner(username, sectionId);
    console.log(
      `[Section] Added ${username} to learner group for section ${sectionId}`,
    );

    // Give this student a copy of each of the section's assignments they
    // do not have yet
    const unitIds = unitsToAssign(
      await listSectionAssignments(sectionId),
      userId,
    );

    // Must match GroupManager's naming pattern: section-{id}-{role}
    const readableGroups = [`section-${sectionId}-learners`];
    const writableGroups = [`section-${sectionId}-learners`];

    for (const unitID of unitIds) {
      await client.graphql({
        query: CREATE_ASSIGNMENT,
        variables: {
          input: {
            sectionID: sectionId,
            unitID,
            learner: userId,
            readableGroups,
            writableGroups,
            status: "PUBLISHED",
          },
        },
      });
    }

    return JSON.stringify({
      success: true,
      sectionId,
      sectionName: section.name,
      assignmentsCreated: unitIds.length,
      message: `Successfully joined section "${section.name}"`,
    });
  } catch (error) {
    console.error("[Add Self to Section Error]:", error);
    throw error;
  }
}

/**
 * Verifies the caller may manage a section's roster.
 * Returns the section record if authorized, throws otherwise.
 */
async function authorizeSectionInstructor(
  sectionId: string,
  userId: string,
  claims: Record<string, any>,
): Promise<any> {
  const client = getClient();
  const { data, errors } = await client.graphql({
    query: GET_SECTION,
    variables: { id: sectionId },
  });

  const section = data?.getSection;
  if (errors || !section) {
    throw new Error(`Section not found: ${sectionId}`);
  }

  const rawGroups = claims["cognito:groups"];
  const groups: string[] = Array.isArray(rawGroups)
    ? rawGroups
    : typeof rawGroups === "string"
      ? rawGroups.split(/[,\s]+/).filter(Boolean)
      : [];

  const isAdmin = groups.includes("Admins");
  const isSectionInstructor =
    section.instructor === userId ||
    groups.includes(`section-${sectionId}-instructors`);

  if (!isAdmin && !isSectionInstructor) {
    throw new Error(
      "Unauthorized: caller is not an instructor of this section",
    );
  }

  return section;
}

/**
 * Instructor-initiated bulk enrollment.
 * Resolves each email to a Cognito user, adds them to the section learner group,
 * and creates their assignment copies (mirrors handleAddSelfToSection).
 */
async function handleAddStudentsToSection(
  args: any,
  userId: string,
  claims: Record<string, any>,
  groupManager: GroupManager,
): Promise<string> {
  const { sectionId, emails } = args;
  const client = getClient();

  const section = await authorizeSectionInstructor(sectionId, userId, claims);

  // De-duplicate + normalize the requested emails
  const requested = Array.from(
    new Set(
      (emails || [])
        .map((e: string) => (e || "").trim().toLowerCase())
        .filter(Boolean),
    ),
  ) as string[];

  const added: string[] = [];
  const alreadyEnrolled: string[] = [];
  const notFound: string[] = [];

  // Load section assignments once so we can replicate them for each new learner
  const sectionAssignments = await listSectionAssignments(sectionId);

  const readableGroups = [`section-${sectionId}-learners`];
  const writableGroups = [`section-${sectionId}-learners`];

  for (const email of requested) {
    try {
      const resolvedUsername = await groupManager.findUserByEmail(email);
      if (!resolvedUsername) {
        notFound.push(email);
        continue;
      }

      if (await groupManager.isLearnerInSection(resolvedUsername, sectionId)) {
        alreadyEnrolled.push(email);
        continue;
      }

      await groupManager.addLearner(resolvedUsername, sectionId);

      for (const unitID of unitsToAssign(sectionAssignments, resolvedUsername)) {
        await client.graphql({
          query: CREATE_ASSIGNMENT,
          variables: {
            input: {
              sectionID: sectionId,
              unitID,
              learner: resolvedUsername,
              readableGroups,
              writableGroups,
              status: "PUBLISHED",
            },
          },
        });
      }

      added.push(email);
    } catch (err) {
      console.error(`[addStudentsToSection] Failed for ${email}:`, err);
      notFound.push(email);
    }
  }

  return JSON.stringify({
    success: true,
    sectionId,
    sectionName: section.name,
    added,
    alreadyEnrolled,
    notFound,
    message: `Enrolled ${added.length} student(s) in "${section.name}"`,
  });
}

/**
 * Instructor-initiated removal — removes a student from the section learner group.
 */
async function handleRemoveStudentFromSection(
  args: any,
  userId: string,
  claims: Record<string, any>,
  groupManager: GroupManager,
): Promise<string> {
  const { sectionId, username } = args;

  await authorizeSectionInstructor(sectionId, userId, claims);

  if (!username) {
    throw new Error("username is required");
  }

  await groupManager.removeLearner(username, sectionId);

  // Squads are readable through their member list, not the learner group,
  // so a removed student has to come off their squad too.
  try {
    await removeFromSectionSquads(createSquadStore(), sectionId, { username });
  } catch (err) {
    console.warn(`[removeStudentFromSection] squad cleanup failed for ${username}:`, err);
  }

  return JSON.stringify({
    success: true,
    sectionId,
    username,
    message: `Removed ${username} from section`,
  });
}

/** Reads every page of a list query. */
async function listAllPages(
  client: any,
  query: string,
  variables: Record<string, unknown>,
  field: string,
): Promise<any[]> {
  const rows: any[] = [];
  let nextToken: string | null = null;
  do {
    const { data }: any = await client.graphql({
      query,
      variables: { ...variables, nextToken },
    });
    rows.push(...(data?.[field]?.items || []));
    nextToken = data?.[field]?.nextToken ?? null;
  } while (nextToken);
  return rows.filter((row) => row != null);
}

/**
 * Instructor-initiated — rebuilds the section's grade rollups from its stored
 * grades, under the section's CURRENT gradeAggregationMethod/Overrides. Used
 * when the method changes, and to fill in grades the rollup stream never
 * counted. Safe to run while students are working: each grade keeps its row
 * id in the rollup, so the stream does not count it again.
 */
async function handleRecomputeGradeAggregation(
  args: any,
  userId: string,
  claims: Record<string, any>,
): Promise<string> {
  const { sectionId } = args;
  const client = getClient();

  await authorizeSectionInstructor(sectionId, userId, claims);

  const listAssignmentRows = () =>
    listAllPages(
      client,
      LIST_ASSIGNMENTS_FOR_GRADE_RECOMPUTE,
      { filter: { sectionID: { eq: sectionId } } },
      "listAssignments",
    );
  const assignmentsByUnit = new Map<string, any[]>();
  for (const row of await listAssignmentRows()) {
    if (!row.id || !row.unitID) continue;
    assignmentsByUnit.set(row.unitID, [
      ...(assignmentsByUnit.get(row.unitID) || []),
      row,
    ]);
  }
  // Dropped late work stays out of the rollups, as in the stream handler.
  const droppedUnits = new Set<string>();
  for (const [unitID, rows] of assignmentsByUnit) {
    if (pickRollupAssignment<any>(rows)?.lateStatus === "DROPPED") {
      droppedUnits.add(unitID);
    }
  }

  const readGrades = async (): Promise<GradeRecord[]> =>
    gradeRecordsFromRows(
      await listAllPages(
        client,
        LIST_GRADES_FOR_RECOMPUTE,
        { sectionID: sectionId },
        "listGradeBySectionID",
      ),
      sectionId,
    ).filter((record) => !droppedUnits.has(record.unitID));

  let sectionConfig: any;
  let studentsUpdated = 0;
  for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt++) {
    const { data } = await client.graphql({
      query: GET_SECTION_FOR_GRADE_RECOMPUTE,
      variables: { id: sectionId },
    });
    sectionConfig = data?.getSection;
    if (!sectionConfig) throw new Error(`Section not found: ${sectionId}`);

    // Read after the section's version, so a grade the stream counts in the
    // meantime fails the version check below instead of being overwritten.
    const grades = await readGrades();
    const now = new Date().toISOString();
    const studentProgress = mergeStudentProgress({}, grades, sectionConfig, now);
    studentsUpdated = Object.keys(studentProgress).length;

    const { nextVersion, condition } = versionGuard(sectionConfig._version);
    try {
      await client.graphql({
        query: UPDATE_SECTION_STUDENT_PROGRESS,
        variables: {
          input: {
            id: sectionId,
            studentProgress: JSON.stringify(studentProgress),
            activityFeed: JSON.stringify(mergeActivityFeed({}, grades, now)),
            _version: nextVersion,
          },
          condition,
        },
      });
      break; // Success.
    } catch (err) {
      if (isConditionalCheckFailure(err) && attempt < MAX_RETRY_ATTEMPTS - 1) {
        await sleep(backoffMs(attempt));
        continue; // Re-read and retry with fresh data.
      }
      throw err;
    }
  }

  // Same order as above: row versions first, then the grades they must cover.
  const freshRows = new Map<string, any>(
    (await listAssignmentRows()).map((row) => [row.id, row]),
  );
  const freshGrades = await readGrades();

  let assignmentsUpdated = 0;
  for (const [unitID, rows] of assignmentsByUnit) {
    if (droppedUnits.has(unitID)) continue;
    const method = resolveGradeAggregationMethod(sectionConfig, unitID);
    const assignment = pickRollupAssignment<any>(rows);
    if (!assignment) continue;
    let current = freshRows.get(assignment.id);
    let grades = freshGrades;

    for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        const { data } = await client.graphql({
          query: GET_ASSIGNMENT_FOR_GRADE_RECOMPUTE,
          variables: { id: assignment.id },
        });
        current = data?.getAssignment;
        grades = await readGrades();
      }
      if (!current) break; // Assignment deleted concurrently — nothing left to update.

      const unitGrades = grades.filter((record) => record.unitID === unitID);
      if (unitGrades.length === 0 && current.gradeSummary == null) break;

      const now = new Date().toISOString();
      const perStudentBest = mergeStudentBests(
        {},
        groupByStudent(unitGrades),
        now,
        method,
      );
      const { nextVersion, condition } = versionGuard(current._version);
      try {
        await client.graphql({
          query: UPDATE_ASSIGNMENT_GRADE_SUMMARY,
          variables: {
            input: {
              id: assignment.id,
              gradeSummary: JSON.stringify(buildGradeSummary(perStudentBest, now)),
              classStats: JSON.stringify(computeClassStats(perStudentBest)),
              _version: nextVersion,
            },
            condition,
          },
        });
        assignmentsUpdated += 1;
        break; // Success.
      } catch (err) {
        if (
          isConditionalCheckFailure(err) &&
          attempt < MAX_RETRY_ATTEMPTS - 1
        ) {
          await sleep(backoffMs(attempt));
          continue; // Re-read and retry with fresh data.
        }
        throw err;
      }
    }
  }

  return JSON.stringify({
    success: true,
    sectionId,
    assignmentsUpdated,
    studentsUpdated,
  });
}

/**
 * Lists students in a section's learner group, with their names and emails.
 * Only the section's instructors and admins may see a roster: join codes are
 * shared with students, so knowing the code proves nothing.
 */
async function handleListSectionStudents(
  args: any,
  userId: string,
  claims: Record<string, any>,
  groupManager: GroupManager,
): Promise<any[]> {
  const { sectionCode } = args;

  try {
    const section = await findSectionByCode(sectionCode);
    if (!section) {
      console.warn(
        `[listSectionStudents] No section found with code: ${sectionCode}`,
      );
      return [];
    }

    const sectionId = section.id;
    await authorizeSectionInstructor(sectionId, userId, claims);

    // Get learners from Cognito group
    const learners = await groupManager.listLearnersInSection(sectionId);

    return learners.map((learner: any) => {
      const attrs = learner.Attributes || [];
      const firstName =
        attrs.find((a: any) => a.Name === "given_name")?.Value || "";
      const lastName =
        attrs.find((a: any) => a.Name === "family_name")?.Value || "";
      const preferredName =
        attrs.find((a: any) => a.Name === "preferred_username")?.Value || "";
      const legacyName = attrs.find((a: any) => a.Name === "name")?.Value || "";
      const email = attrs.find((a: any) => a.Name === "email")?.Value || "";

      // Build display name: prefer first+last, fall back to legacy "name", then username
      const name =
        firstName && lastName
          ? `${firstName} ${lastName}`
          : legacyName || learner.Username;

      return {
        id: learner.Username,
        name,
        firstName,
        lastName,
        preferredName,
        email,
      };
    });
  } catch (error) {
    console.error("[List Section Students Error]:", error);
    throw error;
  }
}

// ========================================================================
// PEER REVIEW HANDLERS
// ========================================================================

/**
 * Creates a peer review room.
 *
 * 1. Verifies the caller owns the Grade
 * 2. Creates a Cognito group `review-{roomId}-peers`
 * 3. Adds invited users to the group (validates same section)
 * 4. Creates HomeworkRoom record with join code
 * 5. Updates Grade with reviewRoomId and peerReviewGroup
 */
async function handleCreatePeerReviewRoom(
  args: any,
  userId: string,
  username: string,
  groupManager: GroupManager,
): Promise<string> {
  const { gradeId, invitedUserIds } = args;
  const client = getClient();

  try {
    // 1. Fetch grade and verify ownership
    const { data: gradeData, errors: gradeErrors } = await client.graphql({
      query: GET_GRADE,
      variables: { id: gradeId },
    });

    if (gradeErrors || !gradeData?.getGrade) {
      throw new Error(`Grade ${gradeId} not found`);
    }

    const grade = gradeData.getGrade;
    if (grade.owner !== userId && grade.owner !== username) {
      throw new Error("Only the grade owner can create a peer review room");
    }

    const sectionId = grade.sectionID;

    // 2. Generate room ID and join code
    const roomId = crypto.randomUUID();
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    const peerGroupName = `review-${roomId}-peers`;

    // 3. Create Cognito group for peers
    try {
      await groupManager.createPeerReviewGroup(roomId);
    } catch (groupError) {
      console.error("[PeerReview] Failed to create Cognito group:", groupError);
      // Continue — group auth is additive, room still works via invitedUserIds check
    }

    // 4. Validate invited users are in the same section and add to group
    const validInvites: string[] = [];
    if (invitedUserIds && invitedUserIds.length > 0 && sectionId) {
      for (const invitedUserId of invitedUserIds) {
        const isSameSection = await isUserInSection(
          client,
          invitedUserId,
          sectionId,
        );
        if (isSameSection) {
          validInvites.push(invitedUserId);
          try {
            await groupManager.addToPeerReviewGroup(invitedUserId, roomId);
          } catch (err) {
            console.warn(
              `[PeerReview] Failed to add ${invitedUserId} to group:`,
              err,
            );
          }
        } else {
          console.warn(
            `[PeerReview] Skipping ${invitedUserId} — not in section ${sectionId}`,
          );
        }
      }
    }

    // 5. Create HomeworkRoom
    const { data: roomData, errors: roomErrors } = await client.graphql({
      query: CREATE_HOMEWORK_ROOM,
      variables: {
        input: {
          id: roomId,
          gradeId,
          ownerId: userId,
          sectionID: sectionId || null,
          status: "OPEN",
          code,
          peerGroup: peerGroupName,
          invitedUserIds: validInvites,
        },
      },
    });

    if (roomErrors || !roomData?.createHomeworkRoom) {
      console.error("[PeerReview] Failed to create room:", roomErrors);
      throw new Error("Failed to create peer review room");
    }

    // 6. Update Grade with room reference
    await client.graphql({
      query: UPDATE_GRADE,
      variables: {
        input: {
          id: gradeId,
          reviewRoomId: roomId,
          peerReviewGroup: peerGroupName,
          _version: grade._version ?? 1,
        },
      },
    });

    // 7. Create notifications for invited users
    if (validInvites.length > 0) {
      try {
        await createNotificationsForRecipients(client, validInvites, {
          type: "PEER_REVIEW_INVITE",
          title: "Peer Review Invitation",
          body: `${username} invited you to review their work. Code: ${code}`,
          linkPath: `/review/${roomId}`,
          linkLabel: "Join Review",
          referenceId: roomId,
          referenceType: "HomeworkRoom",
          senderName: username,
          metadata: { roomId, code, gradeId },
        });
      } catch (err) {
        console.warn("[PeerReview] Notification creation failed:", err);
      }
    }

    return JSON.stringify({
      success: true,
      roomId,
      code,
      invitedCount: validInvites.length,
      skippedCount: (invitedUserIds?.length || 0) - validInvites.length,
      message: `Peer review room created with code ${code}`,
    });
  } catch (error) {
    console.error("[Create Peer Review Room Error]:", error);
    throw error;
  }
}

/**
 * Joins a peer review room via join code.
 *
 * 1. Looks up HomeworkRoom by code
 * 2. Validates room is open
 * 3. Validates caller is in the same section as the room's Grade
 * 4. Adds caller to invitedUserIds and Cognito group
 */
async function handleJoinPeerReview(
  args: any,
  userId: string,
  username: string,
  groupManager: GroupManager,
): Promise<string> {
  const { code } = args;
  const client = getClient();

  try {
    // 1. Look up room by code
    const { data: listData, errors: lookupErrors } = await client.graphql({
      query: LIST_HOMEWORK_ROOMS_BY_CODE,
      variables: { code },
    });

    if (lookupErrors || !listData?.listHomeworkRooms?.items?.length) {
      throw new Error(`No peer review room found with code ${code}`);
    }

    const room = listData.listHomeworkRooms.items[0];

    // 2. Validate room is not closed
    if (room.status === "REVIEW_COMPLETE") {
      throw new Error("This peer review session has ended");
    }

    // 3. Prevent self-join by owner
    if (room.ownerId === userId || room.ownerId === username) {
      throw new Error("You cannot join your own review room");
    }

    // 4. Check if already joined
    const existingInvites: string[] = room.invitedUserIds || [];
    if (
      existingInvites.includes(userId) ||
      existingInvites.includes(username)
    ) {
      return JSON.stringify({
        success: true,
        roomId: room.id,
        alreadyJoined: true,
        message: "You have already joined this review room",
      });
    }

    // 5. Validate same section
    if (room.sectionID) {
      const isSameSection = await isUserInSection(
        client,
        userId,
        room.sectionID,
      );
      if (!isSameSection) {
        throw new Error(
          "You must be in the same class section to join this review",
        );
      }
    }

    // 6. Add to Cognito group
    if (room.peerGroup) {
      try {
        await groupManager.addToPeerReviewGroup(
          username,
          room.id.replace("review-", "").replace("-peers", ""),
        );
      } catch (err) {
        console.warn(
          `[PeerReview] Failed to add ${username} to Cognito group:`,
          err,
        );
      }
    }

    // 7. Update invitedUserIds on the room
    const updatedInvites = [...existingInvites, userId];
    await client.graphql({
      query: UPDATE_HOMEWORK_ROOM,
      variables: {
        input: {
          id: room.id,
          invitedUserIds: updatedInvites,
          _version: room._version ?? 1,
        },
      },
    });

    return JSON.stringify({
      success: true,
      roomId: room.id,
      gradeId: room.gradeId,
      message: `Successfully joined peer review room`,
    });
  } catch (error) {
    console.error("[Join Peer Review Error]:", error);
    throw error;
  }
}

/**
 * Checks if a user has a Grade in the given section (same-section validation).
 */
async function isUserInSection(
  client: any,
  userId: string,
  sectionID: string,
): Promise<boolean> {
  try {
    const { data } = await client.graphql({
      query: LIST_GRADES_BY_SECTION,
      variables: {
        filter: {
          sectionID: { eq: sectionID },
          owner: { eq: userId },
        },
      },
    });
    return (data?.listGrades?.items?.length || 0) > 0;
  } catch (error) {
    console.warn(`[PeerReview] Section check failed for ${userId}:`, error);
    return false;
  }
}

// ========================================================================
// STUDENT SUBMISSION URL (instructor cross-user file access)
// ========================================================================

/** The caller as gradeAction sees it: who they are and their groups. */
function gradeActionCaller(
  userId: string,
  username: string | undefined,
  claims: Record<string, any>,
): GradeCaller {
  const rawGroups = claims["cognito:groups"];
  return {
    userId,
    username:
      (typeof claims["cognito:username"] === "string" && claims["cognito:username"]) ||
      username ||
      userId,
    groups: Array.isArray(rawGroups) ? rawGroups.map(String) : [],
    ownerIds: gradeOwnerIdentifiers(userId, username, claims),
  };
}

/**
 * Checks that the caller may read files under a grade owner's private path.
 *
 * Authorization checks (in order):
 *  1. AppSync auth rule already verified caller is in Instructors or Admins group.
 *  2. Grade exists and its identityId is used to validate the submissionKey prefix
 *     (prevents path traversal — an instructor cannot request an arbitrary private path).
 *  3. Caller is the section instructor (section.instructor === userId) OR is an Admin
 *     OR is in the section's Cognito instructor group.
 *
 * Returns the private path prefix every requested key must start with.
 */
async function authorizeSubmissionAccess(
  gradeId: string,
  userId: string,
  claims: Record<string, any>,
): Promise<{ expectedPrefix: string; sectionID: string | null }> {
  const client = getClient();

  // 1. Fetch grade — needs identityId and sectionID
  const { data: gradeData, errors: gradeErrors } = await client.graphql({
    query: GET_GRADE_WITH_IDENTITY,
    variables: { id: gradeId },
  });

  if (gradeErrors?.length || !gradeData?.getGrade) {
    console.error("[getStudentSubmissionUrl] Grade not found:", gradeErrors);
    throw new Error("Grade not found");
  }

  const grade = gradeData.getGrade;

  // 2. Path traversal prevention — keys must be under the grade owner's private path
  if (!grade.identityId) {
    throw new Error("Unauthorized: grade has no owner identity");
  }
  const expectedPrefix = `private/${grade.identityId}/`;

  // 3. Section authorization — caller must be the section's instructor or an Admin
  const userGroups: string[] = claims["cognito:groups"] || [];
  const isAdmin = userGroups.includes("Admins");

  if (!isAdmin) {
    if (!grade.sectionID) {
      throw new Error("Unauthorized: grade is not associated with a section");
    }

    const { data: sectionData, errors: sectionErrors } = await client.graphql({
      query: GET_SECTION_INSTRUCTOR,
      variables: { id: grade.sectionID },
    });

    if (sectionErrors?.length || !sectionData?.getSection) {
      console.error(
        "[getStudentSubmissionUrl] Section not found:",
        sectionErrors,
      );
      throw new Error("Section not found");
    }

    const section = sectionData.getSection;
    const sectionInstructorGroup = `section-${grade.sectionID}-instructors`;
    const isInstructorOfSection =
      section.instructor === userId ||
      userGroups.includes(sectionInstructorGroup);

    if (!isInstructorOfSection) {
      console.error(
        "[getStudentSubmissionUrl] Caller is not an instructor of this section",
        {
          userId,
          sectionId: grade.sectionID,
          sectionInstructor: section.instructor,
        },
      );
      throw new Error(
        "Unauthorized: caller is not an instructor of this section",
      );
    }
  }

  return { expectedPrefix, sectionID: grade.sectionID ?? null };
}

/** Load CloudFront signing credentials from SSM once per container. */
async function loadCloudFrontSigner(): Promise<{
  cdnDomain: string;
  privateKey: string;
  keyPairId: string;
}> {
  const cdnDomain = process.env.CDN_DOMAIN;
  if (!cdnDomain) {
    throw new Error("CDN_DOMAIN environment variable not set");
  }

  if (!cfPrivateKey || !cfKeyPairId) {
    const ssmClient = new SSMClient({
      region: process.env.AWS_REGION || "us-east-1",
    });
    const [pkResult, kpIdResult] = await Promise.all([
      ssmClient.send(
        new GetParameterCommand({
          Name: `${CF_SSM_PREFIX}/private-key`,
          WithDecryption: true,
        }),
      ),
      ssmClient.send(
        new GetParameterCommand({
          Name: `${CF_SSM_PREFIX}/key-pair-id`,
        }),
      ),
    ]);
    cfPrivateKey = pkResult.Parameter?.Value ?? null;
    cfKeyPairId = kpIdResult.Parameter?.Value ?? null;
  }

  if (!cfPrivateKey || !cfKeyPairId) {
    throw new Error("CloudFront signing credentials not available in SSM");
  }
  return { cdnDomain, privateKey: cfPrivateKey, keyPairId: cfKeyPairId };
}

/** Max keys signed per batch call (a grade's recordings and photos). */
const MAX_SUBMISSION_KEYS = 100;

/**
 * Returns a short-lived (15 minute) CloudFront signed URL for one of a
 * student's private submission files. See authorizeSubmissionAccess.
 */
async function handleGetStudentSubmissionUrl(
  args: any,
  userId: string,
  claims: Record<string, any>,
): Promise<string> {
  const { gradeId, submissionKey } = args;

  if (!gradeId || !submissionKey) {
    throw new Error("gradeId and submissionKey are required");
  }

  const { expectedPrefix, sectionID } = await authorizeSubmissionAccess(
    gradeId,
    userId,
    claims,
  );
  if (!isAllowedSubmissionKey(submissionKey, expectedPrefix)) {
    console.error(
      "[getStudentSubmissionUrl] submissionKey does not match grade owner identity",
      { submissionKey, expectedPrefix },
    );
    throw new Error(
      "Unauthorized: submission key does not match grade owner identity",
    );
  }

  const signer = await loadCloudFrontSigner();
  const signedUrl = signCFUrl(
    `https://${signer.cdnDomain}/${submissionKey}`,
    signer.privateKey,
    signer.keyPairId,
    Math.floor((Date.now() + 15 * 60 * 1000) / 1000),
  );

  console.log(
    "[getStudentSubmissionUrl] Generated CloudFront signed URL for:",
    { gradeId, sectionID, requestedBy: userId },
  );

  return signedUrl;
}

/**
 * Batch form of handleGetStudentSubmissionUrl: one authorization check, then
 * a signed URL for each key. Keys outside the grade owner's private path get
 * url: null instead of failing the whole batch.
 */
async function handleGetStudentSubmissionUrls(
  args: any,
  userId: string,
  claims: Record<string, any>,
): Promise<Array<{ key: string; url: string | null }>> {
  const { gradeId } = args;
  const keys: string[] = Array.isArray(args.submissionKeys)
    ? [...new Set<string>(args.submissionKeys)]
    : [];

  if (!gradeId) throw new Error("gradeId is required");
  if (keys.length === 0) return [];
  if (keys.length > MAX_SUBMISSION_KEYS) {
    throw new Error(`At most ${MAX_SUBMISSION_KEYS} submission keys per call`);
  }

  const { expectedPrefix, sectionID } = await authorizeSubmissionAccess(
    gradeId,
    userId,
    claims,
  );
  const signer = await loadCloudFrontSigner();
  const expiresAt = Math.floor((Date.now() + 15 * 60 * 1000) / 1000);

  const results = keys.map((key) => {
    if (!isAllowedSubmissionKey(key, expectedPrefix)) {
      console.error(
        "[getStudentSubmissionUrls] key does not match grade owner identity",
        { key, expectedPrefix },
      );
      return { key, url: null };
    }
    return {
      key,
      url: signCFUrl(
        `https://${signer.cdnDomain}/${key}`,
        signer.privateKey,
        signer.keyPairId,
        expiresAt,
      ),
    };
  });

  console.log("[getStudentSubmissionUrls] Signed URLs:", {
    gradeId,
    sectionID,
    requestedBy: userId,
    count: results.filter((r) => r.url).length,
    refused: results.filter((r) => !r.url).length,
  });

  return results;
}
