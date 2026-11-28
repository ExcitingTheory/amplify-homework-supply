/**
 * Amplify Gen 2 Sandbox Seed Script
 *
 * Creates comprehensive test data for local development and testing:
 * - Test users (Admins, Instructors, Learners)
 * - Sample curriculum (Units, Words, Questions)
 * - Section groups with locations, meeting schedules, academic terms, and assignments
 * - Files and documents for analysis testing
 * - Grade submissions for instructor testing
 *
 * Email Verification Strategy:
 * - Production keeps email verification enabled for security
 * - Seed script programmatically verifies test user emails via AWS SDK
 * - Uses AdminUpdateUserAttributes to mark email_verified=true
 * - Requires proper IAM permissions for sandbox environment
 *
 * Usage:
 *   npx ampx sandbox seed
 *
 * Documentation:
 *   https://docs.amplify.aws/react/deploy-and-host/sandbox-environments/seed/
 */

import {
  createAndSignUpUser,
  addToUserGroup,
  signInUser,
} from "@aws-amplify/seed";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { fetchAuthSession, signOut } from "aws-amplify/auth";
import { uploadData } from "aws-amplify/storage";
import {
  CognitoIdentityProviderClient,
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
  AdminDeleteUserCommand,
  AdminSetUserPasswordCommand,
  CreateGroupCommand,
  AdminAddUserToGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  DynamoDBClient,
  ScanCommand,
  BatchWriteItemCommand,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  AppSyncClient,
  ListDataSourcesCommand,
  ListGraphqlApisCommand,
  type ListDataSourcesCommandOutput,
} from "@aws-sdk/client-appsync";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { readFile, writeFile } from "node:fs/promises";
import { createHmac, randomUUID } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Schema } from "../data/resource";
import {
  CollabGroupMembershipStore,
  type MembershipDynamoClient,
} from "../functions/section/groupMembership";
import { S3CollabObjectStore } from "../functions/shared/collabAws";
import { assertSourcePdfSha256 } from "../../scripts/thoth/verifySourcePdf";
import { buildThothUnits } from "../../scripts/thoth/buildUnitContent";
import { resolveThothSeedMode } from "../../scripts/thoth/resolveSeedMode";
import {
  loadLatestExtractionRun,
  saveExtractionRun,
} from "../../scripts/thoth/extractionRuns";
import { findFirstFilteredRecord } from "../../scripts/thoth/findFirstFilteredRecord";
import {
  collectPages,
  mergeParsedContentChunks,
  parsedContentChunkId,
  saveParsedContentChunks,
  type ParsedContentListField,
  type ParsedContentStore,
} from "../functions/shared/parsedContentChunks";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  buildEmbeddingFile,
  buildEmbeddingInfo,
  buildEmbeddingItems,
  embedItems,
  embeddingObjectKey,
} from "../functions/embeddings/embeddingItems";
import {
  isAnalyzableSeedFile,
  loadAnalysisSnapshot,
  resolveSeedAnalysisMode,
  saveAnalysisSnapshot,
  sha256Hex,
  type AnalysisSnapshot,
} from "../../scripts/seed/analysisSnapshots";
import {
  scoreExtraction,
  scoreExtractionByContent,
  type ExtractionReport,
  type ThothGroundTruth,
} from "../../test/integration/thoth/scoreExtraction";
import {
  buildThothNlpGroundTruth,
  type ThothNlpExerciseFixture,
} from "../../scripts/thoth/nlpExtractionFixture";
import { buildCallResponseScript } from "../../scripts/thoth/buildCallResponseScript";
import {
  biologyAIScenario,
  biologyAIBlock,
  japaneseVocabScenario,
  japaneseVocabBlock,
  uploadScenarioResponses,
  writeSeedResponses,
  VOCAB_BLOCK_KEY,
  AI_BLOCK_KEY,
  type SeedResponsesContext,
} from "./studentResponses";
import { seedCollabUnitHistory } from "./collabHistorySeed";
import { embeddingKey } from "../../src/utils/embeddingKey";
import { unitDraftKey } from "../../src/utils/unitDraftPaths";
import { JAPANESE_NUMBERS_UNIT, japaneseNumbersContent } from "./japaneseNumbersUnit";
import { TOKYO_QUEST_CHAPTERS, TOKYO_QUEST_TEXT } from "./tokyoQuestCampaign";

const seedDir = dirname(fileURLToPath(import.meta.url));
const mocksDir = resolve(seedDir, "../../test/mocks");
const thothPdfName = "Thoth-Correspondence-Deck.pdf";
const thothPdfBuffer = await readFile(resolve(mocksDir, thothPdfName));
const thothGroundTruth = JSON.parse(
  await readFile(
    resolve(seedDir, "../../test/fixtures/thoth/thoth-ground-truth.json"),
    "utf8",
  ),
) as ThothGroundTruth;
const thothNlpExercise = JSON.parse(
  await readFile(
    resolve(seedDir, "../../test/fixtures/thoth/nlp-extraction-exercise.json"),
    "utf8",
  ),
) as ThothNlpExerciseFixture;
const expectedThothPdfSha256: unknown = thothGroundTruth.source?.sha256;

if (typeof expectedThothPdfSha256 !== "string") {
  throw new Error("Thoth ground-truth fixture is missing source.sha256");
}

assertSourcePdfSha256(thothPdfBuffer, expectedThothPdfSha256);
console.log(`✓ ${thothPdfName} SHA-256 matches ground truth`);

const thothSnapshotPath = resolve(
  seedDir,
  "../../test/fixtures/thoth/parsed-content.snapshot.json",
);
const thothRunsDir = resolve(seedDir, "../../test/fixtures/thoth/runs");
const validatedThothSnapshotText = await readFile(thothSnapshotPath, "utf8").catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  },
);
const capturedThothRun =
  validatedThothSnapshotText === null &&
  process.env.SEED_THOTH_MODE !== "live" &&
  process.env.SEED_THOTH_MODE !== "off"
    ? await loadLatestExtractionRun(thothRunsDir, expectedThothPdfSha256)
    : null;
const thothSnapshotText =
  validatedThothSnapshotText ?? capturedThothRun?.text ?? null;
if (capturedThothRun) {
  console.log(
    `Replaying unvalidated Thoth capture ${capturedThothRun.path}; the extraction gate still applies`,
  );
}
const thothSeedMode = resolveThothSeedMode(
  process.env.SEED_THOTH_MODE,
  thothSnapshotText !== null,
);
if (thothSeedMode === "snapshot" && thothSnapshotText === null) {
  throw new Error(
    `SEED_THOTH_MODE=snapshot requires ${thothSnapshotPath} or a matching capture in ${thothRunsDir}`,
  );
}
console.log(`Thoth seed mode: ${thothSeedMode}`);

// Load amplify_outputs.json from the workspace
const url = new URL("../../amplify_outputs.json", import.meta.url);
const outputs = JSON.parse(await readFile(url, { encoding: "utf8" }));
Amplify.configure(outputs);

// Extract Cognito configuration from outputs
const userPoolId = outputs.auth.user_pool_id;
const region = outputs.auth.aws_region;

// Initialize Cognito client for admin operations
// Uses default AWS credentials from your AWS profile
const cognitoClient = new CognitoIdentityProviderClient({ region });

// Derive unique sandbox-only passwords from a secret seed. The seed is never
// logged or stored in the repository, and derived user passwords are never
// printed.
const passwordSeed = process.env.TEST_USER_PASSWORD_SEED;
if (!passwordSeed) {
  throw new Error(
    "TEST_USER_PASSWORD_SEED env var is required. Set it in the sandbox environment before seeding.",
  );
}
// Rebind so the closure below captures a `string`, not `string | undefined`.
const seed: string = passwordSeed;

function passwordFor(username: string): string {
  const digest = createHmac("sha256", seed)
    .update(username)
    .digest("base64url");
  return `Dev!${digest}a1!`;
}

/** The first page of a parsed-content entry, for scoring against page-based ground truth. */
function firstEntryPage(
  pages: ReadonlyArray<number | null> | null | undefined,
): number | undefined {
  const numbers = (pages ?? []).filter(
    (page): page is number => typeof page === "number",
  );
  return numbers.length > 0 ? Math.min(...numbers) : undefined;
}

// Initialize the data client
const client = generateClient<Schema>();

/** The DynamoDB table behind a model, found through the API's data sources. */
async function findModelTable(modelName: string): Promise<string> {
  const appsync = new AppSyncClient({ region });
  const apiUrl: string = outputs.data.url;
  let apiId = "";
  let token: string | undefined;
  do {
    const resp = await appsync.send(new ListGraphqlApisCommand({ nextToken: token, maxResults: 25 }));
    const match = (resp.graphqlApis || []).find(
      (api) => api.uris?.GRAPHQL && apiUrl.startsWith(api.uris.GRAPHQL.replace(/\/graphql$/, "")),
    );
    if (match?.apiId) apiId = match.apiId;
    token = resp.nextToken;
  } while (!apiId && token);
  if (!apiId) throw new Error(`No AppSync API matches ${apiUrl}`);
  token = undefined;
  do {
    const resp: ListDataSourcesCommandOutput = await appsync.send(new ListDataSourcesCommand({ apiId, nextToken: token, maxResults: 25 }));
    const table = (resp.dataSources || [])
      .map((source) => source.dynamodbConfig?.tableName)
      .find((name) => name?.startsWith(`${modelName}-`));
    if (table) return table;
    token = resp.nextToken;
  } while (token);
  throw new Error(`No table found for model ${modelName}`);
}

/** Extract .data from Amplify response, throwing with details if null */
function unwrap<T>(
  responses: { data: T | null; errors?: any[] }[],
  label: string,
): NonNullable<T>[] {
  return responses.map((r, i) => {
    if (!r.data) {
      console.error(
        `  ✗ ${label}[${i}] creation failed:`,
        JSON.stringify(r.errors || r, null, 2),
      );
      throw new Error(
        `${label} creation returned null data - check schema/auth rules`,
      );
    }
    return r.data as NonNullable<T>;
  });
}

// A long document's analysis is stored as several ParsedContent chunks split by
// page (see functions/shared/parsedContentChunks.ts). These helpers save and
// read a document's content as one unit, like the analysis Lambdas do.

/** Every ParsedContent chunk of a document, through its indexed relationship. */
async function listParsedContentChunks(documentID: string): Promise<any[]> {
  const { data: document } = await client.models.Document.get({ id: documentID });
  if (!document) return [];
  return collectPages<any>((nextToken) =>
    (document as any).parsedContent({ limit: 100, nextToken }),
  );
}

function parsedContentStore(documentID: string): ParsedContentStore {
  const model = client.models.ParsedContent as any;
  return {
    list: () => listParsedContentChunks(documentID),
    create: async (input) => {
      unwrap([await model.create(input)], `ParsedContent ${input.id}`);
    },
    update: async (input) => {
      unwrap([await model.update(input)], `ParsedContent ${input.id}`);
    },
    remove: async ({ id, _version }) => {
      unwrap(
        [await model.delete(_version != null ? { id, _version } : { id })],
        `ParsedContent ${id}`,
      );
    },
  };
}

function saveParsedContent(
  documentID: string,
  fileID: string,
  content: Partial<Record<ParsedContentListField, unknown>>,
) {
  return saveParsedContentChunks(parsedContentStore(documentID), {
    documentID,
    fileID,
    content,
  });
}

/** A document's content as one record, or null when none has been written. */
async function loadParsedContent(documentID: string) {
  return mergeParsedContentChunks(await listParsedContentChunks(documentID));
}

// ========================================================================
// WIPE ALL DATA — delete directly from DynamoDB (bypasses AppSync versioned
// data source which blocks deletes via GraphQL due to _version requirement)
// ========================================================================

// Initialize DynamoDB client
const dynamoClient = new DynamoDBClient({ region });
const collabEnvironment = outputs.custom?.COLLAB_MQTT?.env;
if (typeof collabEnvironment !== "string" || !collabEnvironment) {
  throw new Error(
    "Collaboration environment output is missing; deploy the collaboration backend before seeding",
  );
}
const collabBucketName = outputs.custom?.COLLAB_BUCKET_NAME;
if (typeof collabBucketName !== "string" || !collabBucketName) {
  throw new Error(
    "Collaboration bucket output is missing; deploy the collaboration backend before seeding",
  );
}
const collabObjectStore = new S3CollabObjectStore(
  new S3Client({ region }),
  collabBucketName,
);

// Published unit content (protected/units/{unitId}/published.json) is written
// only by backend Lambdas in the app: the storage access rules deliberately
// leave protected/units/* out, so an instructor's credentials cannot write it.
// The seed writes it with the developer's AWS credentials instead.
const storageBucketName = outputs.storage?.bucket_name;
if (typeof storageBucketName !== "string" || !storageBucketName) {
  throw new Error("Storage bucket output is missing; deploy the sandbox before seeding");
}
const adminS3 = new S3Client({ region });
async function putPublishedUnit(unitId: string, content: string) {
  await adminS3.send(
    new PutObjectCommand({
      Bucket: storageBucketName,
      Key: `protected/units/${unitId}/published.json`,
      Body: content,
      ContentType: "application/json",
    }),
  );
}
const collabMembershipTableName =
  outputs.custom?.COLLAB_GROUP_MEMBERSHIP_TABLE_NAME;
if (typeof collabMembershipTableName !== "string" || !collabMembershipTableName) {
  throw new Error(
    "CollabGroupMembership table output is missing; deploy the collaboration backend before seeding",
  );
}
const documentClient = DynamoDBDocumentClient.from(dynamoClient);
const membershipDynamoClient: MembershipDynamoClient = {
  query: (input) => documentClient.send(new QueryCommand(input)),
  transactWrite: async (input) => {
    await documentClient.send(new TransactWriteCommand(input));
  },
};
const collabGroupMembershipStore = new CollabGroupMembershipStore(
  collabMembershipTableName,
  membershipDynamoClient,
);

async function addToSectionGroup(
  username: string,
  groupName: string,
): Promise<void> {
  const user = await cognitoClient.send(
    new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }),
  );
  const sub = user.UserAttributes?.find(
    (attribute) => attribute.Name === "sub",
  )?.Value;
  if (!sub) {
    throw new Error(`Cognito user ${username} has no sub attribute`);
  }

  await cognitoClient.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: userPoolId,
      Username: username,
      GroupName: groupName,
    }),
  );
  await collabGroupMembershipStore.add(sub, groupName);
}

async function wipeAllData() {
  console.log("🗑️  Wiping all existing data via DynamoDB...");

  // Use AppSync ListDataSources to find the exact DynamoDB tables for THIS API.
  // This is safe because we resolve the API ID from the endpoint URL in
  // amplify_outputs.json, guaranteeing we only touch the current sandbox's tables.
  const apiUrl = outputs.data?.url || "";
  if (!apiUrl) {
    console.log("  ⚠️  No API URL in amplify_outputs.json — skipping wipe");
    return;
  }

  // The URL subdomain is NOT the API ID. List APIs and match by endpoint.
  const appsyncClient = new AppSyncClient({ region });
  let apiId = "";
  let apisNextToken: string | undefined;

  do {
    const resp = await appsyncClient.send(
      new ListGraphqlApisCommand({ nextToken: apisNextToken, maxResults: 25 }),
    );
    for (const api of resp.graphqlApis || []) {
      if (
        api.uris?.GRAPHQL &&
        apiUrl.startsWith(api.uris.GRAPHQL.replace(/\/graphql$/, ""))
      ) {
        apiId = api.apiId || "";
        break;
      }
    }
    if (apiId) break;
    apisNextToken = resp.nextToken;
  } while (apisNextToken);

  if (!apiId) {
    console.log(
      `  ⚠️  Could not find AppSync API matching ${apiUrl.slice(0, 40)}... — skipping wipe`,
    );
    return;
  }

  const sandboxTables: string[] = [];
  let nextToken: string | undefined;

  do {
    const resp = await appsyncClient.send(
      new ListDataSourcesCommand({ apiId, nextToken, maxResults: 25 }),
    );
    for (const ds of resp.dataSources || []) {
      const tableName = ds.dynamodbConfig?.tableName;
      if (tableName) sandboxTables.push(tableName);
    }
    nextToken = resp.nextToken;
  } while (nextToken);

  console.log(
    `  Found ${sandboxTables.length} DynamoDB tables for API ${apiId.slice(0, 8)}...`,
  );

  if (sandboxTables.length === 0) {
    console.log("  ⚠️  No tables found — skipping wipe");
    return;
  }

  let totalDeleted = 0;

  for (const tableName of sandboxTables) {
    const shortName = tableName.split("-")[0]; // Model name prefix
    let deleted = 0;
    let lastKey: Record<string, any> | undefined;

    process.stdout.write(`  ${shortName} `);

    // Scan all items and delete in batches of 25
    do {
      const scanResp = await dynamoClient.send(
        new ScanCommand({
          TableName: tableName,
          ProjectionExpression: "id",
          ExclusiveStartKey: lastKey,
          Limit: 500,
        }),
      );
      lastKey = scanResp.LastEvaluatedKey;

      const items = scanResp.Items || [];
      if (items.length === 0) break;

      // BatchWriteItem supports max 25 items per request
      for (let i = 0; i < items.length; i += 25) {
        const batch = items.slice(i, i + 25);
        const deleteRequests = batch.map((item) => ({
          DeleteRequest: { Key: { id: item.id } },
        }));

        try {
          await dynamoClient.send(
            new BatchWriteItemCommand({
              RequestItems: { [tableName]: deleteRequests },
            }),
          );
          deleted += batch.length;
        } catch (e: any) {
          // Some tables might have composite keys — skip gracefully
          if (e.name === "ValidationException") {
            process.stdout.write("(skip-composite) ");
            break;
          }
          throw e;
        }
        process.stdout.write(".");
      }
    } while (lastKey);

    if (deleted > 0) {
      console.log(` ✓ ${deleted}`);
      totalDeleted += deleted;
    } else {
      console.log(" (empty)");
    }
  }

  console.log(`✅ Wipe complete — ${totalDeleted} records deleted\n`);
}

console.log("🔐 Wiping all data directly from DynamoDB...");
try {
  await wipeAllData();
} catch (e: any) {
  console.log(`⚠️  Wipe error: ${e.message}. Continuing with seed...`);
}

console.log("🌱 Starting seed data generation...");
console.log("Unique sandbox credentials derived from TEST_USER_PASSWORD_SEED");

const TEST_USERS: Record<
  string,
  {
    username: string;
    group: string;
    phone: string;
    firstName: string;
    lastName: string;
  }
> = {
  admin: {
    username: "admin@example.com",
    group: "Admins",
    phone: "+15550000001",
    firstName: "Admin",
    lastName: "User",
  },
  instructor1: {
    username: "instructor1@example.com",
    group: "Instructors",
    phone: "+15550000002",
    firstName: "Maria",
    lastName: "Garcia",
  },
  instructor2: {
    username: "instructor2@example.com",
    group: "Instructors",
    phone: "+15550000003",
    firstName: "James",
    lastName: "Wilson",
  },
  student1: {
    username: "student1@example.com",
    group: "Learners",
    phone: "+15550000004",
    firstName: "Emma",
    lastName: "Johnson",
  },
  student2: {
    username: "student2@example.com",
    group: "Learners",
    phone: "+15550000005",
    firstName: "Liam",
    lastName: "Chen",
  },
  student3: {
    username: "student3@example.com",
    group: "Learners",
    phone: "+15550000006",
    firstName: "Aiko",
    lastName: "Nakamura",
  },
  student4: {
    username: "student4@example.com",
    group: "Learners",
    phone: "+15550000007",
    firstName: "Marcus",
    lastName: "Williams",
  },
  student5: {
    username: "student5@example.com",
    group: "Learners",
    phone: "+15550000008",
    firstName: "Sophia",
    lastName: "Brown",
  },
};

/**
 * Manually verify a user's email address in Cognito
 * This is needed for sandbox seeding since we want to keep email verification
 * enabled for production but bypass it for test users
 */
async function verifyUserEmail(username: string): Promise<void> {
  try {
    await cognitoClient.send(
      new AdminUpdateUserAttributesCommand({
        UserPoolId: userPoolId,
        Username: username,
        UserAttributes: [
          {
            Name: "email_verified",
            Value: "true",
          },
        ],
      }),
    );
    console.log(`  ✓ Email verified for ${username}`);
  } catch (error: any) {
    console.error(`  ⚠ Failed to verify email for ${username}:`, error.message);
    throw error;
  }
}

console.log("Starting user creation...");

// Create users using @aws-amplify/seed helpers
for (const [key, userData] of Object.entries(TEST_USERS)) {
  console.log(`Creating user: ${userData.username}...`);

  try {
    const user = await createAndSignUpUser({
      username: userData.username,
      password: passwordFor(userData.username),
      signInAfterCreation: false,
      signInFlow: "Password",
      userAttributes: {
        locale: "en",
        phoneNumber: userData.phone,
        givenName: userData.firstName,
        familyName: userData.lastName,
        // Don't set email here - Cognito auto-sets it from username when email login is enabled
      },
    });

    console.log(`  ✓ User created: ${user.username}`);

    // Manually verify email for sandbox testing
    await verifyUserEmail(userData.username);

    console.log(`  ✓ Adding to group: ${userData.group}`);
    await addToUserGroup(user, userData.group);
    console.log(`  ✓ Added to ${userData.group}`);
  } catch (error: any) {
    if (
      error.name === "UsernameExistsException" ||
      error.name === "UsernameExistsError" ||
      error.message?.includes("already exists") ||
      error.message?.includes("User already exists")
    ) {
      console.log(`  ⚠ User ${userData.username} already exists`);

      // Ensure email is verified even for existing users
      await verifyUserEmail(userData.username);

      // Force-set the password so sign-in works even if prior creation was incomplete
      try {
        await cognitoClient.send(
          new AdminSetUserPasswordCommand({
            UserPoolId: userPoolId,
            Username: userData.username,
            Password: passwordFor(userData.username),
            Permanent: true,
          }),
        );
        console.log(`  ✓ Password set for ${userData.username}`);
      } catch (pwError: any) {
        console.warn(`  ⚠ Could not set password: ${pwError.message}`);
      }

      // Try to add to group in case that failed previously
      try {
        await addToUserGroup({ username: userData.username }, userData.group);
        console.log(`  ✓ Added to ${userData.group}`);
      } catch (groupError: any) {
        console.log(`  ⚠ Could not add to group (may already be member)`);
      }
    } else {
      console.error(`  ✗ Error creating ${userData.username}:`, error);
      throw error;
    }
  }
}

console.log("✅ Test users created/verified successfully");

// Explicitly sign in as instructor1 for data creation
console.log("\n🔐 Signing in as instructor1 for data creation...");

let instructor1OwnerSub: string;
let instructor1IdentityId: string;

try {
  await signInUser({
    username: TEST_USERS.instructor1.username,
    password: passwordFor(TEST_USERS.instructor1.username),
    signInFlow: "Password",
  });

  const session = await fetchAuthSession();
  instructor1OwnerSub = session.userSub!;
  instructor1IdentityId = session.identityId!;

  console.log(`✅ Authenticated as instructor1`);
  console.log(`   Sub: ${instructor1OwnerSub}`);
  console.log(`   Identity ID: ${instructor1IdentityId}`);
} catch (error: any) {
  console.error("\n❌ Failed to sign in as instructor1:", error.message);
  console.error("\nPossible issues:");
  console.error("1. Email verification failed (check Cognito permissions)");
  console.error("2. Password does not match");
  console.error("3. User pool configuration issue");
  throw error;
}

const instructor1SettingsResponse = await client.models.Settings.create({
  autoAnalyzeDocuments: true,
  documentAnalysisModel: "gpt-4o",
  documentAnalysisLlmExtractionOverride: null,
  editorTheme: "light",
  editorFontSize: 14,
  defaultAIModel: "gpt-4o",
  assistantVoice: "alloy",
  emailNotifications: true,
  language: "en",
  timezone: "America/New_York",
});
const instructor1Settings = unwrap(
  [instructor1SettingsResponse],
  "Instructor1 Settings",
)[0];
if (typeof instructor1Settings.owner !== "string" || !instructor1Settings.owner) {
  throw new Error("Instructor1 Settings is missing its resolved owner");
}

// ========================================================================
// SECTION 2: Create Vocabulary Words
// ========================================================================

console.log("\n📚 Creating vocabulary words...");

const wordsResponse = await Promise.all([
  client.models.Word.create({
    phrase: "こんにちは",
    pronunciation: "konnichiwa",
    definition: "Hello (daytime greeting)",
    audio: [
      `protected/${instructor1IdentityId}/files/cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3`,
    ],
    definitionAudio: [
      `protected/${instructor1IdentityId}/files/sound-design-elements-sfx-ps-022-302865.mp3`,
    ],
  }),
  client.models.Word.create({
    phrase: "ありがとう",
    pronunciation: "arigatou",
    definition: "Thank you",
    audio: [
      `protected/${instructor1IdentityId}/files/descent-whoosh-long-cinematic-sound-effect-405921.mp3`,
    ],
    definitionAudio: [
      `protected/${instructor1IdentityId}/files/cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3`,
    ],
  }),
  client.models.Word.create({
    phrase: "さようなら",
    pronunciation: "sayounara",
    definition: "Goodbye",
    audio: [
      `protected/${instructor1IdentityId}/files/sound-design-elements-sfx-ps-022-302865.mp3`,
    ],
  }),
  client.models.Word.create({
    phrase: "photosynthesis",
    pronunciation: "foh-toh-SIN-thuh-sis",
    definition:
      "The process by which plants use sunlight to convert carbon dioxide and water into glucose and oxygen",
    audio: [
      `protected/${instructor1IdentityId}/files/cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3`,
    ],
    definitionAudio: [
      `protected/${instructor1IdentityId}/files/descent-whoosh-long-cinematic-sound-effect-405921.mp3`,
    ],
  }),
  client.models.Word.create({
    phrase: "chloroplast",
    pronunciation: "KLOR-uh-plast",
    definition: "Organelle in plant cells where photosynthesis occurs",
    audio: [
      `protected/${instructor1IdentityId}/files/descent-whoosh-long-cinematic-sound-effect-405921.mp3`,
    ],
  }),
]);

const words = unwrap(wordsResponse, "Word");
console.log(`✅ Created ${words.length} vocabulary words`);

// ========================================================================
// SECTION 3: Create Questions
// ========================================================================
console.log("\n❓ Creating practice questions...");

const questionsResponse = await Promise.all([
  client.models.Question.create({
    prompt: 'What is the Japanese word for "hello"?',
    answer: "こんにちは (konnichiwa)",
    hint: "Used during daytime",
    choices: JSON.stringify([
      { choice: "こんにちは", correct: true },
      { choice: "おはよう", correct: false },
      { choice: "こんばんは", correct: false },
      { choice: "さようなら", correct: false },
    ]),
    difficulty: "beginner",
    audio: [
      `protected/${instructor1IdentityId}/files/cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3`,
    ],
    answerAudio: [
      `protected/${instructor1IdentityId}/files/sound-design-elements-sfx-ps-022-302865.mp3`,
    ],
    thumbnail: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
  }),
  client.models.Question.create({
    prompt: "What is the main product of photosynthesis?",
    answer: "Glucose (sugar) and oxygen",
    hint: "Plants produce this sugar for energy",
    difficulty: "intermediate",
    audio: [
      `protected/${instructor1IdentityId}/files/descent-whoosh-long-cinematic-sound-effect-405921.mp3`,
    ],
    thumbnail: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
  }),
  client.models.Question.create({
    prompt: "In which organelle does photosynthesis occur?",
    answer: "Chloroplast",
    hint: "Contains chlorophyll",
    choices: JSON.stringify([
      { choice: "Chloroplast", correct: true },
      { choice: "Mitochondria", correct: false },
      { choice: "Nucleus", correct: false },
      { choice: "Ribosome", correct: false },
    ]),
    difficulty: "intermediate",
    answerAudio: [
      `protected/${instructor1IdentityId}/files/cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3`,
    ],
    thumbnail: `protected/${instructor1IdentityId}/files/animals-photo.jpg`,
  }),
]);

const questions = unwrap(questionsResponse, "Question");
console.log(`✅ Created ${questions.length} practice questions`);

// ========================================================================
// SECTION 4: Create Units with Lexical Editor Content
// ========================================================================
console.log("\n📖 Creating curriculum units...");

// Sample Lexical editor JSON structure
const japaneseUnitContent = {
  root: {
    type: "root",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    children: [
      {
        type: "heading",
        version: 1,
        tag: "h1",
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "Japanese Greetings - Unit 1",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      {
        type: "paragraph",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "Learn basic Japanese greetings for daily conversation.",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      // A quiz block holds its options inline ({ id, answer, correct }), with
      // the question as the paragraph above it.
      {
        type: "paragraph",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "What does こんにちは mean?",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      {
        type: "quiz",
        version: 1,
        data: [
          { id: "jpn-greetings-quiz-1", answer: "Hello (daytime)", correct: true },
          { id: "jpn-greetings-quiz-2", answer: "Good morning", correct: false },
          { id: "jpn-greetings-quiz-3", answer: "Good evening", correct: false },
          { id: "jpn-greetings-quiz-4", answer: "Goodbye", correct: false },
        ],
      },
      // Word recall: the definition is shown and the student types, says or
      // writes the word. Seeded answers for it are GradeResponse items.
      japaneseVocabBlock([words[0].id, words[1].id, words[2].id]),
    ],
  },
};

const biologyUnitContent = {
  root: {
    type: "root",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    children: [
      {
        type: "heading",
        version: 1,
        tag: "h1",
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "Photosynthesis - Biology Unit",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      {
        type: "paragraph",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "Photosynthesis is the process by which plants convert light energy into chemical energy.",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      // Word recall over the unit's two biology words: the definition is shown
      // and the student types, says or writes the word. (An answer block lists
      // words; the old prompt/expectedAnswer shape rendered with no prompts.)
      {
        type: "answer",
        version: 1,
        id: "answer-1",
        wordIDs: [words[3].id, words[4].id],
        requestDefinition: false,
        allowedInput: ["text", "audio", "writing"],
        promptMethod: ["text"],
        responseBlockId: "biology-recall-1",
      },
    ],
  },
};

// AI-graded biology exercise content (uses custom-ai block)
const biologyAIExerciseContent = {
  root: {
    type: "root",
    version: 1,
    direction: null,
    format: "",
    indent: 0,
    children: [
      {
        type: "heading",
        version: 1,
        tag: "h1",
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "AI-Graded Biology Exercise",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      {
        type: "paragraph",
        version: 1,
        direction: null,
        format: "",
        indent: 0,
        children: [
          {
            type: "text",
            text: "Answer the following questions about photosynthesis. Your responses will be graded by AI based on scientific accuracy.",
            format: 0,
            detail: 0,
            mode: "normal",
            style: "",
            version: 1,
          },
        ],
      },
      biologyAIBlock([questions[1].id, questions[2].id]),
    ],
  },
};

const unitsResponse = await Promise.all([
  client.models.Unit.create({
    name: "Japanese Greetings",
    description: "Basic Japanese greetings and introductions for beginners",
    contentVersion: 1,
    publishedContentVersion: 1,
    identityId: instructor1IdentityId,
    status: "PUBLISHED",
    featuredImage: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    thumbnail: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
  }),
  client.models.Unit.create({
    name: "Photosynthesis",
    description:
      "Understanding how plants convert light energy into chemical energy",
    contentVersion: 1,
    publishedContentVersion: 1,
    identityId: instructor1IdentityId,
    status: "PUBLISHED",
    featuredImage: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
    thumbnail: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
  }),
  client.models.Unit.create({
    name: "Advanced Japanese Verbs",
    description: "Conjugation patterns for common Japanese verbs",
    identityId: instructor1IdentityId,
    status: "DRAFT",
    // The Japanese lessons share the pattern image; the animal photo had
    // nothing to do with verbs.
    featuredImage: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    thumbnail: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
  }),
  client.models.Unit.create({
    name: "AI Biology Exercise",
    description:
      "AI-graded exercise on photosynthesis concepts using text and audio input",
    contentVersion: 1,
    publishedContentVersion: 1,
    identityId: instructor1IdentityId,
    status: "PUBLISHED",
    featuredImage: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
    // Dashboard cards show the thumbnail: a photosynthesis exercise gets the
    // chloroplast diagram, not the animal photo.
    thumbnail: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
  }),
  // Published but not assigned to any class (see japaneseNumbersUnit.ts).
  client.models.Unit.create({
    ...JAPANESE_NUMBERS_UNIT,
    contentVersion: 1,
    publishedContentVersion: 1,
    identityId: instructor1IdentityId,
    status: "PUBLISHED",
    featuredImage: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    thumbnail: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
  }),
]);

const units = unwrap(unitsResponse, "Unit");
console.log("\nCreated Units:");
console.log(JSON.stringify(unitsResponse, null, 2));
console.log(`✅ Created ${units.length} units`);

// Upload unit content to S3 for published units
const unitContentMap: Record<number, string> = {
  0: JSON.stringify(japaneseUnitContent),
  1: JSON.stringify(biologyUnitContent),
  3: JSON.stringify(biologyAIExerciseContent),
  4: JSON.stringify(japaneseNumbersContent),
};

for (const [idx, content] of Object.entries(unitContentMap)) {
  const unit = units[Number(idx)];
  if (unit) {
    // Drafts are private to the owner; see src/utils/unitDraftPaths.ts
    const draftPath = unitDraftKey(instructor1IdentityId, unit.id);
    await Promise.all([
      uploadData({
        path: draftPath,
        data: content,
        options: { contentType: "application/json" },
      }).result,
      putPublishedUnit(unit.id, content),
    ]);
    console.log(`  📄 Uploaded content to S3 for unit: ${unit.name}`);
  }
}
console.log(`✅ Uploaded unit content to S3`);

// SEED_COLLAB_HISTORY=off skips the initial collaboration histories; the
// units still get their drafts and published content above.
const collabHistoryResults = process.env.SEED_COLLAB_HISTORY === "off"
  ? (console.log("\nSkipping collaboration history for Units (SEED_COLLAB_HISTORY=off)"), [])
  : (console.log("\nSeeding collaboration history for Units..."), await seedCollabUnitHistory(
    collabEnvironment,
    Object.entries(unitContentMap).map(([index, content]) => {
      const unit = units[Number(index)];
      if (!unit) {
        throw new Error(`Unit seed ${index} was not created`);
      }
      return { id: unit.id, content };
    }),
    collabObjectStore,
  ));
for (const result of collabHistoryResults) {
  console.log(
    `  Unit ${result.id}: collaboration history ${result.status}`,
  );
}

// Upload seed embeddings to S3 for units, words, and questions
// Path: private/{identityId}/embeddings/{modelName}/{modelId}.json
console.log("\n🧮 Uploading seed embeddings to S3...");

function makeFakeEmbedding(wordCount: number): object {
  // Generate a deterministic 384-dim fake vector for seed data
  const dims = 384;
  const embedding = Array.from(
    { length: dims },
    (_, i) => Math.sin(i * 0.1 + wordCount) * 0.5,
  );
  return {
    model: "Xenova/all-MiniLM-L6-v2",
    dimensions: dims,
    generatedAt: Date.now(),
    wordCount,
    pages: [{ page: 0, embedding, text: "Seed embedding placeholder" }],
  };
}

const embeddingUploads: Promise<any>[] = [];

// Unit embeddings
for (const unit of units) {
  const path = embeddingKey(instructor1IdentityId, "unit", unit.id);
  embeddingUploads.push(
    uploadData({
      path,
      data: JSON.stringify(makeFakeEmbedding(150)),
      options: { contentType: "application/json" },
    }).result,
  );
}

// Word embeddings
for (const word of words) {
  const path = embeddingKey(instructor1IdentityId, "word", word.id);
  embeddingUploads.push(
    uploadData({
      path,
      data: JSON.stringify(makeFakeEmbedding(1)),
      options: { contentType: "application/json" },
    }).result,
  );
}

// Question embeddings
for (const question of questions) {
  const path = embeddingKey(instructor1IdentityId, "question", question.id);
  embeddingUploads.push(
    uploadData({
      path,
      data: JSON.stringify(makeFakeEmbedding(20)),
      options: { contentType: "application/json" },
    }).result,
  );
}

await Promise.all(embeddingUploads);
console.log(
  `✅ Uploaded ${embeddingUploads.length} embeddings to S3 (${units.length} units, ${words.length} words, ${questions.length} questions)`,
);

// Update embedding metadata on the model records
const embeddingMeta = {
  model: "Xenova/all-MiniLM-L6-v2",
  dimensions: 384,
  version: Date.now(),
  wordCount: 1,
  pageCount: 1,
};

await Promise.all([
  ...units.map((u) =>
    client.models.Unit.update({
      id: u.id,
      embedding: embeddingMeta,
      _version: u._version,
    }),
  ),
  ...words.map((w) =>
    client.models.Word.update({
      id: w.id,
      embedding: { ...embeddingMeta, wordCount: 1 },
      _version: w._version,
    }),
  ),
  ...questions.map((q) =>
    client.models.Question.update({
      id: q.id,
      embedding: { ...embeddingMeta, wordCount: 20 },
      _version: q._version,
    }),
  ),
]);
console.log(`✅ Updated embedding metadata on model records`);

// ========================================================================
// SECTION 5: Create Join Tables (Unit-Word, Unit-Question)
// ========================================================================
console.log("\n🔗 Creating relationships...");

// Associate Japanese words with Japanese unit
await Promise.all([
  client.models.UnitWord.create({
    unitID: units[0].id,
    wordID: words[0].id,
  }),
  client.models.UnitWord.create({
    unitID: units[0].id,
    wordID: words[1].id,
  }),
  client.models.UnitWord.create({
    unitID: units[0].id,
    wordID: words[2].id,
  }),
]);

// Associate biology words with biology unit
await Promise.all([
  client.models.UnitWord.create({
    unitID: units[1].id,
    wordID: words[3].id,
  }),
  client.models.UnitWord.create({
    unitID: units[1].id,
    wordID: words[4].id,
  }),
]);

// Associate questions with units
await Promise.all([
  client.models.QuestionUnit.create({
    questionID: questions[0].id,
    unitID: units[0].id,
  }),
  client.models.QuestionUnit.create({
    questionID: questions[1].id,
    unitID: units[1].id,
  }),
  client.models.QuestionUnit.create({
    questionID: questions[2].id,
    unitID: units[1].id,
  }),
  // Associate biology questions with the AI Biology Exercise unit
  client.models.QuestionUnit.create({
    questionID: questions[1].id,
    unitID: units[3].id,
  }),
  client.models.QuestionUnit.create({
    questionID: questions[2].id,
    unitID: units[3].id,
  }),
]);

console.log("✅ Created unit-word and unit-question relationships");

// ========================================================================
// SECTION 6: Create Sections (Classes) with Dynamic Groups
// ========================================================================
console.log("\n🏫 Creating class sections...");

const seedDate = new Date();
const seedYear = seedDate.getUTCFullYear();
const seedMonth = seedDate.getUTCMonth();
const semesterStartMonth = Math.floor(seedMonth / 6) * 6;
const trimesterStartMonth = Math.floor(seedMonth / 4) * 4;
const quarterStartMonth = Math.floor(seedMonth / 3) * 3;
const defaultSectionLocation = {
  school: {
    name: "Homework Supply Demo School",
    address: "123 Learning Lane, Example City, CA 90000",
  },
  campus: "Main Campus",
  buildingName: "Learning Center",
};

// Section IDs are chosen up front so the section Cognito groups follow the
// app's naming, section-{sectionId}-instructors / -learners (groupManager,
// unitContext, leaderboardStream, section memory and squads all build group
// names from the section ID). Grade, SectionProgress, StudentMemory and Squad
// auth rules compare against these names.
// Sections refuse client-chosen IDs ("Unauthorized on [id]"), so create each
// one first and name its groups from the ID the backend assigns. The full
// details are written by the update below.
const sectionShells = await Promise.all([
  client.models.Section.create({ name: "Japanese 101 - Period 1" }),
  client.models.Section.create({ name: "Biology 101 - Period 3" }),
]);
const [jpn101SectionId, bio101SectionId] = sectionShells.map((response, index) => {
  const id = response.data?.id;
  if (!id) {
    throw new Error(`Section ${index} could not be created: ${JSON.stringify(response.errors)}`);
  }
  return id;
});
const JPN101_INSTRUCTORS = `section-${jpn101SectionId}-instructors`;
const JPN101_LEARNERS = `section-${jpn101SectionId}-learners`;
const BIO101_INSTRUCTORS = `section-${bio101SectionId}-instructors`;
const BIO101_LEARNERS = `section-${bio101SectionId}-learners`;

const sectionsResponse = await Promise.all([
  client.models.Section.update({
    id: jpn101SectionId,
    name: "Japanese 101 - Period 1",
    description: "Beginner Japanese for 9th grade",
    status: "PUBLISHED",
    code: "JPN101-P1",
    location: { ...defaultSectionLocation, roomNumber: "101" },
    timezone: "America/Los_Angeles",
    classSchedule: [
      { dayOfWeek: 1, startTime: "08:30", endTime: "09:20" },
      { dayOfWeek: 3, startTime: "08:30", endTime: "09:20" },
      { dayOfWeek: 5, startTime: "08:30", endTime: "09:20" },
    ],
    academicTerm: `${semesterStartMonth === 0 ? "Spring" : "Fall"} Semester ${seedYear}`,
    startDate: new Date(Date.UTC(seedYear, semesterStartMonth, 1))
      .toISOString()
      .slice(0, 10),
    endDate: new Date(Date.UTC(seedYear, semesterStartMonth + 6, 0))
      .toISOString()
      .slice(0, 10),
    acceptWorkOutsideSectionDates: null,
    // Demonstrates the grade-aggregation feature — student2's 3 attempts on
    // unit 0 (50/78/95) resolve to the MEDIAN (78), not the highest (95).
    gradeAggregationMethod: "MEDIAN",
    featuredImage: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    thumbnail: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    learner: JPN101_LEARNERS,
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
    gamificationConfig: {
      easterEggsEnabled: true,
      groupChallengesEnabled: true,
      squadsEnabled: true,
      skillTreesEnabled: true,
      streaksEnabled: true,
      collaborativePracticeEnabled: true,
      streakFreezesAllowed: 3,
      badgeConfigs: [
        { badgeType: "PERFECT_SCORE", enabled: true, thresholdOverride: null },
        { badgeType: "STREAK_7", enabled: true, thresholdOverride: null },
        { badgeType: "STREAK_30", enabled: true, thresholdOverride: null },
        {
          badgeType: "FIRST_SUBMISSION",
          enabled: true,
          thresholdOverride: null,
        },
        { badgeType: "SPEED_DEMON", enabled: true, thresholdOverride: 60 },
      ],
      customBadges: [
        {
          id: "custom-sakura-master",
          title: "Sakura Master",
          description: "Achieved excellence in Japanese culture lessons",
          icon: "🌸",
          shape: "hexagon",
          rarity: "rare",
          category: "Cultural",
          isAnti: false,
        },
      ],
    },
  }),
  client.models.Section.update({
    id: bio101SectionId,
    name: "Biology 101 - Period 3",
    description: "Introduction to Biology",
    status: "PUBLISHED",
    code: "BIO101-P3",
    location: {
      ...defaultSectionLocation,
      buildingName: "Science Building",
      roomNumber: "Lab 303",
    },
    timezone: "America/Los_Angeles",
    classSchedule: [
      { dayOfWeek: 2, startTime: "10:30", endTime: "11:45" },
      { dayOfWeek: 4, startTime: "10:30", endTime: "11:45" },
    ],
    academicTerm: `Trimester ${trimesterStartMonth / 4 + 1} ${seedYear}`,
    startDate: new Date(Date.UTC(seedYear, trimesterStartMonth, 1))
      .toISOString()
      .slice(0, 10),
    endDate: new Date(Date.UTC(seedYear, trimesterStartMonth + 4, 0))
      .toISOString()
      .slice(0, 10),
    acceptWorkOutsideSectionDates: false,
    featuredImage: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
    thumbnail: `protected/${instructor1IdentityId}/files/animals-photo.jpg`,
    learner: BIO101_LEARNERS,
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
    gamificationConfig: {
      easterEggsEnabled: true,
      groupChallengesEnabled: false,
      squadsEnabled: true,
      skillTreesEnabled: true,
      streaksEnabled: true,
      collaborativePracticeEnabled: false,
      streakFreezesAllowed: 2,
      badgeConfigs: [
        { badgeType: "PERFECT_SCORE", enabled: true, thresholdOverride: null },
        { badgeType: "STREAK_7", enabled: true, thresholdOverride: null },
        { badgeType: "COMPLETIONIST", enabled: true, thresholdOverride: null },
      ],
      customBadges: [],
    },
  }),
]);

const sections = unwrap(sectionsResponse, "Section");
console.log(`✅ Created ${sections.length} sections`);

// ── Create section Cognito groups and enroll students ────────────────────────
console.log("\n👥 Creating section Cognito groups and enrolling students...");

const sectionGroups = [
  JPN101_INSTRUCTORS,
  JPN101_LEARNERS,
  BIO101_INSTRUCTORS,
  BIO101_LEARNERS,
];

for (const groupName of sectionGroups) {
  try {
    await cognitoClient.send(
      new CreateGroupCommand({
        UserPoolId: userPoolId,
        GroupName: groupName,
      }),
    );
    console.log(`  ✓ Created group: ${groupName}`);
  } catch (err: any) {
    if (err.name === "GroupExistsException") {
      console.log(`  ℹ Group already exists: ${groupName}`);
    } else {
      console.warn(`  ⚠ Could not create group ${groupName}:`, err.message);
    }
  }
}

// Enroll instructor1 in instructor groups
for (const grp of [
  JPN101_INSTRUCTORS,
  BIO101_INSTRUCTORS,
]) {
  try {
    await addToSectionGroup(TEST_USERS.instructor1.username, grp);
    console.log(`  ✓ instructor1 → ${grp}`);
  } catch (e: any) {
    console.warn(`  ⚠ ${e.message}`);
  }
}

// Enroll students in learner groups
const learnerEnrollments: [string, string][] = [
  [TEST_USERS.student1.username, JPN101_LEARNERS],
  [TEST_USERS.student1.username, BIO101_LEARNERS],
  [TEST_USERS.student2.username, JPN101_LEARNERS],
  [TEST_USERS.student3.username, JPN101_LEARNERS],
  [TEST_USERS.student3.username, BIO101_LEARNERS],
  [TEST_USERS.student4.username, JPN101_LEARNERS],
];

for (const [username, groupName] of learnerEnrollments) {
  try {
    await addToSectionGroup(username, groupName);
    console.log(`  ✓ ${username} → ${groupName}`);
  } catch (e: any) {
    console.warn(`  ⚠ ${username} → ${groupName}: ${e.message}`);
  }
}

console.log("✅ Section Cognito groups set up");

// ========================================================================
// SECTION 7: Create Assignments
// ========================================================================
console.log("\n📋 Creating assignments...");

const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 7);

const assignmentsResponse = await Promise.all([
  // Japanese section - assignment 1: unit 0 (Greetings)
  client.models.Assignment.create({
    sectionID: sections[0].id,
    unitID: units[0].id,
    dueDate: tomorrow.toISOString(),
    status: "PUBLISHED",
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
  }),
  // Japanese section - assignment 2: unit 2 (a different unit for variety)
  client.models.Assignment.create({
    sectionID: sections[0].id,
    unitID: units[2].id,
    dueDate: new Date(Date.now() + 14 * 86400000).toISOString(),
    status: "PUBLISHED",
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
  }),
  // Biology section - assignment 1: unit 1 (Cell Biology)
  client.models.Assignment.create({
    sectionID: sections[1].id,
    unitID: units[1].id,
    dueDate: tomorrow.toISOString(),
    status: "PUBLISHED",
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
  }),
  // Biology section - assignment 2: unit 3 (a different unit for variety)
  client.models.Assignment.create({
    sectionID: sections[1].id,
    unitID: units[3].id,
    dueDate: new Date(Date.now() + 14 * 86400000).toISOString(),
    status: "PUBLISHED",
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
  }),
]);

const assignments = unwrap(assignmentsResponse, "Assignment");
console.log(`✅ Created ${assignments.length} assignments`);

// ========================================================================
// SECTION 8: Create Grade Submissions
// ========================================================================
console.log("\n📊 Creating grade submissions...");

// Sample grade data structure (JSON object keyed by block IDs)
const sampleGradeData = {
  "quiz-1": {
    complete: true,
    accuracy: 100,
    userAnswer: "Hello (daytime)",
    feedback: "Excellent! Perfect answer.",
  },
};

// Student answers as GradeResponse items: typed text, real recordings
// (test/mocks/student-responses) and handwriting synthesized from KanjiVG
// stroke paths. See ./studentResponses.ts. Each student's items and
// recordings are written while signed in as that student (owner auth and the
// private/{identityId}/ storage path both require it).
const responseAssetsDir = resolve(mocksDir, "student-responses");
const arigatouGlyphs = JSON.parse(
  await readFile(resolve(responseAssetsDir, "kanjivg-arigatou.json"), "utf8"),
).glyphs;
const vocabWords = words.slice(0, 3).map((w) => ({
  id: w.id,
  phrase: w.phrase ?? "",
  definition: w.definition ?? "",
}));
const answeredDaysAgo = (days: number) =>
  Date.now() - days * 24 * 60 * 60 * 1000;
const responseStarts = {
  student1Japanese: answeredDaysAgo(3),
  student1Biology: answeredDaysAgo(2),
  student2Japanese: answeredDaysAgo(6),
  student4Japanese: answeredDaysAgo(1),
};
const student1Vocab = japaneseVocabScenario(
  "strong",
  vocabWords,
  arigatouGlyphs,
  responseStarts.student1Japanese,
);
const student2Vocab = japaneseVocabScenario(
  "struggling",
  vocabWords,
  arigatouGlyphs,
  responseStarts.student2Japanese,
);
const student4Vocab = japaneseVocabScenario(
  "silent",
  vocabWords,
  arigatouGlyphs,
  responseStarts.student4Japanese,
);
const student1Biology = biologyAIScenario(
  [questions[1], questions[2]].map((q) => ({ id: q.id, prompt: q.prompt ?? "" })),
  responseStarts.student1Biology,
);
const responsesContext = async (): Promise<SeedResponsesContext> => {
  const { identityId } = await fetchAuthSession();
  if (!identityId) throw new Error("Signed-in student has no identity ID");
  return { uploadData, identityId, assetsDir: responseAssetsDir };
};
const gradeRef = (g: { id: string; unitID: string; sectionID?: string | null; instructorGroup?: string | null }) => ({
  id: g.id,
  unitID: g.unitID,
  sectionID: g.sectionID ?? null,
  instructorGroup: g.instructorGroup ?? null,
});
let seededResponseCount = 0;

// Students cannot write grades or answers: the gradeAction backend creates
// grades and stores verdicts only from signed server-side grading. So each
// student signs in only to upload their recordings (private/{identityId}/ is
// theirs alone), and an admin then writes the seeded grades and answers with
// the owner set to that student.
type SeedGradeInput = Record<string, unknown> & {
  id: string;
  owner: string;
  unitID: string;
  sectionID?: string | null;
  instructorGroup?: string | null;
};
const pendingGrades: SeedGradeInput[] = [];
const pendingResponses: Array<{
  grade: SeedGradeInput;
  blockKey: string;
  records: Awaited<ReturnType<typeof uploadScenarioResponses>>;
}> = [];
const signedInOwner = async (): Promise<string> => {
  const session = await fetchAuthSession();
  const sub = session.userSub;
  if (!sub) throw new Error("Signed-in student has no sub");
  const username =
    (session.tokens?.idToken?.payload?.["cognito:username"] as string | undefined) ?? sub;
  return `${sub}::${username}`;
};
const seedGrade = (owner: string, fields: Record<string, unknown>): SeedGradeInput => {
  const grade = { id: randomUUID(), owner, ...fields } as SeedGradeInput;
  pendingGrades.push(grade);
  return grade;
};
const queueResponses = async (
  ctx: SeedResponsesContext,
  grade: SeedGradeInput,
  scenario: { blockKey: string } & Parameters<typeof uploadScenarioResponses>[2],
  startedAt: number,
) => {
  pendingResponses.push({
    grade,
    blockKey: scenario.blockKey,
    records: await uploadScenarioResponses(ctx, grade.id, scenario, startedAt),
  });
};

await signOut();

// Sign in as student1 to create their grades
console.log("  Signing in as student1 to upload recordings...");
await signInUser({
  username: TEST_USERS.student1.username,
  password: passwordFor(TEST_USERS.student1.username),
  signInFlow: "Password",
});
const student1Session = await fetchAuthSession();
console.log(`  ✓ Signed in as student1 (sub: ${student1Session.userSub})`);
// Grades record the owner's identity ID: instructors' signed URLs for
// recordings are only issued under private/{identityId}/.
const student1Context = await responsesContext();
const student1GradeOwner = await signedInOwner();

const student1Grades = [
  // Student 1 - Japanese unit 0 (completed, 100%)
  seedGrade(student1GradeOwner, {
    unitID: units[0].id,
    sectionID: sections[0].id,
    percentComplete: 100,
    accuracy: 100,
    complete: true,
    engagedTimeMs: 240_000, // 4 min
    data: JSON.stringify({
      ...sampleGradeData,
      [VOCAB_BLOCK_KEY]: student1Vocab.blockData,
    }),
    instructorGroup: JPN101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student1Context.identityId,
  }),
  // Student 1 - Biology unit 1 (completed, 75%)
  seedGrade(student1GradeOwner, {
    unitID: units[1].id,
    sectionID: sections[1].id,
    percentComplete: 100,
    accuracy: 75,
    complete: true,
    engagedTimeMs: 360_000, // 6 min
    data: JSON.stringify({
      "answer-1": {
        complete: true,
        accuracy: 75,
        userAnswer: "Photosynthesis",
        feedback: "Mostly correct, review the light reaction.",
      },
    }),
    instructorGroup: BIO101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student1Context.identityId,
  }),
  // Student 1 - AI Biology exercise (completed, typed and spoken answers)
  seedGrade(student1GradeOwner, {
    unitID: units[3].id,
    sectionID: sections[1].id,
    percentComplete: 100,
    accuracy: 94,
    complete: true,
    engagedTimeMs: 420_000, // 7 min, including a recording that had to be redone
    data: JSON.stringify({ [AI_BLOCK_KEY]: student1Biology.blockData }),
    instructorGroup: BIO101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student1Context.identityId,
  }),
];
{
  const [japanese, , biology] = student1Grades;
  await queueResponses(student1Context, japanese, student1Vocab, responseStarts.student1Japanese);
  await queueResponses(student1Context, biology, student1Biology, responseStarts.student1Biology);
}

await signOut();

// Sign in as student2 to create their grades
console.log("  Signing in as student2 to upload recordings...");
await signInUser({
  username: TEST_USERS.student2.username,
  password: passwordFor(TEST_USERS.student2.username),
  signInFlow: "Password",
});
const student2Context = await responsesContext();
const student2GradeOwner = await signedInOwner();

const student2Grades = [
  // Student 2 - Japanese unit 0 — THREE attempts (demonstrates the
  // gradeAggregationMethod feature: MIN=50, MAX=95, AVG≈74, MEDIAN=78 all differ).
  // Japanese 101 is configured with gradeAggregationMethod: "MEDIAN" below, so
  // the gradebook/dashboard show 78 for this student+unit, not the highest (95).
  seedGrade(student2GradeOwner, {
    unitID: units[0].id,
    sectionID: sections[0].id,
    percentComplete: 100,
    accuracy: 50,
    complete: true,
    attempt: 1,
    engagedTimeMs: 280_000, // ~4.7 min
    data: JSON.stringify({
      "quiz-1": {
        complete: true,
        accuracy: 50,
        userAnswer: "Hi",
        feedback: "First attempt — review basic greetings.",
      },
      [VOCAB_BLOCK_KEY]: student2Vocab.blockData,
    }),
    instructorGroup: JPN101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student2Context.identityId,
  }),
  seedGrade(student2GradeOwner, {
    unitID: units[0].id,
    sectionID: sections[0].id,
    percentComplete: 100,
    accuracy: 78,
    complete: true,
    attempt: 2,
    engagedTimeMs: 300_000, // 5 min
    data: JSON.stringify({
      "quiz-1": {
        complete: true,
        accuracy: 78,
        userAnswer: "Hello",
        feedback: "Good, but work on pronunciation.",
      },
    }),
    instructorGroup: JPN101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student2Context.identityId,
  }),
  seedGrade(student2GradeOwner, {
    unitID: units[0].id,
    sectionID: sections[0].id,
    percentComplete: 100,
    accuracy: 95,
    complete: true,
    attempt: 3,
    engagedTimeMs: 210_000, // 3.5 min
    data: JSON.stringify({
      "quiz-1": {
        complete: true,
        accuracy: 95,
        userAnswer: "おはようございます (Good morning)",
        feedback: "Third attempt — excellent improvement!",
      },
    }),
    instructorGroup: JPN101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student2Context.identityId,
  }),
];
// First attempt: a misspelling, a drawing in the wrong stroke order, and a
// low-confidence spoken answer (see japaneseVocabScenario "struggling").
await queueResponses(
  student2Context,
  student2Grades[0],
  student2Vocab,
  responseStarts.student2Japanese,
);

await signOut();

// Sign in as student3 to create their grades
console.log("  Signing in as student3 to upload recordings...");
await signInUser({
  username: TEST_USERS.student3.username,
  password: passwordFor(TEST_USERS.student3.username),
  signInFlow: "Password",
});
const student3IdentityId = (await responsesContext()).identityId;
const student3GradeOwner = await signedInOwner();

const student3Grades = [
  // Student 3 - Japanese unit 0 (completed, 92%)
  seedGrade(student3GradeOwner, {
    unitID: units[0].id,
    sectionID: sections[0].id,
    percentComplete: 100,
    accuracy: 92,
    complete: true,
    engagedTimeMs: 180_000, // 3 min
    data: JSON.stringify({
      "quiz-1": {
        complete: true,
        accuracy: 92,
        userAnswer: "おはようございます (Good morning)",
        feedback: "Excellent use of formal greeting!",
      },
    }),
    instructorGroup: JPN101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student3IdentityId,
  }),
  // Student 3 - Biology unit 1 (completed, 88%)
  seedGrade(student3GradeOwner, {
    unitID: units[1].id,
    sectionID: sections[1].id,
    percentComplete: 100,
    accuracy: 88,
    complete: true,
    engagedTimeMs: 420_000, // 7 min
    data: JSON.stringify({
      "answer-1": {
        complete: true,
        accuracy: 88,
        userAnswer: "ATP is produced in the mitochondria",
        feedback: "Very good understanding of cellular respiration.",
      },
    }),
    instructorGroup: BIO101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student3IdentityId,
  }),
];

await signOut();

// Sign in as student4 to create their grades (at-risk student)
console.log("  Signing in as student4 to upload recordings...");
await signInUser({
  username: TEST_USERS.student4.username,
  password: passwordFor(TEST_USERS.student4.username),
  signInFlow: "Password",
});
const student4Context = await responsesContext();
const student4GradeOwner = await signedInOwner();

const student4Grades = [
  // Student 4 - Japanese unit 0 (completed, 52% — at-risk)
  seedGrade(student4GradeOwner, {
    unitID: units[0].id,
    sectionID: sections[0].id,
    percentComplete: 100,
    accuracy: 52,
    complete: true,
    engagedTimeMs: 600_000, // 10 min — struggled longer for a lower score
    data: JSON.stringify({
      "quiz-1": {
        complete: true,
        accuracy: 52,
        userAnswer: "Hello",
        feedback:
          "Review basic greetings and pronunciation. Consider extra practice.",
      },
      [VOCAB_BLOCK_KEY]: student4Vocab.blockData,
    }),
    instructorGroup: JPN101_INSTRUCTORS,
    instructor: "instructor1@example.com",
    identityId: student4Context.identityId,
  }),
];
// A misspelling and a recording with no speech in it (empty transcript).
await queueResponses(
  student4Context,
  student4Grades[0],
  student4Vocab,
  responseStarts.student4Japanese,
);

await signOut();

// An admin writes the seeded grades and answers, owned by each student.
console.log("  Signing in as admin to write grades and answers...");
await signInUser({
  username: TEST_USERS.admin.username,
  password: passwordFor(TEST_USERS.admin.username),
  signInFlow: "Password",
});
const gradesResponse = await Promise.all(
  pendingGrades.map((grade) => client.models.Grade.create(grade as any)),
);
// GradeResponse owners may only read, so the API has no `owner` input; put the
// items into the table with the developer's AWS credentials instead.
const gradeResponseTable = await findModelTable("GradeResponse");
const responseDocs = DynamoDBDocumentClient.from(dynamoClient, {
  marshallOptions: { removeUndefinedValues: true },
});
const putGradeResponse = async (item: Record<string, unknown>) => {
  const now = new Date().toISOString();
  await responseDocs.send(new PutCommand({
    TableName: gradeResponseTable,
    Item: { __typename: "GradeResponse", createdAt: now, updatedAt: now, ...item },
  }));
};
for (const { grade, blockKey, records } of pendingResponses) {
  seededResponseCount += await writeSeedResponses(
    client,
    { ...gradeRef(grade), owner: grade.owner },
    blockKey,
    records,
    putGradeResponse,
  );
}

await signOut();

// Sign back in as instructor1 for remaining seed data
console.log("  Signing back in as instructor1...");
await signInUser({
  username: TEST_USERS.instructor1.username,
  password: passwordFor(TEST_USERS.instructor1.username),
  signInFlow: "Password",
});

const grades = unwrap(gradesResponse, "Grade");
console.log(`✅ Created ${grades.length} grade submissions`);
console.log(
  `✅ Seeded ${seededResponseCount} student answers (GradeResponse) with recordings and handwriting`,
);

// ========================================================================
// ========================================================================
// SECTION 9: Create Sample Files (all supported document types + images)
// ========================================================================
console.log("\n📁 Creating file records and uploading to S3...");
console.log(
  "  (EventBridge will auto-trigger imageProcess, documentThumbnail, and documentAnalysis)",
);

/**
 * Regenerate a replayed analysis's embeddings locally with the same offline
 * model the embeddings Lambda uses (no API calls), store the vectors in S3 under
 * the new file's key, and return the File.embedding metadata. Returns undefined
 * when there is nothing to embed or the model is unavailable.
 */
let seedEmbedder: Promise<(text: string) => Promise<number[]>> | undefined;
async function regenerateEmbeddings(
  fileId: string,
  content: { vocabularyJSON?: unknown; summariesJSON?: unknown },
  identityId = instructor1IdentityId,
) {
  const items = buildEmbeddingItems(content);
  if (items.length === 0) return undefined;
  try {
    seedEmbedder ??= (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.allowLocalModels = false;
      const extractor: any = await pipeline("feature-extraction", EMBEDDING_MODEL, {
        dtype: "q8",
      });
      return async (text: string) => {
        const output = await extractor(text, { pooling: "mean", normalize: true });
        return Array.from(output.data as Float32Array).slice(0, EMBEDDING_DIMENSIONS);
      };
    })();
    const embedded = await embedItems(items, await seedEmbedder);
    if (embedded.length === 0) return undefined;
    await uploadData({
      path: embeddingObjectKey(identityId, fileId),
      data: JSON.stringify(buildEmbeddingFile(embedded)),
      options: { contentType: "application/json" },
    }).result;
    return buildEmbeddingInfo(embedded);
  } catch (error: any) {
    seedEmbedder = undefined;
    console.warn(`  ⚠ Could not regenerate embeddings for ${fileId}: ${error.message}`);
    return undefined;
  }
}

// Successful analyses are saved to test/fixtures/seed-analysis/ and replayed on
// later seeds, so unchanged files are not re-analyzed. SEED_ANALYSIS_MODE:
//   auto (default) replay a snapshot when the file is unchanged, else analyze live
//   live           always analyze and refresh the snapshots
//   off            do not analyze (no parsed content)
const analysisMode = resolveSeedAnalysisMode(process.env.SEED_ANALYSIS_MODE);
const analysisSnapshotDir = resolve(
  seedDir,
  "../../test/fixtures/seed-analysis",
);
console.log(`Seed analysis mode: ${analysisMode}`);

const pendingAnalysisCaptures: Array<{
  name: string;
  s3Path: string;
  sourceSha256: string;
}> = [];

/**
 * Helper: Create a File record and upload the actual file to S3.
 * The S3 upload triggers EventBridge rules which invoke the processing Lambdas.
 * Analyzable documents with a saved snapshot skip live analysis and get their
 * Document and ParsedContent recreated from it instead.
 */
async function seedFileWithUpload(opts: {
  name: string;
  localPath: string;
  mimeType: string;
  description: string;
  level?: "PUBLIC" | "PRIVATE" | "PROTECTED";
  duration?: number;
}) {
  const {
    name,
    localPath,
    mimeType,
    description,
    level = "PROTECTED" as const,
    duration,
  } = opts;
  const s3Path = `protected/${instructor1IdentityId}/files/${name}`;

  try {
    const fileBuffer =
      localPath === thothPdfName
        ? thothPdfBuffer
        : await readFile(resolve(mocksDir, localPath));
    const analyzable = isAnalyzableSeedFile(name);
    const sourceSha256 = sha256Hex(fileBuffer);
    const snapshot: AnalysisSnapshot | null =
      analyzable && analysisMode === "auto"
        ? await loadAnalysisSnapshot(analysisSnapshotDir, name, sourceSha256)
        : null;
    const skipAutoAnalysis = analyzable && (snapshot !== null || analysisMode === "off");

    // Create File record FIRST (so Lambda can find it when EventBridge triggers)
    const { data: fileRecord, errors } = await client.models.File.create({
      name,
      description,
      mimeType,
      level,
      path: s3Path,
      size: 0, // Will be updated after upload
      duration,
      owner: instructor1OwnerSub,
      identityId: instructor1IdentityId,
      ...(skipAutoAnalysis
        ? { settings: JSON.stringify({ skipAutoAnalysis: true }) }
        : {}),
    });

    if (errors || !fileRecord) {
      console.error(`  ✗ Failed to create File record for ${name}:`, errors);
      return null;
    }

    // Upload actual file to S3 (triggers EventBridge → processing Lambdas)
    try {
      await uploadData({
        path: s3Path,
        data: fileBuffer,
        options: { contentType: mimeType },
      }).result;

      let documentID: string | undefined;
      if (snapshot) {
        const documentResponse = await client.models.Document.create({
          filename: name,
          s3Key: s3Path,
          status: "completed",
          textExtractedAt: Date.now(),
          pageCount: snapshot.pageCount,
          fileSize: fileBuffer.length,
          mimeType,
          sourceFormat: snapshot.sourceFormat,
          uploadedAt: new Date().toISOString(),
          identityId: instructor1IdentityId,
          owner: instructor1OwnerSub,
        });
        documentID = unwrap([documentResponse], `Document for ${name}`)[0].id;
      }

      const embedding = snapshot
        ? await regenerateEmbeddings(fileRecord.id, snapshot)
        : undefined;

      // Update size now that we know it (pass _version for versioned data source)
      await client.models.File.update({
        id: fileRecord.id,
        size: fileBuffer.length,
        ...(documentID ? { documentID } : {}),
        ...(embedding ? { embedding } : {}),
        _version: (fileRecord as any)._version ?? 1,
      });

      if (snapshot && documentID) {
        await saveParsedContent(documentID, fileRecord.id, snapshot);
        console.log(`  ✓ ${name} (${mimeType}) → ${s3Path} [analysis and embeddings replayed from snapshot]`);
      } else {
        if (analyzable && !skipAutoAnalysis) {
          pendingAnalysisCaptures.push({ name, s3Path, sourceSha256 });
        }
        console.log(`  ✓ ${name} (${mimeType}) → ${s3Path}`);
      }
    } catch (uploadErr: any) {
      console.warn(
        `  ⚠ Upload failed for ${name}: ${uploadErr.message} (File record created without S3 file)`,
      );
    }

    return fileRecord;
  } catch (err: any) {
    console.warn(`  ⚠ seedFileWithUpload failed for ${name}: ${err.message}`);
    return null;
  }
}

/**
 * Wait for the live analyses started above and save each successful one as a
 * snapshot. Failed, partial or empty runs are not saved, so the next seed
 * retries them.
 */
async function captureAnalysisSnapshots() {
  if (pendingAnalysisCaptures.length === 0) return;
  const timeoutMinutes = Number(process.env.SEED_ANALYSIS_TIMEOUT_MINUTES ?? 60);
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
    throw new Error("SEED_ANALYSIS_TIMEOUT_MINUTES must be a positive number");
  }
  console.log(
    `\n💾 Waiting for ${pendingAnalysisCaptures.length} document analyses to save as snapshots...`,
  );
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  const pending = new Map(pendingAnalysisCaptures.map((c) => [c.s3Path, c]));
  let saved = 0;

  while (pending.size > 0 && Date.now() < deadline) {
    for (const capture of [...pending.values()]) {
      try {
        const document = await findFirstFilteredRecord(
          (nextToken) =>
            client.models.Document.list({
              filter: { s3Key: { eq: capture.s3Path } },
              limit: 5,
              nextToken,
            }),
          `Document ${capture.name}`,
        );
        if (
          document?.status === "failed" ||
          document?.status === "error" ||
          document?.status === "cancelled"
        ) {
          console.warn(
            `  ⚠ ${capture.name}: analysis ended with status ${document.status}; no snapshot saved`,
          );
          pending.delete(capture.s3Path);
          continue;
        }
        if (document?.status !== "completed") continue;

        const parsed = await loadParsedContent(document.id);
        if (!parsed) continue;

        const written = await saveAnalysisSnapshot(
          analysisSnapshotDir,
          capture.name,
          {
            sourceSha256: capture.sourceSha256,
            capturedAt: new Date().toISOString(),
            sourceFormat: document.sourceFormat ?? undefined,
            pageCount: document.pageCount ?? undefined,
            vocabularyJSON: [...(parsed.vocabularyJSON ?? [])],
            summariesJSON: [...(parsed.summariesJSON ?? [])],
            objectivesJSON: [...(parsed.objectivesJSON ?? [])],
            conceptsJSON: [...(parsed.conceptsJSON ?? [])],
            questionsJSON: [...(parsed.questionsJSON ?? [])],
            pendingMediaJSON:
              parsed.pendingMediaJSON.length > 0
                ? [...parsed.pendingMediaJSON]
                : undefined,
          },
        );
        console.log(
          written
            ? `  ✓ ${capture.name}: snapshot saved`
            : `  ⚠ ${capture.name}: analysis produced no content; no snapshot saved`,
        );
        if (written) saved += 1;
        pending.delete(capture.s3Path);
      } catch (error: any) {
        console.warn(`  ⚠ ${capture.name}: ${error.message}`);
      }
    }
    if (pending.size > 0) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 5000));
    }
  }

  for (const capture of pending.values()) {
    console.warn(`  ⚠ ${capture.name}: timed out waiting for analysis; no snapshot saved`);
  }
  console.log(
    `✅ Saved ${saved} of ${pendingAnalysisCaptures.length} analysis snapshots to ${analysisSnapshotDir}`,
  );
}

// Upload one of every supported document type
const seedFiles = await Promise.all([
  // === Images (triggers imageProcess Lambda → WebP variants) ===
  seedFileWithUpload({
    name: "chloroplast-diagram.jpg",
    localPath: "abstract-10055158_640.jpg",
    mimeType: "image/jpeg",
    description: "Labeled diagram of chloroplast structure",
  }),
  seedFileWithUpload({
    name: "animals-photo.jpg",
    localPath: "animals-10008941_1280.jpg",
    mimeType: "image/jpeg",
    description: "Animals in nature - biology reference photo",
  }),
  seedFileWithUpload({
    name: "pattern-texture.png",
    localPath: "pattern-9842070_640.png",
    mimeType: "image/png",
    description: "Pattern texture for visual examples",
  }),

  // === PDF (triggers imageProcess Lambda → thumbnail from page 1) ===
  seedFileWithUpload({
    name: "japanese-grammar-guide.pdf",
    localPath: "japanese-grammar-guide.pdf",
    mimeType: "application/pdf",
    description: "Complete Japanese grammar reference guide",
  }),
  seedFileWithUpload({
    name: "science-lesson-water-cycle.pdf",
    localPath: "science-lesson-water-cycle.pdf",
    mimeType: "application/pdf",
    description: "Earth science lesson on the water cycle",
  }),

  // === Word Documents (triggers documentThumbnail Lambda via LibreOffice) ===
  seedFileWithUpload({
    name: "biology-cell-structure.docx",
    localPath: "biology-cell-structure.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    description: "Biology lesson on cell structure and organelles",
  }),
  seedFileWithUpload({
    name: "science-lesson-water-cycle.docx",
    localPath: "science-lesson-water-cycle.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    description: "Water cycle lesson with diagrams",
  }),

  // === Plain Text (triggers documentThumbnail + documentAnalysis) ===
  seedFileWithUpload({
    name: "french-seasons-vocabulary.txt",
    localPath: "french-seasons-vocabulary.txt",
    mimeType: "text/plain",
    description: "French vocabulary list for seasons and weather",
  }),
  seedFileWithUpload({
    name: "spanish-ar-verbs.txt",
    localPath: "spanish-ar-verbs.txt",
    mimeType: "text/plain",
    description: "Spanish AR verb conjugation reference",
  }),
  seedFileWithUpload({
    name: "philosophy-presocratics.txt",
    localPath: "philosophy-presocratics.txt",
    mimeType: "text/plain",
    description: "Study notes on Pre-Socratic philosophers",
  }),

  // === Markdown (triggers documentThumbnail + documentAnalysis) ===
  seedFileWithUpload({
    name: "japanese-grammar-guide.md",
    localPath: "japanese-grammar-guide.md",
    mimeType: "text/markdown",
    description: "Japanese grammar guide in markdown format",
  }),
  seedFileWithUpload({
    name: "biology-cell-structure.md",
    localPath: "biology-cell-structure.md",
    mimeType: "text/markdown",
    description: "Biology cell structure notes in markdown",
  }),

  // === CSV (triggers documentThumbnail + documentAnalysis) ===
  seedFileWithUpload({
    name: "biology-vocabulary-list.csv",
    localPath: "biology-vocabulary-list.csv",
    mimeType: "text/csv",
    description: "Biology vocabulary terms with definitions",
  }),
  seedFileWithUpload({
    name: "spanish-verbs-vocabulary.csv",
    localPath: "spanish-verbs-vocabulary.csv",
    mimeType: "text/csv",
    description: "Spanish verb vocabulary spreadsheet",
  }),

  // === RTF (triggers documentThumbnail via LibreOffice) ===
  seedFileWithUpload({
    name: "philosophy-presocratics.rtf",
    localPath: "philosophy-presocratics.rtf",
    mimeType: "application/rtf",
    description: "Pre-Socratic philosophers study guide (Rich Text)",
  }),

  // === EPUB (triggers documentThumbnail + documentAnalysis) ===
  seedFileWithUpload({
    name: "water-cycle-guide.epub",
    localPath: "water-cycle-guide.epub",
    mimeType: "application/epub+zip",
    description: "Water Cycle student eBook guide",
  }),

  // === GIFT format (triggers documentThumbnail + documentAnalysis — edu LMS) ===
  seedFileWithUpload({
    name: "spanish-quiz.gift",
    localPath: "spanish-quiz.gift",
    mimeType: "text/x-gift",
    description: "Moodle GIFT format quiz - Spanish AR verb conjugation",
  }),

  // === QTI format (triggers documentThumbnail + documentAnalysis — edu LMS) ===
  seedFileWithUpload({
    name: "biology-cell-quiz.qti",
    localPath: "biology-cell-quiz.qti",
    mimeType: "application/x-qti+xml",
    description: "QTI assessment - Biology cell structure quiz",
  }),

  // === IMS Common Cartridge (triggers documentThumbnail + documentAnalysis — edu LMS) ===
  seedFileWithUpload({
    name: "japanese-grammar-course.imscc",
    localPath: "japanese-grammar-course.imscc",
    mimeType: "application/x-imscc+zip",
    description: "IMS Common Cartridge - Japanese grammar course package",
  }),

  // === SCORM package (triggers documentThumbnail + documentAnalysis — edu LMS) ===
  seedFileWithUpload({
    name: "biology-photosynthesis-scorm.zip",
    localPath: "biology-photosynthesis-scorm.zip",
    mimeType: "application/zip",
    description:
      "SCORM 1.2 package - Biology photosynthesis interactive lesson",
  }),

  // === Audio files (used by Word.audio, Question.audio, etc.) ===
  seedFileWithUpload({
    name: "cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3",
    localPath:
      "cinematic-designed-sci-fi-whoosh-transition-nexawave-228295.mp3",
    mimeType: "audio/mpeg",
    description: "Audio sample for vocabulary pronunciation",
    duration: 3,
  }),
  seedFileWithUpload({
    name: "descent-whoosh-long-cinematic-sound-effect-405921.mp3",
    localPath: "descent-whoosh-long-cinematic-sound-effect-405921.mp3",
    mimeType: "audio/mpeg",
    description: "Audio sample for definition pronunciation",
    duration: 5,
  }),
  seedFileWithUpload({
    name: "sound-design-elements-sfx-ps-022-302865.mp3",
    localPath: "sound-design-elements-sfx-ps-022-302865.mp3",
    mimeType: "audio/mpeg",
    description: "Audio sample for answer pronunciation",
    duration: 2,
  }),
  seedFileWithUpload({
    name: "sample-tone.wav",
    localPath: "sample-tone.wav",
    mimeType: "audio/wav",
    description: "WAV audio sample tone for testing audio playback",
    duration: 1,
  }),
  // The learner demo plays this through Chromium's fake microphone to record a
  // spoken answer, so it survives a teardown and never needs regenerating.
  // Regenerate with: node scripts/demos/generate-spoken-answer.mjs --force
  seedFileWithUpload({
    name: "biology-spoken-answer.wav",
    localPath: "biology-spoken-answer.wav",
    mimeType: "audio/wav",
    description:
      "Spoken answer about chloroplasts, used as the demo learner's recorded response",
    duration: 17,
  }),
]);

const files = seedFiles.filter((f) => f !== null && f !== undefined);
console.log(`✅ Created ${files.length} file records with S3 uploads`);

// Associate some files with units
const imageFiles = files.filter((f) => f!.mimeType?.startsWith("image/"));
const docFiles = files.filter(
  (f) =>
    !f!.mimeType?.startsWith("image/") && !f!.mimeType?.startsWith("audio/"),
);

const unitFileAssociations = [];
// Link images to biology unit
if (imageFiles[0] && units[1]) {
  unitFileAssociations.push(
    client.models.UnitFile.create({
      unitID: units[1].id,
      fileID: imageFiles[0]!.id,
    }),
  );
}
// Link Japanese grammar docs to Japanese unit
const jpnFile = files.find((f) => f!.name?.includes("japanese"));
if (jpnFile && units[0]) {
  unitFileAssociations.push(
    client.models.UnitFile.create({ unitID: units[0].id, fileID: jpnFile!.id }),
  );
}
// Link biology docs to biology unit
const bioFile = files.find((f) => f!.name?.includes("biology-cell"));
if (bioFile && units[1]) {
  unitFileAssociations.push(
    client.models.UnitFile.create({ unitID: units[1].id, fileID: bioFile!.id }),
  );
}

if (unitFileAssociations.length > 0) {
  await Promise.all(unitFileAssociations);
  console.log(
    `✅ Created ${unitFileAssociations.length} unit-file relationships`,
  );
}
// SECTION 10: Create Sample Documents for Analysis
// ========================================================================
console.log("\n📄 Creating document analysis records...");

// Upload actual PDF/doc files to S3 for the Document records so EventBridge triggers fire
const docS3Paths = {
  photosynthesis: `protected/${instructor1IdentityId}/documents/photosynthesis-notes.pdf`,
  japaneseGrammar: `protected/${instructor1IdentityId}/documents/japanese-grammar-guide.pdf`,
  waterCycle: `protected/${instructor1IdentityId}/documents/science-lesson-water-cycle.pdf`,
  biologyCell: `protected/${instructor1IdentityId}/documents/biology-cell-structure.docx`,
  frenchVocab: `protected/${instructor1IdentityId}/documents/french-seasons-vocabulary.txt`,
  spanishQuiz: `protected/${instructor1IdentityId}/documents/spanish-quiz.gift`,
  biologyQti: `protected/${instructor1IdentityId}/documents/biology-cell-quiz.qti`,
  japaneseCourse: `protected/${instructor1IdentityId}/documents/japanese-grammar-course.imscc`,
  scormPackage: `protected/${instructor1IdentityId}/documents/biology-photosynthesis-scorm.zip`,
};

// Upload actual files from test/mocks to S3
const docFileUploads = [
  {
    path: docS3Paths.photosynthesis,
    local: "science-lesson-water-cycle.pdf",
    mime: "application/pdf",
  },
  {
    path: docS3Paths.japaneseGrammar,
    local: "japanese-grammar-guide.pdf",
    mime: "application/pdf",
  },
  {
    path: docS3Paths.waterCycle,
    local: "science-lesson-water-cycle.pdf",
    mime: "application/pdf",
  },
  {
    path: docS3Paths.biologyCell,
    local: "biology-cell-structure.docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  {
    path: docS3Paths.frenchVocab,
    local: "french-seasons-vocabulary.txt",
    mime: "text/plain",
  },
  {
    path: docS3Paths.spanishQuiz,
    local: "spanish-quiz.gift",
    mime: "text/x-gift",
  },
  {
    path: docS3Paths.biologyQti,
    local: "biology-cell-quiz.qti",
    mime: "application/x-qti+xml",
  },
  {
    path: docS3Paths.japaneseCourse,
    local: "japanese-grammar-course.imscc",
    mime: "application/x-imscc+zip",
  },
  {
    path: docS3Paths.scormPackage,
    local: "biology-photosynthesis-scorm.zip",
    mime: "application/zip",
  },
];

const docFileSizes: Record<string, number> = {};
await Promise.all(
  docFileUploads.map(async ({ path, local, mime }) => {
    const fileBuffer = await readFile(resolve(mocksDir, local));
    docFileSizes[path] = fileBuffer.length;
    await uploadData({ path, data: fileBuffer, options: { contentType: mime } })
      .result;
    console.log(`  ↑ ${local} → ${path}`);
  }),
);
console.log(
  `  ✓ Uploaded ${docFileUploads.length} document files to S3 (EventBridge will trigger processing)`,
);

const documentsResponse = await Promise.all([
  // PDF - already analyzed (completed state)
  client.models.Document.create({
    filename: "photosynthesis-notes.pdf",
    s3Key: docS3Paths.photosynthesis,
    status: "completed",
    textExtractedAt: Date.now(),
    pageCount: 5,
    fileSize: docFileSizes[docS3Paths.photosynthesis] || 0,
    mimeType: "application/pdf",
    sourceFormat: "pdf",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create photosynthesis-notes.pdf:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // PDF - freshly uploaded (triggers analysis)
  client.models.Document.create({
    filename: "japanese-grammar-guide.pdf",
    s3Key: docS3Paths.japaneseGrammar,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.japaneseGrammar] || 0,
    mimeType: "application/pdf",
    sourceFormat: "pdf",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create japanese-grammar-guide.pdf:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // DOCX - Word document (triggers documentThumbnail + documentAnalysis)
  client.models.Document.create({
    filename: "biology-cell-structure.docx",
    s3Key: docS3Paths.biologyCell,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.biologyCell] || 0,
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sourceFormat: "docx",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create biology-cell-structure.docx:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // TXT - plain text (triggers documentAnalysis)
  client.models.Document.create({
    filename: "french-seasons-vocabulary.txt",
    s3Key: docS3Paths.frenchVocab,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.frenchVocab] || 0,
    mimeType: "text/plain",
    sourceFormat: "txt",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create french-seasons-vocabulary.txt:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // GIFT - Moodle quiz format (edu LMS)
  client.models.Document.create({
    filename: "spanish-quiz.gift",
    s3Key: docS3Paths.spanishQuiz,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.spanishQuiz] || 0,
    mimeType: "text/x-gift",
    sourceFormat: "gift",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create spanish-quiz.gift:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // QTI - assessment format (edu LMS)
  client.models.Document.create({
    filename: "biology-cell-quiz.qti",
    s3Key: docS3Paths.biologyQti,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.biologyQti] || 0,
    mimeType: "application/x-qti+xml",
    sourceFormat: "qti-2.1",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create biology-cell-quiz.qti:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // IMS Common Cartridge (edu LMS course package)
  client.models.Document.create({
    filename: "japanese-grammar-course.imscc",
    s3Key: docS3Paths.japaneseCourse,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.japaneseCourse] || 0,
    mimeType: "application/x-imscc+zip",
    sourceFormat: "imscc-1.3",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [JPN101_INSTRUCTORS, JPN101_LEARNERS],
    writableGroups: [JPN101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create japanese-grammar-course.imscc:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
  // SCORM package (edu LMS interactive content)
  client.models.Document.create({
    filename: "biology-photosynthesis-scorm.zip",
    s3Key: docS3Paths.scormPackage,
    status: "uploaded",
    pageCount: 0,
    fileSize: docFileSizes[docS3Paths.scormPackage] || 0,
    mimeType: "application/zip",
    sourceFormat: "scorm-1.2",
    uploadedAt: new Date().toISOString(),
    owner: instructor1OwnerSub,
    readableGroups: [BIO101_INSTRUCTORS, BIO101_LEARNERS],
    writableGroups: [BIO101_INSTRUCTORS],
  }).catch((err) => {
    console.error(
      "  ✗ Failed to create biology-photosynthesis-scorm.zip:",
      err.errors || err.message,
    );
    return { data: null, errors: err.errors };
  }),
]);

console.log(
  "Document responses:",
  JSON.stringify(
    documentsResponse.map((r) => ({
      hasData: !!r.data,
      hasErrors: !!r.errors,
      errors: r.errors,
    })),
    null,
    2,
  ),
);

const documents = documentsResponse
  .map((r) => r.data)
  .filter((d) => d !== null && d !== undefined);
console.log(`✅ Created ${documents.length} document records`);

// Upload extracted text to S3 for the completed document
if (documents[0]) {
  const extractedTextContent = `Photosynthesis is the process by which plants convert light energy into chemical energy stored in glucose. This process takes place primarily in the chloroplasts of plant cells, using the green pigment chlorophyll to capture light energy.

The overall equation for photosynthesis is:
6CO₂ + 6H₂O + light energy → C₆H₁₂O₆ + 6O₂

Key stages:
1. Light-dependent reactions occur in the thylakoid membranes
2. Light-independent reactions (Calvin cycle) occur in the stroma
3. Carbon fixation converts CO₂ into organic molecules

Chlorophyll absorbs red and blue light wavelengths while reflecting green light, which is why plants appear green to our eyes.`;

  const extractedTextPath = `protected/${instructor1IdentityId}/documents/${documents[0].id}/extracted-text.txt`;
  await uploadData({
    path: extractedTextPath,
    data: extractedTextContent,
    options: { contentType: "text/plain" },
  }).result;
  console.log(
    `  📄 Uploaded extracted text to S3 for: ${documents[0].filename}`,
  );
}

// ========================================================================
// SECTION 11: Create Parsed Content from Document Analysis
// ========================================================================
console.log("\n🔍 Creating parsed content...");

// Only create parsed content if we have documents
if (documents.length > 0 && documents[0]) {
  const parsedContentResponse = await client.models.ParsedContent.create({
    documentID: documents[0].id,
    vocabularyJSON: [
      {
        word: "photosynthesis",
        definition: "Process of converting light to chemical energy",
        context: "Plants use photosynthesis to make food",
        pages: [1],
      },
      {
        word: "chlorophyll",
        definition: "Green pigment in plants",
        context: "Chlorophyll captures light energy",
        pages: [2],
      },
    ] as any,
    summariesJSON: [
      {
        title: "Introduction to Photosynthesis",
        content: "Overview of the photosynthesis process",
        page_range: "1-2",
      },
    ] as any,
    questionsJSON: [
      {
        prompt: "What is photosynthesis?",
        answer:
          "The process by which plants convert light energy into chemical energy",
        hint: "Think about how plants make food",
        questionType: "short_answer",
      },
    ] as any,
    responseId: "chatcmpl-seed-12345",
    modelUsed: "gpt-4",
    tokensUsed: 1250,
    processingTime: 4500,
  });

  const parsedContent = parsedContentResponse.data;
  console.log("✅ Created parsed content with vocabulary and questions");
} else {
  console.log("⚠️ Skipping parsed content creation (no documents created)");
}

// ========================================================================
// SECTION: Global PlatformSettings (created before Thoth analysis)
// ========================================================================
// Document analysis reads its provider limits from PlatformSettings. Creating
// the singleton first keeps the live Thoth run from being throttled to the
// 5 requests/minute defaults. Override for your OpenAI tier if needed.
const analysisLimit = (name: string, fallback: number): number => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
};

console.log("\n🔐 Signing in as admin to create global PlatformSettings...");
await signOut();
await signInUser({
  username: TEST_USERS.admin.username,
  password: passwordFor(TEST_USERS.admin.username),
  signInFlow: "Password",
});

const gsResponse = await client.models.PlatformSettings.create({
  defaultSectionLocation,
  defaultAcceptWorkOutsideSectionDates: true,
  xpMultipliers: JSON.stringify({
    HOMEWORK_SUBMITTED: 1.0,
    ALL_BLOCKS_COMPLETED: 1.5,
    NAILED_IT: 2.0,
    STREAK_BONUS: 1.0,
    PRACTICE_SESSION: 1.0,
  }),
  dailyCap: 500,
  weeklyCap: 2000,
  levelThresholds: [
    { level: 1, xpRequired: 0, title: "Beginner" },
    { level: 2, xpRequired: 150, title: "Explorer" },
    { level: 3, xpRequired: 400, title: "Apprentice" },
    { level: 4, xpRequired: 800, title: "Scholar" },
    { level: 5, xpRequired: 1500, title: "Expert" },
    { level: 6, xpRequired: 3000, title: "Master" },
    { level: 7, xpRequired: 5000, title: "Grandmaster" },
  ],
  badgesEnabled: true,
  antiBadgesEnabled: false,
  streakFreezesAllowed: 2,
  leaderboardEnabled: true,
  leaderboardAnonymous: false,
  avatarUnlockConfig: JSON.stringify({
    unlocks: [
      { minLevel: 1, tier: "thumbs" },
      { minLevel: 2, tier: "initials" },
      { minLevel: 3, tier: "lorelei" },
      { minLevel: 4, tier: "notionists" },
      { minLevel: 5, tier: "openPeeps" },
      { minLevel: 6, tier: "adventurer" },
      { minLevel: 7, tier: "personas" },
    ],
    glowOnLevelUp: true,
  }),
  autoAnalyzeDocuments: true,
  documentAnalysisModel: "gpt-4o",
  documentAnalysisLlmExtractionEnabled: false,
  documentAnalysisOpenAiRequestsPerMinute: analysisLimit(
    "SEED_ANALYSIS_OPENAI_RPM",
    100,
  ),
  documentAnalysisOpenAiTokensPerMinute: analysisLimit(
    "SEED_ANALYSIS_OPENAI_TPM",
    1_000_000,
  ),
  documentAnalysisOpenAiMaxConcurrentRequests: analysisLimit(
    "SEED_ANALYSIS_OPENAI_CONCURRENCY",
    10,
  ),
  // Bot personas
  kaiEnabled: true,
  sageEnabled: true,
});

if (!gsResponse.data) {
  console.error(
    "  ✗ PlatformSettings creation failed:",
    JSON.stringify(gsResponse.errors, null, 2),
  );
} else {
  console.log(`✅ Created global PlatformSettings (id: ${gsResponse.data.id})`);
}

console.log("  Signing back in as instructor1...");
await signOut();
await signInUser({
  username: TEST_USERS.instructor1.username,
  password: passwordFor(TEST_USERS.instructor1.username),
  signInFlow: "Password",
});

const thothLlmSettings = thothSeedMode === "off"
  ? instructor1Settings
  : unwrap(
      [
        await client.models.Settings.update({
          id: instructor1Settings.id,
          _version: instructor1Settings._version,
          documentAnalysisLlmExtractionOverride: true,
        }),
      ],
      "Thoth LLM Settings",
    )[0];
if (typeof thothLlmSettings.owner !== "string" || !thothLlmSettings.owner) {
  throw new Error("Thoth LLM Settings is missing its resolved owner");
}

// ========================================================================
// SECTION 11b: Thoth correspondence deck
// ========================================================================

type ThothParsedContentSnapshot = Pick<
  Parameters<typeof client.models.ParsedContent.create>[0],
  | "vocabularyJSON"
  | "summariesJSON"
  | "objectivesJSON"
  | "conceptsJSON"
  | "questionsJSON"
  | "pendingMediaJSON"
>;

type ThothSeedFixture = {
  fileId: string;
  documentId: string;
  parsedContentId: string;
  nlp: {
    fileId: string;
    documentId: string;
    parsedContentId: string;
    extractionReport: string;
  };
  sectionId: string;
  units: Record<string, string>;
  wordIdsByTerm: Record<string, string>;
  questionIdsByCardField: Record<string, string>;
  callResponse: { audioManifest: string };
  extractionReport: string;
};

let thothSeedFixture: ThothSeedFixture | null = null;

if (thothSeedMode !== "off") {
  console.log("\n🃏 Seeding Thoth correspondence deck...");
  const thothPath = `protected/${instructor1IdentityId}/files/thoth-correspondence-deck.pdf`;
  const thothFileResponse = await client.models.File.create({
    name: thothPdfName,
    description: "Thoth correspondence deck source PDF",
    mimeType: "application/pdf",
    level: "PROTECTED",
    path: thothPath,
    size: thothPdfBuffer.length,
    owner: thothLlmSettings.owner,
    identityId: instructor1IdentityId,
    settings: JSON.stringify({
      analysisProfile: "exhaustive",
      skipAutoAnalysis: thothSeedMode === "snapshot",
    }),
  });
  const thothFile = unwrap([thothFileResponse], "Thoth File")[0];

  let thothDocumentID: string;
  let thothParsedContentID: string;
  let parsedSnapshot: ThothParsedContentSnapshot;
  // Captures are saved before scoring; only passing output becomes validated.
  let thothSnapshotToSave: string | null = null;
  const analysisTimeoutMinutes = Number(
    process.env.THOTH_ANALYSIS_TIMEOUT_MINUTES ?? 60,
  );
  if (!Number.isFinite(analysisTimeoutMinutes) || analysisTimeoutMinutes <= 0) {
    throw new Error("THOTH_ANALYSIS_TIMEOUT_MINUTES must be a positive number");
  }
  const deadline = Date.now() + analysisTimeoutMinutes * 60 * 1000;

  if (thothSeedMode === "snapshot") {
    if (thothSnapshotText === null) {
      throw new Error("Thoth snapshot mode selected without a snapshot file");
    }
    const snapshotFile = JSON.parse(thothSnapshotText) as
      ThothParsedContentSnapshot & { sourceSha256?: unknown };
    if (snapshotFile.sourceSha256 !== expectedThothPdfSha256) {
      throw new Error(
        "Thoth parsed-content snapshot source hash does not match the PDF",
      );
    }
    const snapshot: ThothParsedContentSnapshot = {
      vocabularyJSON: snapshotFile.vocabularyJSON,
      summariesJSON: snapshotFile.summariesJSON,
      objectivesJSON: snapshotFile.objectivesJSON,
      conceptsJSON: snapshotFile.conceptsJSON,
      questionsJSON: snapshotFile.questionsJSON,
      pendingMediaJSON: snapshotFile.pendingMediaJSON,
    };

    const documentResponse = await client.models.Document.create({
      filename: thothPdfName,
      s3Key: thothPath,
      status: "completed",
      fileSize: thothPdfBuffer.length,
      mimeType: "application/pdf",
      sourceFormat: "pdf",
      identityId: instructor1IdentityId,
      owner: instructor1OwnerSub,
    });
    const thothDocument = unwrap(
      [documentResponse],
      "Thoth Document",
    )[0];
    thothDocumentID = thothDocument.id;

    const thothEmbedding = await regenerateEmbeddings(thothFile.id, snapshot);
    const linkedFileResponse = await client.models.File.update({
      id: thothFile.id,
      documentID: thothDocument.id,
      ...(thothEmbedding ? { embedding: thothEmbedding } : {}),
      _version: thothFile._version,
    });
    unwrap([linkedFileResponse], "Thoth File link");

    await uploadData({
      path: thothPath,
      data: thothPdfBuffer,
      options: { contentType: "application/pdf" },
    }).result;

    parsedSnapshot = snapshot;
    await saveParsedContent(thothDocument.id, thothFile.id, parsedSnapshot);
    thothParsedContentID = parsedContentChunkId(thothDocument.id, 0);
  } else {
    await uploadData({
      path: thothPath,
      data: thothPdfBuffer,
      options: { contentType: "application/pdf" },
    }).result;

    let completedDocumentID: string | null = null;
    let completedParsedContentID: string | null = null;
    let completedParsedSnapshot: ThothParsedContentSnapshot | null = null;
    let lastAnalysisProgress: unknown = null;
    let lastLoggedProgress = "";
    while (Date.now() < deadline) {
      const document = await findFirstFilteredRecord(
        (nextToken) => client.models.Document.list({
          filter: { s3Key: { eq: thothPath } },
          limit: 5,
          nextToken,
        }),
        "Thoth Document",
      );
      if (document) {
        const metadata =
          typeof document.metadata === "string"
            ? JSON.parse(document.metadata || "{}")
            : document.metadata ?? {};
        lastAnalysisProgress =
          metadata.analysis ?? document.resumeState ?? null;
        const progressText = JSON.stringify(lastAnalysisProgress);
        if (progressText !== lastLoggedProgress) {
          console.log("[Thoth] Document analysis progress:", lastAnalysisProgress);
          lastLoggedProgress = progressText;
        }
      }
      if (
        document?.status === "failed" ||
        document?.status === "error" ||
        document?.status === "cancelled"
      ) {
        throw new Error(
          `Thoth document analysis ended with status ${document.status}`,
        );
      }
      if (document?.status === "completed") {
        const parsed = await loadParsedContent(document.id);
        if (parsed) {
          completedDocumentID = document.id;
          completedParsedContentID = parsed.id;
          completedParsedSnapshot = {
            vocabularyJSON: parsed.vocabularyJSON,
            summariesJSON: parsed.summariesJSON,
            objectivesJSON: parsed.objectivesJSON,
            conceptsJSON: parsed.conceptsJSON,
            questionsJSON: parsed.questionsJSON,
            pendingMediaJSON: parsed.pendingMediaJSON,
          } as ThothParsedContentSnapshot;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }

    if (
      !completedDocumentID ||
      !completedParsedContentID ||
      !completedParsedSnapshot
    ) {
      throw new Error(
        `Timed out waiting for Thoth analysis; last progress: ${JSON.stringify(lastAnalysisProgress)}`,
      );
    }
    thothDocumentID = completedDocumentID;
    thothParsedContentID = completedParsedContentID;
    parsedSnapshot = completedParsedSnapshot;
    thothSnapshotToSave = JSON.stringify(
      { sourceSha256: expectedThothPdfSha256, ...parsedSnapshot },
      null,
      2,
    );
    const capturePath = await saveExtractionRun(
      thothRunsDir,
      expectedThothPdfSha256,
      parsedSnapshot,
    );
    console.log(`Thoth extraction captured before scoring: ${capturePath}`);
  }

  const extractionReport: ExtractionReport = scoreExtraction(thothGroundTruth, {
    questions: (parsedSnapshot.questionsJSON ?? [])
      .filter((question) => question != null)
      .map((question) => ({
        prompt: question.prompt ?? undefined,
        answer: question.answer ?? undefined,
        subject: question.subject ?? undefined,
        field: question.field ?? undefined,
        sourceText: question.sourceText ?? undefined,
        page: firstEntryPage(question.pages),
      })),
    words: (parsedSnapshot.vocabularyJSON ?? [])
      .filter((word) => word != null)
      .map((word) => ({
        word: word.word,
        definition: word.definition ?? undefined,
        page: firstEntryPage(word.pages),
      })),
  });
  const contentScore = scoreExtractionByContent(thothGroundTruth, {
    questions: (parsedSnapshot.questionsJSON ?? [])
      .filter((question) => question != null)
      .map((question) => ({
        prompt: question.prompt ?? undefined,
        answer: question.answer ?? undefined,
        subject: question.subject ?? undefined,
        field: question.field ?? undefined,
        sourceText: question.sourceText ?? undefined,
        page: firstEntryPage(question.pages),
        pages: (question.pages ?? []).filter((page): page is number => page != null),
      })),
    words: [],
  });
  console.log(
    `[Thoth] Content recall (diagnostic, not gated): anchored=${contentScore.anchoredRecall.toFixed(3)} answered=${contentScore.answeredRecall.toFixed(3)} sourced=${contentScore.sourcedRecall.toFixed(3)}`,
    contentScore.counts,
  );
  const extractionReportPath = resolve(
    seedDir,
    "../../test/integration/thoth/extraction-report.json",
  );
  await writeFile(
    extractionReportPath,
    JSON.stringify(extractionReport, null, 2),
  );
  const gatePassed =
    extractionReport.vocabRecall === 1 &&
    extractionReport.factRecall === 1 &&
    extractionReport.pageCoverage.missing.every((page) => page === 2);
  if (!gatePassed) {
    const gateFailure = `Thoth extraction gate failed: vocabRecall=${extractionReport.vocabRecall}, factRecall=${extractionReport.factRecall}, missingPages=${JSON.stringify(extractionReport.pageCoverage.missing)}`;
    if (process.env.SEED_THOTH_ALLOW_PARTIAL !== "1") {
      throw new Error(`${gateFailure}. Set SEED_THOTH_ALLOW_PARTIAL=1 to continue.`);
    }
    console.warn(`${gateFailure}; continuing because SEED_THOTH_ALLOW_PARTIAL=1`);
  }
  if (thothSnapshotToSave !== null && gatePassed) {
    await writeFile(thothSnapshotPath, thothSnapshotToSave);
    console.log(`💾 Thoth snapshot saved to ${thothSnapshotPath}`);
  }

  const thothNlpBuffer = Buffer.from(
    `${thothNlpExercise.lines.join("\n")}\n`,
    "utf8",
  );
  const thothNlpSourceSha256 = sha256Hex(thothNlpBuffer);
  const thothNlpSnapshot = thothSeedMode === "snapshot"
    ? await loadAnalysisSnapshot(
        analysisSnapshotDir,
        thothNlpExercise.filename,
        thothNlpSourceSha256,
      )
    : null;
  if (thothSeedMode === "snapshot" && thothNlpSnapshot === null) {
    console.log("No Thoth NLP exercise snapshot found; running the NLP-only exercise live");
  }

  console.log("\n🧪 Seeding the Thoth NLP-only extraction exercise...");
  await signOut();
  await signInUser({
    username: TEST_USERS.instructor2.username,
    password: passwordFor(TEST_USERS.instructor2.username),
    signInFlow: "Password",
  });
  const thothNlpSession = await fetchAuthSession();
  if (typeof thothNlpSession.identityId !== "string" || !thothNlpSession.identityId) {
    throw new Error("Instructor2 session is missing its identity ID");
  }
  const thothNlpIdentityId = thothNlpSession.identityId;
  const thothNlpSettingsResponse = await client.models.Settings.create({
    autoAnalyzeDocuments: true,
    documentAnalysisModel: "gpt-4o",
    documentAnalysisLlmExtractionOverride: false,
    editorTheme: "light",
    editorFontSize: 14,
    defaultAIModel: "gpt-4o",
    assistantVoice: "alloy",
    emailNotifications: true,
    language: "en",
    timezone: "America/New_York",
    identityId: thothNlpIdentityId,
  });
  const thothNlpSettings = unwrap(
    [thothNlpSettingsResponse],
    "Thoth NLP Settings",
  )[0];
  if (typeof thothNlpSettings.owner !== "string" || !thothNlpSettings.owner) {
    throw new Error("Thoth NLP Settings is missing its resolved owner");
  }

  const thothNlpPath = `protected/${thothNlpIdentityId}/files/${thothNlpExercise.filename.toLowerCase()}`;
  const thothNlpFileResponse = await client.models.File.create({
    name: thothNlpExercise.filename,
    description: "Structured Thoth source for NLP-only extraction testing",
    mimeType: "text/plain",
    level: "PROTECTED",
    path: thothNlpPath,
    size: thothNlpBuffer.length,
    owner: thothNlpSettings.owner,
    identityId: thothNlpIdentityId,
    settings: JSON.stringify({
      analysisProfile: "exhaustive",
      ...(thothNlpSnapshot ? { skipAutoAnalysis: true } : {}),
    }),
  });
  const thothNlpFile = unwrap(
    [thothNlpFileResponse],
    "Thoth NLP File",
  )[0];

  let thothNlpDocumentID: string;
  let thothNlpParsedContentID: string;
  let thothNlpParsedSnapshot: ThothParsedContentSnapshot;
  if (thothNlpSnapshot) {
    thothNlpParsedSnapshot = {
      vocabularyJSON: thothNlpSnapshot.vocabularyJSON,
      summariesJSON: thothNlpSnapshot.summariesJSON,
      objectivesJSON: thothNlpSnapshot.objectivesJSON,
      conceptsJSON: thothNlpSnapshot.conceptsJSON,
      questionsJSON: thothNlpSnapshot.questionsJSON,
      pendingMediaJSON: thothNlpSnapshot.pendingMediaJSON,
    } as ThothParsedContentSnapshot;
    const thothNlpDocumentResponse = await client.models.Document.create({
      filename: thothNlpExercise.filename,
      s3Key: thothNlpPath,
      status: "completed",
      textExtractedAt: Date.now(),
      pageCount: thothNlpSnapshot.pageCount,
      fileSize: thothNlpBuffer.length,
      mimeType: "text/plain",
      sourceFormat: thothNlpSnapshot.sourceFormat ?? "txt",
      identityId: thothNlpIdentityId,
      owner: thothNlpSettings.owner,
    });
    const thothNlpDocument = unwrap(
      [thothNlpDocumentResponse],
      "Thoth NLP Document",
    )[0];
    thothNlpDocumentID = thothNlpDocument.id;
    const thothNlpEmbedding = await regenerateEmbeddings(
      thothNlpFile.id,
      thothNlpParsedSnapshot,
      thothNlpIdentityId,
    );
    unwrap(
      [
        await client.models.File.update({
          id: thothNlpFile.id,
          documentID: thothNlpDocument.id,
          ...(thothNlpEmbedding ? { embedding: thothNlpEmbedding } : {}),
          _version: thothNlpFile._version,
        }),
      ],
      "Thoth NLP File link",
    );
    await uploadData({
      path: thothNlpPath,
      data: thothNlpBuffer,
      options: { contentType: "text/plain" },
    }).result;
    await saveParsedContent(
      thothNlpDocument.id,
      thothNlpFile.id,
      thothNlpParsedSnapshot,
    );
    thothNlpParsedContentID = parsedContentChunkId(thothNlpDocument.id, 0);
  } else {
    await uploadData({
      path: thothNlpPath,
      data: thothNlpBuffer,
      options: { contentType: "text/plain" },
    }).result;

    const nlpDeadline = Date.now() + analysisTimeoutMinutes * 60 * 1000;
    let completedNlpDocumentID: string | null = null;
    let completedNlpParsedContentID: string | null = null;
    let completedNlpSnapshot: ThothParsedContentSnapshot | null = null;
    let lastNlpStatus: unknown = null;
    while (Date.now() < nlpDeadline) {
      const document = await findFirstFilteredRecord(
        (nextToken) => client.models.Document.list({
          filter: { s3Key: { eq: thothNlpPath } },
          limit: 5,
          nextToken,
        }),
        "Thoth NLP Document",
      );
      if (document) {
        lastNlpStatus = document.status;
        if (
          document.status === "failed" ||
          document.status === "error" ||
          document.status === "cancelled"
        ) {
          throw new Error(
            `Thoth NLP analysis ended with status ${document.status}`,
          );
        }
        if (document.status === "completed") {
          const parsed = await loadParsedContent(document.id);
          if (parsed) {
            completedNlpDocumentID = document.id;
            completedNlpParsedContentID = parsed.id;
            completedNlpSnapshot = {
              vocabularyJSON: parsed.vocabularyJSON,
              summariesJSON: parsed.summariesJSON,
              objectivesJSON: parsed.objectivesJSON,
              conceptsJSON: parsed.conceptsJSON,
              questionsJSON: parsed.questionsJSON,
              pendingMediaJSON: parsed.pendingMediaJSON,
            } as ThothParsedContentSnapshot;
            break;
          }
        }
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 5000));
    }
    if (
      !completedNlpDocumentID ||
      !completedNlpParsedContentID ||
      !completedNlpSnapshot
    ) {
      throw new Error(
        `Timed out waiting for Thoth NLP analysis; last status: ${JSON.stringify(lastNlpStatus)}`,
      );
    }
    thothNlpDocumentID = completedNlpDocumentID;
    thothNlpParsedContentID = completedNlpParsedContentID;
    thothNlpParsedSnapshot = completedNlpSnapshot;
  }

  const nlpGroundTruth = buildThothNlpGroundTruth(
    thothNlpExercise,
    thothNlpSourceSha256,
  );
  const nlpExtractionReport = scoreExtraction(nlpGroundTruth, {
    questions: (thothNlpParsedSnapshot.questionsJSON ?? [])
      .filter((question) => question != null)
      .map((question) => ({
        prompt: question.prompt ?? undefined,
        answer: question.answer ?? undefined,
        subject: question.subject ?? undefined,
        field: question.field ?? undefined,
        sourceText: question.sourceText ?? undefined,
        page: firstEntryPage(question.pages),
      })),
    words: (thothNlpParsedSnapshot.vocabularyJSON ?? [])
      .filter((word) => word != null)
      .map((word) => ({
        word: word.word,
        definition: word.definition ?? undefined,
        page: firstEntryPage(word.pages),
      })),
  });
  const expectedDefinitionMatches = thothNlpExercise.vocabulary.filter(
    (expected) =>
      thothNlpParsedSnapshot.vocabularyJSON?.some(
        (word) =>
          word?.word === expected.term &&
          word?.definition === expected.definition,
      ),
  );
  const definitionRecall =
    thothNlpExercise.vocabulary.length === 0
      ? 1
      : expectedDefinitionMatches.length / thothNlpExercise.vocabulary.length;
  const nlpReport = {
    extractionMode: "nlp-only",
    ...nlpExtractionReport,
    vocabularyDefinitionRecall: definitionRecall,
    missingVocabularyDefinitions: thothNlpExercise.vocabulary
      .filter(
        (expected) =>
          !expectedDefinitionMatches.some(
            (match) => match.term === expected.term,
          ),
      )
      .map(({ term }) => term),
  };
  const nlpExtractionReportPath = resolve(
    seedDir,
    "../../test/integration/thoth/nlp-extraction-report.json",
  );
  await writeFile(
    nlpExtractionReportPath,
    JSON.stringify(nlpReport, null, 2),
  );
  const nlpGatePassed =
    nlpReport.factRecall === 1 &&
    nlpReport.vocabRecall === 1 &&
    nlpReport.pageCoverage.missing.length === 0 &&
    nlpReport.vocabularyDefinitionRecall === 1;
  if (!nlpGatePassed) {
    const gateFailure =
      `Thoth NLP extraction gate failed: factRecall=${nlpReport.factRecall}, ` +
      `vocabRecall=${nlpReport.vocabRecall}, ` +
      `definitionRecall=${nlpReport.vocabularyDefinitionRecall}, ` +
      `missingPages=${JSON.stringify(nlpReport.pageCoverage.missing)}`;
    if (process.env.SEED_THOTH_ALLOW_PARTIAL !== "1") {
      throw new Error(`${gateFailure}. Set SEED_THOTH_ALLOW_PARTIAL=1 to continue.`);
    }
    console.warn(`${gateFailure}; continuing because SEED_THOTH_ALLOW_PARTIAL=1`);
  }
  if (!thothNlpSnapshot && nlpGatePassed) {
    const nlpPendingMedia = thothNlpParsedSnapshot.pendingMediaJSON;
    const saved = await saveAnalysisSnapshot(
      analysisSnapshotDir,
      thothNlpExercise.filename,
      {
        sourceSha256: thothNlpSourceSha256,
        capturedAt: new Date().toISOString(),
        sourceFormat: "txt",
        pageCount: 1,
        vocabularyJSON: [...(thothNlpParsedSnapshot.vocabularyJSON ?? [])],
        summariesJSON: [...(thothNlpParsedSnapshot.summariesJSON ?? [])],
        objectivesJSON: [...(thothNlpParsedSnapshot.objectivesJSON ?? [])],
        conceptsJSON: [...(thothNlpParsedSnapshot.conceptsJSON ?? [])],
        questionsJSON: [...(thothNlpParsedSnapshot.questionsJSON ?? [])],
        pendingMediaJSON:
          nlpPendingMedia && nlpPendingMedia.length > 0
            ? [...nlpPendingMedia]
            : undefined,
      },
    );
    if (saved) {
      console.log("💾 Thoth NLP exercise snapshot saved");
    } else {
      console.warn("Thoth NLP exercise produced no snapshot-worthy content");
    }
  }
  const thothNlpSeedFixture = {
    fileId: thothNlpFile.id,
    documentId: thothNlpDocumentID,
    parsedContentId: thothNlpParsedContentID,
    extractionReport: "test/integration/thoth/nlp-extraction-report.json",
  };
  console.log(
    `✅ Thoth NLP exercise seeded using ${thothNlpSnapshot ? "snapshot" : "live analysis"}`,
  );
  await signOut();
  await signInUser({
    username: TEST_USERS.instructor1.username,
    password: passwordFor(TEST_USERS.instructor1.username),
    signInFlow: "Password",
  });

  async function createThothRecords<T, R>(
    records: T[],
    label: string,
    create: (record: T) => Promise<{ data: R | null; errors?: unknown[] }>,
  ): Promise<R[]> {
    const created: R[] = [];
    for (let index = 0; index < records.length; index += 25) {
      const results = await Promise.all(
        records.slice(index, index + 25).map(create),
      );
      created.push(...unwrap(results, label));
    }
    return created;
  }

  const thothWords = await createThothRecords(
    thothGroundTruth.vocabulary,
    "Thoth Word",
    (entry) =>
      client.models.Word.create({
        phrase: entry.term,
        definition: entry.definition,
        identityId: instructor1IdentityId,
      }),
  );
  const wordIdsByTerm = Object.fromEntries(
    thothGroundTruth.vocabulary.map((entry, index) => [
      entry.term,
      thothWords[index]!.id,
    ]),
  );

  const thothQuestionEntries = thothGroundTruth.cards.flatMap((card) =>
    card.facts
      .filter((fact) => !fact.sourceDefect)
      .map((fact) => ({ card, fact })),
  );
  const thothQuestions = await createThothRecords(
    thothQuestionEntries,
    "Thoth Question",
    ({ card, fact }) =>
      client.models.Question.create({
        prompt: `What is the ${fact.field} of ${card.title}?`,
        answer: fact.value,
        difficulty: "recall",
        metadata: JSON.stringify({
          source: "thoth",
          card: card.key,
          field: fact.field,
          page: card.backPage,
          accept: fact.accept ?? [],
        }),
        identityId: instructor1IdentityId,
      }),
  );
  const questionIdsByCardField = Object.fromEntries(
    thothQuestionEntries.map(({ card, fact }, index) => [
      `${card.key}::${fact.field}`,
      thothQuestions[index]!.id,
    ]),
  );

  const unitContents = buildThothUnits(thothGroundTruth, {
    wordIDsByTerm: wordIdsByTerm,
    questionIDsByCardField: questionIdsByCardField,
    callResponseBlock: (card) => ({
      type: "call-response",
      version: 1,
      script: buildCallResponseScript(card, thothGroundTruth.vocabulary),
    }),
  });
  const sectionCode = "THOTH-CORRESPONDENCE";
  const thothSectionResponse = await client.models.Section.create({
    name: "Thoth Tarot — The Correspondence System",
    description:
      "A correspondence-based study of the Thoth deck, its symbols, and its card attributions.",
    code: sectionCode,
    status: "PUBLISHED",
    location: {
      school: defaultSectionLocation.school,
      campus: "Arts Campus",
    },
    timezone: "America/Los_Angeles",
    classSchedule: [
      { dayOfWeek: 6, startTime: "13:00", endTime: "15:00" },
    ],
    academicTerm: `Quarter ${quarterStartMonth / 3 + 1} ${seedYear}`,
    startDate: new Date(Date.UTC(seedYear, quarterStartMonth, 1))
      .toISOString()
      .slice(0, 10),
    endDate: new Date(Date.UTC(seedYear, quarterStartMonth + 3, 0))
      .toISOString()
      .slice(0, 10),
    acceptWorkOutsideSectionDates: true,
  });
  const thothSection = unwrap(
    [thothSectionResponse],
    "Thoth Section",
  )[0];
  // Section groups follow the section-{id}-{role} convention the section
  // Lambda relies on (rosters, instructor checks); the id is only known now.
  const thothInstructors = `section-${thothSection.id}-instructors`;
  const thothLearners = `section-${thothSection.id}-learners`;
  unwrap(
    [
      await client.models.Section.update({
        id: thothSection.id,
        learner: thothLearners,
        readableGroups: [thothInstructors, thothLearners],
        writableGroups: [thothInstructors],
      }),
    ],
    "Thoth Section groups",
  );
  for (const groupName of [thothInstructors, thothLearners]) {
    try {
      await cognitoClient.send(
        new CreateGroupCommand({ UserPoolId: userPoolId, GroupName: groupName }),
      );
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.name !== "GroupExistsException"
      ) {
        throw error;
      }
    }
  }
  await Promise.all([
    addToSectionGroup(TEST_USERS.instructor1.username, thothInstructors),
    addToSectionGroup(TEST_USERS.student1.username, thothLearners),
  ]);

  const thothUnits = await createThothRecords(
    unitContents,
    "Thoth Unit",
    (unit) =>
      client.models.Unit.create({
        name: unit.name,
        description: unit.description,
        contentVersion: 1,
        publishedContentVersion: 1,
        identityId: instructor1IdentityId,
        status: "PUBLISHED",
        readableGroups: [thothInstructors, thothLearners],
        writableGroups: [thothInstructors],
      }),
  );
  const unitIds = Object.fromEntries(
    unitContents.map((unit, index) => [unit.key, thothUnits[index]!.id]),
  );
  for (const [index, unit] of unitContents.entries()) {
    const unitID = thothUnits[index]!.id;
    const content = JSON.stringify(unit.content);
    await Promise.all([
      uploadData({
        path: unitDraftKey(instructor1IdentityId, unitID),
        data: content,
        options: { contentType: "application/json" },
      }).result,
      putPublishedUnit(unitID, content),
    ]);
  }

  await createThothRecords(
    unitContents.flatMap((unit, index) =>
      unit.wordIDs.map((wordID) => ({
        unitID: thothUnits[index]!.id,
        wordID,
      })),
    ),
    "Thoth UnitWord",
    (link) => client.models.UnitWord.create(link),
  );
  await createThothRecords(
    unitContents.flatMap((unit, index) =>
      unit.questionIDs.map((questionID) => ({
        unitID: thothUnits[index]!.id,
        questionID,
      })),
    ),
    "Thoth QuestionUnit",
    (link) => client.models.QuestionUnit.create(link),
  );
  await createThothRecords(
    thothUnits.map((unit) => ({
      sectionID: thothSection.id,
      unitID: unit.id,
    })),
    "Thoth Assignment",
    ({ sectionID, unitID }) =>
      client.models.Assignment.create({
        sectionID,
        unitID,
        status: "PUBLISHED",
        readableGroups: [thothInstructors, thothLearners],
        writableGroups: [thothInstructors],
      }),
  );

  thothSeedFixture = {
    fileId: thothFile.id,
    documentId: thothDocumentID,
    parsedContentId: thothParsedContentID,
    nlp: thothNlpSeedFixture,
    sectionId: thothSection.id,
    units: unitIds,
    wordIdsByTerm,
    questionIdsByCardField,
    callResponse: {
      audioManifest: "test/fixtures/thoth/audio-manifest.json",
    },
    extractionReport: "test/integration/thoth/extraction-report.json",
  };
  console.log(
    `✅ Created Thoth section with ${thothUnits.length} units and ${thothQuestions.length} recall questions`,
  );
}

// ========================================================================
// SECTION 12: Create Settings Records
// ========================================================================
console.log("✅ Seed user settings were created before document analysis");

// ========================================================================
// SECTION 13: Sign in as Student1 for Gamification Data
// ========================================================================
console.log("\n🔐 Signing in as student1 for gamification data...");
await signOut();

let student1OwnerSub: string;
let student1Username: string;
let student1IdentityId: string;

try {
  await signInUser({
    username: TEST_USERS.student1.username,
    password: passwordFor(TEST_USERS.student1.username),
    signInFlow: "Password",
  });

  const session = await fetchAuthSession();
  student1OwnerSub = session.userSub!;
  student1Username =
    (session.tokens?.accessToken?.payload?.username as string | undefined) ||
    student1OwnerSub;
  student1IdentityId = session.identityId!;
  console.log(`✅ Authenticated as student1 (sub: ${student1OwnerSub})`);
} catch (error: any) {
  console.error("❌ Failed to sign in as student1:", error.message);
  throw error;
}

// XP logs, profiles, section progress and AI memory are read-only for
// students (only the backend writes them), so an admin creates student1's
// gamification records with the owner set to student1. Squads (SECTION 20)
// are admin-created too. Student1 signs back in after SECTION 21c.
const student1Owner = `${student1OwnerSub}::${student1Username}`;
await signOut();
await signInUser({
  username: TEST_USERS.admin.username,
  password: passwordFor(TEST_USERS.admin.username),
  signInFlow: "Password",
});

// Use section IDs as cohort IDs for consistency
const sectionID = sections[0].id;

// ========================================================================
// SECTION 14: Student XP Logs
// ========================================================================
console.log("\n⭐ Creating XP logs...");

const now = new Date();
const daysAgo = (days: number) => {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return d.toISOString();
};

const xpLogsResponse = await Promise.all([
  // Student 1 XP history (spread over 2 weeks)
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 50,
    reason: "HOMEWORK_SUBMITTED",
    referenceId: grades[0]?.id,
    sectionID,
    unitID: units[0].id,
  }),
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 100,
    reason: "ALL_BLOCKS_COMPLETED",
    referenceId: grades[0]?.id,
    sectionID,
    unitID: units[0].id,
  }),
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 25,
    reason: "ON_TIME_SUBMISSION",
    referenceId: grades[0]?.id,
    sectionID,
    unitID: units[0].id,
  }),
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 75,
    reason: "STREAK_3DAY",
    sectionID,
  }),
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 150,
    reason: "PERFECT_SCORE",
    referenceId: grades[0]?.id,
    sectionID,
    unitID: units[0].id,
  }),
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 30,
    reason: "NAILED_IT",
    sectionID,
    unitID: units[0].id,
  }),
  client.models.StudentXPLog.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    xpAmount: 40,
    reason: "PEER_REVIEW_GIVEN",
    sectionID,
  }),
]);

const xpLogs = unwrap(xpLogsResponse, "XPLog");
console.log(`✅ Created ${xpLogs.length} XP logs for student1`);

// ========================================================================
// SECTION 15-19: Student Profile (absorbs Streak, Badges, Progress, PersonalBests, Leaderboard)
// ========================================================================
console.log(
  "\n👤 Creating student1 profile (aggregates streak, badges, progress, bests)...",
);

const student1ProfileResponse = await client.models.StudentProfile.create({
  owner: student1Owner,
  studentId: student1OwnerSub,
  sectionID,
  studentName: "Johnson, Emma",
  totalXP: 520,
  level: 5,
  // Streak (was StudentStreak)
  currentStreak: 5,
  longestStreak: 7,
  lastActivityDate: now.toISOString().split("T")[0],
  freezesRemaining: 1,
  freezesUsed: 1,
  // Badges (was StudentBadge)
  badges: [
    {
      badgeType: "FIRST_SUBMISSION",
      awardedAt: daysAgo(12),
      sectionID,
      unitID: units[0].id,
    },
    { badgeType: "CONSISTENT", awardedAt: daysAgo(5), sectionID },
    {
      badgeType: "QUICK_DRAW",
      awardedAt: daysAgo(3),
      sectionID,
      unitID: units[0].id,
    },
    {
      badgeType: "PERFECTIONIST",
      awardedAt: daysAgo(1),
      sectionID,
      unitID: units[0].id,
    },
    {
      badgeType: "BUG_SQUASHER_INITIATE",
      awardedAt: daysAgo(9),
      sectionID,
      sourceId: "chapter-1-tokyo-quest",
    },
  ],
  // Module progress (was StudentProgress) — moduleId is the Section this
  // student is enrolled in; completion is "assignments done / assignments in
  // that section", matching handleRecomputeProgress's real semantics.
  moduleProgress: [
    {
      moduleId: sections[0].id, // Japanese 101 — 1 of 2 assignments done
      completionPercent: 50,
      totalWorkbooks: 2,
      completedWorkbooks: 1,
      lastUpdatedAt: daysAgo(1),
    },
    {
      moduleId: sections[1].id, // Biology 101 — 1 of 2 assignments done
      completionPercent: 50,
      totalWorkbooks: 2,
      completedWorkbooks: 1,
      lastUpdatedAt: daysAgo(0),
    },
  ],
  // Personal bests (was StudentPersonalBest)
  personalBests: [
    {
      unitID: units[0].id,
      bestScore: 100,
      achievedAt: daysAgo(2),
      previousBest: 85,
    },
    {
      unitID: units[1].id,
      bestScore: 75,
      achievedAt: daysAgo(1),
      previousBest: 60,
    },
  ],
  // Leaderboard fields (was LeaderboardEntry)
  completedAssignments: 3,
  nailedItCount: 2,
  lastUpdated: now.toISOString(),
  // Cosmetic rewards earned from Tokyo Quest Chapter 1
  cosmeticRewards: [
    {
      type: "ring",
      value: "fire",
      durationHours: 168,
      awardedAt: daysAgo(9),
      expiresAt: daysAgo(-2), // still active (2 days remaining)
      sourceId: "chapter-1-tokyo-quest",
      label: "ring: fire",
    },
  ],
});

const student1Profile = unwrap(
  [student1ProfileResponse],
  "StudentProfile student1",
)[0];
console.log("✅ Created student1 profile");

// ========================================================================
// SECTION 20: Squads & Memberships
// ========================================================================
console.log("\n⚔️  Creating squads...");

// Students can't write squads directly (they go through the squad functions
// on sectionHandler), so an admin creates the seeded squads with their
// members, posts and recaps. memberIds lists who can read each squad; the
// placeholder "seed-student-*" members have no account, so only student1 is
// listed. (Still signed in as the admin from SECTION 13.)
const squadsResponse = await Promise.all([
  client.models.Squad.create({
    name: "Dragon Scholars",
    sectionID,
    learnerGroup: JPN101_LEARNERS,
    instructorGroup: JPN101_INSTRUCTORS,
    totalXP: 870,
    description: "Knowledge is our treasure hoard",
    crestSvg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#4CAF50"/><text x="50" y="60" text-anchor="middle" fill="white" font-size="30">🐉</text></svg>',
    featuredImage: `protected/${instructor1IdentityId}/files/animals-photo.jpg`,
    // Embedded members (was SquadMembership)
    members: [
      { studentId: student1OwnerSub, role: "LEADER", joinedAt: daysAgo(10) },
      { studentId: "seed-student-3", role: "MEMBER", joinedAt: daysAgo(8) },
    ] as any,
    memberIds: [`${student1OwnerSub}::${student1Username}`],
    // Embedded posts (was SquadPost)
    posts: [
      {
        authorId: student1OwnerSub,
        title: "Welcome to Dragon Scholars!",
        data: "Let's aim for the top of the leaderboard this week. Share your study tips here!",
        createdAt: daysAgo(9),
      },
      {
        authorId: "seed-student-3",
        title: "Study strategy for Biology unit",
        data: "I found that reading the vocabulary first and then doing the quiz helps a lot.",
        createdAt: daysAgo(7),
      },
    ] as any,
    // Challenge recaps (from completed Chapter 1)
    recaps: [
      {
        challengeId: "seed-ch1",
        challengeTitle: TOKYO_QUEST_CHAPTERS[0].title,
        recap: TOKYO_QUEST_TEXT.dragonRecap,
        rivalSquadId: "seed-squad-phoenix",
        rivalSquadName: "Phoenix Writers",
        performance: "top",
        generatedAt: daysAgo(6),
      },
    ] as any,
  }),
  client.models.Squad.create({
    name: "Phoenix Writers",
    sectionID,
    learnerGroup: JPN101_LEARNERS,
    instructorGroup: JPN101_INSTRUCTORS,
    totalXP: 620,
    description: "From ashes we create masterpieces",
    crestSvg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="#FF5722"/><text x="50" y="60" text-anchor="middle" fill="white" font-size="30">🦅</text></svg>',
    featuredImage: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    members: [
      { studentId: "seed-student-4", role: "LEADER", joinedAt: daysAgo(10) },
    ] as any,
    memberIds: [],
    // Challenge recaps (from completed Chapter 1)
    recaps: [
      {
        challengeId: "seed-ch1",
        challengeTitle: TOKYO_QUEST_CHAPTERS[0].title,
        recap: TOKYO_QUEST_TEXT.phoenixRecap,
        rivalSquadId: "seed-squad-dragon",
        rivalSquadName: "Dragon Scholars",
        performance: "bottom",
        generatedAt: daysAgo(6),
      },
    ] as any,
  }),
]);

const squads = unwrap(squadsResponse, "Squad");
console.log(
  `✅ Created ${squads.length} squads with members, posts, and recaps`,
);

// ========================================================================
// SECTION 21: Skills & Skill Tree
// ========================================================================
console.log("\n🌳 Creating skill tree...");

// Create root skills first (no prerequisites)
const rootSkillsResponse = await Promise.all([
  client.models.Skill.create({
    title: "Basic Vocabulary",
    description: "Master foundational vocabulary words",
    prerequisites: JSON.stringify([]),
    xpReward: 50,
    sectionID,
  }),
]);

const rootSkills = unwrap(rootSkillsResponse, "Skill");
const vocabSkill = rootSkills[0];

// Create mid-tier skills that depend on Basic Vocabulary
const midSkillsResponse = await Promise.all([
  client.models.Skill.create({
    title: "Reading Comprehension",
    description: "Understand written passages and extract meaning",
    prerequisites: JSON.stringify([vocabSkill.id]),
    xpReward: 75,
    sectionID,
  }),
  client.models.Skill.create({
    title: "Grammar Patterns",
    description: "Recognize and apply grammar rules",
    prerequisites: JSON.stringify([vocabSkill.id]),
    xpReward: 100,
    sectionID,
  }),
  client.models.Skill.create({
    title: "Listening & Speaking",
    description: "Audio comprehension and pronunciation",
    prerequisites: JSON.stringify([vocabSkill.id]),
    xpReward: 100,
    sectionID,
  }),
]);

const midSkills = unwrap(midSkillsResponse, "Skill");
const readingSkill = midSkills[0];
const grammarSkill = midSkills[1];
const listeningSkill = midSkills[2];

// Create top-tier skills that depend on multiple mid-tier skills
const topSkillsResponse = await Promise.all([
  client.models.Skill.create({
    title: "Advanced Composition",
    description: "Write complex answers and short essays",
    prerequisites: JSON.stringify([readingSkill.id, grammarSkill.id]),
    xpReward: 150,
    sectionID,
  }),
  client.models.Skill.create({
    title: "Oral Presentation",
    description: "Deliver spoken presentations with proper grammar",
    prerequisites: JSON.stringify([grammarSkill.id, listeningSkill.id]),
    xpReward: 150,
    sectionID,
  }),
  client.models.Skill.create({
    title: "Critical Analysis",
    description: "Analyze texts and construct arguments",
    prerequisites: JSON.stringify([readingSkill.id]),
    xpReward: 125,
    sectionID,
  }),
]);

const topSkills = unwrap(topSkillsResponse, "Skill");
const compositionSkill = topSkills[0];
const oralSkill = topSkills[1];
const analysisSkill = topSkills[2];

// Create capstone skill that depends on top-tier
const capstoneResponse = await Promise.all([
  client.models.Skill.create({
    title: "Language Mastery",
    description: "Demonstrate full command of all language skills",
    prerequisites: JSON.stringify([
      compositionSkill.id,
      oralSkill.id,
      analysisSkill.id,
    ]),
    xpReward: 250,
    sectionID,
  }),
]);

const capstoneSkills = unwrap(capstoneResponse, "Skill");

// Combine all skills into a single array for downstream use
const skills = [
  vocabSkill,
  readingSkill,
  grammarSkill,
  listeningSkill,
  compositionSkill,
  oralSkill,
  analysisSkill,
  capstoneSkills[0],
];

console.log(
  `✅ Created ${skills.length} skills with connected DAG (root → mid-tier → top-tier → capstone)`,
);

// Student skill progress → embedded in StudentProfile.skillProgress
const student1SkillProgressResponse = await client.models.StudentProfile.update({
  id: student1Profile.id,
  _version: student1Profile._version,
  skillProgress: [
    { skillId: skills[0].id, status: "MASTERED" }, // Basic Vocabulary
    { skillId: skills[1].id, status: "MASTERED" }, // Reading Comprehension
    { skillId: skills[2].id, status: "IN_PROGRESS" }, // Grammar Patterns
    { skillId: skills[3].id, status: "AVAILABLE" }, // Listening & Speaking
    { skillId: skills[4].id, status: "LOCKED" }, // Advanced Composition
    { skillId: skills[5].id, status: "LOCKED" }, // Oral Presentation
    { skillId: skills[6].id, status: "AVAILABLE" }, // Critical Analysis (prereq Reading done)
    { skillId: skills[7].id, status: "LOCKED" }, // Language Mastery
  ],
});
unwrap([student1SkillProgressResponse], "StudentProfile student1 skill progress");

console.log("✅ Updated student1 profile with skill progress");

// ========================================================================
// SECTION 21b: Section Progress (per-section gamification)
// ========================================================================
console.log("\n📊 Creating section progress records...");

await Promise.all([
  // Student1 in Japanese 101
  client.models.SectionProgress.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    sectionId: sections[0].id,
    // Read access for the section's instructors (SectionProgress auth).
    instructorGroup: JPN101_INSTRUCTORS,
    studentName: "Johnson, Emma",
    totalXP: 350,
    level: 4,
    currentStreak: 5,
    longestStreak: 7,
    lastActivityDate: now.toISOString().split("T")[0],
    freezesRemaining: 1,
    freezesUsed: 1,
    badges: [
      {
        badgeType: "FIRST_SUBMISSION",
        awardedAt: daysAgo(12),
        sectionID,
        unitID: units[0].id,
      },
      {
        badgeType: "PERFECTIONIST",
        awardedAt: daysAgo(1),
        sectionID,
        unitID: units[0].id,
      },
    ] as any,
    completedAssignments: 2,
    nailedItCount: 1,
    lastUpdated: now.toISOString(),
    moduleProgress: [
      {
        moduleId: units[0].id,
        completionPercent: 100,
        totalWorkbooks: 1,
        completedWorkbooks: 1,
        lastUpdatedAt: daysAgo(1),
      },
    ] as any,
  }),
  // Student1 in Biology 101
  client.models.SectionProgress.create({
    owner: student1Owner,
    studentId: student1OwnerSub,
    sectionId: sections[1].id,
    instructorGroup: BIO101_INSTRUCTORS,
    studentName: "Johnson, Emma",
    totalXP: 170,
    level: 2,
    currentStreak: 3,
    longestStreak: 3,
    lastActivityDate: now.toISOString().split("T")[0],
    freezesRemaining: 2,
    freezesUsed: 0,
    badges: [
      {
        badgeType: "FIRST_SUBMISSION",
        awardedAt: daysAgo(8),
        sectionID,
        unitID: units[1].id,
      },
    ] as any,
    completedAssignments: 1,
    nailedItCount: 0,
    lastUpdated: now.toISOString(),
    moduleProgress: [
      {
        moduleId: units[1].id,
        completionPercent: 50,
        totalWorkbooks: 1,
        completedWorkbooks: 0,
        lastUpdatedAt: daysAgo(0),
      },
    ] as any,
  }),
]);

console.log("✅ Created 2 section progress records");

// ========================================================================
// SECTION 21c: Student Memory (AI personalization), owned by student1
// ========================================================================
// Three kinds of StudentMemory record (src/utils/studentMemory.ts):
// - global (no unitID/sectionID): the AI tutor's profile of the student
// - unit (unitID): concept tracking for one unit
// - section (sectionID): summary for that section's instructors, readable by
//   them through instructorGroup
console.log("\n🧠 Creating student memory records...");

await client.models.StudentMemory.create({
  owner: student1Owner,
  studentId: student1OwnerSub,
  memoryMarkdown: `# Student Profile: Student One

## Learning Style
- Visual learner, benefits from diagrams
- Responds well to analogies
- Prefers step-by-step explanations

## Strengths
- Strong vocabulary recall
- Good at pattern recognition
- Consistent study habits

## Areas for Growth
- Pronunciation needs more practice
- Sometimes rushes through reading comprehension
- Could improve written explanations

## Notes
- Enrolled in Japanese 101 and Biology 101
- Active in Dragon Scholars squad
- 5-day streak as of last session`,
  structuredProfile: JSON.stringify({
    preferredLanguage: "en",
    learningStyle: "visual",
    strengths: ["vocabulary", "pattern-recognition", "consistency"],
    weaknesses: ["pronunciation", "reading-speed", "written-explanations"],
    interests: ["japanese-culture", "biology", "gaming"],
  }),
  lastUpdatedBy: "gpt-4",
  version: 1,
});

await client.models.StudentMemory.create({
  owner: student1Owner,
  studentId: student1OwnerSub,
  unitID: units[0].id,
  weakConcepts: [
    { concept: "verb-conjugation", strength: 0.3 },
    { concept: "honorific-forms", strength: 0.4 },
  ] as any,
  strongConcepts: [
    { concept: "basic-greetings", strength: 0.95 },
    { concept: "counting", strength: 0.9 },
    { concept: "self-introduction", strength: 0.85 },
  ] as any,
  confusionPairs: [
    { conceptA: "は (wa)", conceptB: "が (ga)", frequency: 5 },
  ] as any,
  accuracyBySource: JSON.stringify({
    vocabulary: 95,
    questions: 80,
    audio: 70,
  }),
  totalAttempts: 12,
  averageAccuracy: 85,
  reviewPriority: 0.6,
  lastPracticedAt: daysAgo(1),
});

await client.models.StudentMemory.create({
  owner: student1Owner,
  studentId: student1OwnerSub,
  sectionID: sections[0].id,
  instructorGroup: JPN101_INSTRUCTORS,
  memoryMarkdown: `## Section Summary (auto-generated)
Units studied: 1 | Dominant weakness: audio

### Needs Review
- verb-conjugation (×3)
- honorific-forms (×2)

### Strengths
- basic-greetings (×4)
- counting (×3)
- self-introduction (×2)

### By Source
vocabulary: 95%, questions: 80%, audio: 70%

### By Unit
- ${units[0].name}: 85% average over 12 attempts
`,
  structuredProfile: JSON.stringify({
    topWeakConcepts: [
      { concept: "verb-conjugation", frequency: 3, units: 1 },
      { concept: "honorific-forms", frequency: 2, units: 1 },
    ],
    topStrongConcepts: [
      { concept: "basic-greetings", frequency: 4, units: 1 },
      { concept: "counting", frequency: 3, units: 1 },
      { concept: "self-introduction", frequency: 2, units: 1 },
    ],
    dominantSourceWeakness: "audio",
    sourceAverages: { vocabulary: 95, questions: 80, audio: 70 },
    unitsStudied: 1,
    lastUpdated: daysAgo(1),
    unitIds: [units[0].id],
  }),
  lastUpdatedBy: "section-rebuild",
  version: 1,
});

console.log("✅ Created global, unit and section memory for student1");

// Back to student1 for the student's own work (practice sessions, chats).
await signOut();
await signInUser({
  username: TEST_USERS.student1.username,
  password: passwordFor(TEST_USERS.student1.username),
  signInFlow: "Password",
});

// ========================================================================
// SECTION 22: Content Locks (now fields on Unit model)
// ========================================================================
console.log("\n🔒 Setting content lock fields on units...");

await client.models.Unit.update({
  id: units[2].id, // Advanced Japanese Verbs (DRAFT unit)
  _version: units[2]._version,
  requiredXP: 300,
  requiredModuleCompletion: 0.75,
});

console.log("✅ Set content lock fields on units");

// ========================================================================
// SECTION 23: Group Challenges — "The Tokyo Quest" Campaign (see tokyoQuestCampaign.ts)
// ========================================================================
console.log("\n🎮 Creating group challenges (The Tokyo Quest campaign)...");

const campaignDeadline = new Date();
campaignDeadline.setDate(campaignDeadline.getDate() + 28);

// Chapter 1: Arrival in Tokyo (completed)
const ch1Response = await client.models.GroupChallenge.create({
  sectionID,
  title: TOKYO_QUEST_CHAPTERS[0].title,
  targetXP: 500,
  currentXP: 500,
  deadline: daysAgo(-7), // already passed
  active: false,
  bonusMultiplier: 1.2,
  chapterOrder: 1,
  featuredImage: `protected/${instructor1IdentityId}/files/animals-photo.jpg`,
  bodyImages: JSON.stringify([
    `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
    `protected/${instructor1IdentityId}/files/pattern-texture.png`,
  ]),
  setting: TOKYO_QUEST_CHAPTERS[0].setting,
  stakes: JSON.stringify({
    loseXP: true,
    resetStreak: false,
    loseLevel: false,
    loseCosmetics: false,
    reduceBonusMultiplier: false,
    lockContent: false,
    squadDemotion: false,
    publicShame: false,
    tempBan: false,
    customPenalty: TOKYO_QUEST_CHAPTERS[0].customPenalty,
    customPenaltyDescription: TOKYO_QUEST_CHAPTERS[0].customPenaltyDescription,
  }),
  systemPromptSeed: TOKYO_QUEST_CHAPTERS[0].systemPromptSeed,
  outcome: TOKYO_QUEST_CHAPTERS[0].outcome,
  // Rewards (already claimed)
  rewardXP: 150,
  rewardBadge: "BUG_SQUASHER_INITIATE",
  rewardCosmetic: "ring:fire:168", // Fire glow ring for 7 days
  contributions: [
    {
      studentId: student1OwnerSub,
      xpContributed: 300,
      contributedAt: daysAgo(10),
    },
    {
      studentId: "seed-student-3",
      xpContributed: 200,
      contributedAt: daysAgo(9),
    },
  ] as any,
});

// Chapter 2: The Shinjuku Station Maze (active, in progress)
const ch2Response = await client.models.GroupChallenge.create({
  sectionID,
  title: TOKYO_QUEST_CHAPTERS[1].title,
  targetXP: 800,
  currentXP: 340,
  deadline: campaignDeadline.toISOString(),
  active: true,
  bonusMultiplier: 1.5,
  chapterOrder: 2,
  featuredImage: `protected/${instructor1IdentityId}/files/pattern-texture.png`,
  bodyImages: JSON.stringify([`protected/${instructor1IdentityId}/files/animals-photo.jpg`]),
  setting: TOKYO_QUEST_CHAPTERS[1].setting,
  stakes: JSON.stringify({
    loseXP: true,
    resetStreak: true,
    loseLevel: false,
    loseCosmetics: true,
    reduceBonusMultiplier: false,
    lockContent: false,
    squadDemotion: false,
    publicShame: false,
    tempBan: false,
    customPenalty: TOKYO_QUEST_CHAPTERS[1].customPenalty,
    customPenaltyDescription: TOKYO_QUEST_CHAPTERS[1].customPenaltyDescription,
  }),
  systemPromptSeed: TOKYO_QUEST_CHAPTERS[1].systemPromptSeed,
  // Rewards (pending)
  rewardXP: 250,
  rewardBadge: "DEPENDENCY_WRANGLER",
  rewardCosmetic: "ring:aurora:permanent", // Permanent aurora glow ring
  contributions: [
    {
      studentId: student1OwnerSub,
      xpContributed: 220,
      contributedAt: daysAgo(3),
    },
    {
      studentId: "seed-student-3",
      xpContributed: 120,
      contributedAt: daysAgo(2),
    },
  ] as any,
  // The leaderboard stream credits XP logs to the active chapter as it
  // catches up, and the logs above (section 14) reach it after this create:
  // without this they pushed the chapter past its target and ended it
  // before anyone saw it.
  creditedXpLogIds: xpLogs.map((log: any) => log.id).filter(Boolean),
});

// Chapter 3: The Summer Festival (locked, upcoming)
const ch3Response = await client.models.GroupChallenge.create({
  sectionID,
  title: TOKYO_QUEST_CHAPTERS[2].title,
  targetXP: 1200,
  currentXP: 0,
  deadline: new Date(
    campaignDeadline.getTime() + 14 * 24 * 60 * 60 * 1000,
  ).toISOString(),
  active: false,
  bonusMultiplier: 1.8,
  chapterOrder: 3,
  featuredImage: `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
  setting: TOKYO_QUEST_CHAPTERS[2].setting,
  stakes: JSON.stringify({
    loseXP: true,
    resetStreak: true,
    loseLevel: true,
    loseCosmetics: true,
    reduceBonusMultiplier: true,
    lockContent: false,
    squadDemotion: true,
    publicShame: false,
    tempBan: false,
    customPenalty: TOKYO_QUEST_CHAPTERS[2].customPenalty,
    customPenaltyDescription: TOKYO_QUEST_CHAPTERS[2].customPenaltyDescription,
  }),
  systemPromptSeed: TOKYO_QUEST_CHAPTERS[2].systemPromptSeed,
  // Rewards (locked)
  rewardXP: 400,
  rewardBadge: "MERGE_MASTER",
  rewardCosmetic: "style:pixel-art:permanent", // Unlock pixel-art avatar style
  contributions: [] as any,
});

// Chapter 4: The Farewell Speech — Boss Battle (locked, finale)
const ch4Response = await client.models.GroupChallenge.create({
  sectionID,
  title: TOKYO_QUEST_CHAPTERS[3].title,
  targetXP: 2000,
  currentXP: 0,
  deadline: new Date(
    campaignDeadline.getTime() + 28 * 24 * 60 * 60 * 1000,
  ).toISOString(),
  active: false,
  bonusMultiplier: 2.5,
  chapterOrder: 4,
  featuredImage: `protected/${instructor1IdentityId}/files/animals-photo.jpg`,
  bodyImages: JSON.stringify([
    `protected/${instructor1IdentityId}/files/chloroplast-diagram.jpg`,
    `protected/${instructor1IdentityId}/files/pattern-texture.png`,
    `protected/${instructor1IdentityId}/files/animals-photo.jpg`,
  ]),
  setting: TOKYO_QUEST_CHAPTERS[3].setting,
  stakes: JSON.stringify({
    loseXP: true,
    resetStreak: true,
    loseLevel: true,
    loseCosmetics: true,
    reduceBonusMultiplier: true,
    lockContent: true,
    squadDemotion: true,
    publicShame: true,
    tempBan: false,
    customPenalty: TOKYO_QUEST_CHAPTERS[3].customPenalty,
    customPenaltyDescription: TOKYO_QUEST_CHAPTERS[3].customPenaltyDescription,
  }),
  systemPromptSeed: TOKYO_QUEST_CHAPTERS[3].systemPromptSeed,
  // Rewards (locked — legendary tier)
  rewardXP: 1000,
  rewardBadge: "DEPLOYMENT_DEITY",
  rewardCosmetic: "style:bottts:permanent", // Unlock robot avatar — you are now partially automated
  unlockContentId: units[2]?.id, // Unlocks the locked Advanced unit
  contributions: [] as any,
});

// GroupChallenge.bodyImages is a.json(): it takes a JSON string, and an array
// made every chapter but the image-less third fail without a word.
unwrap(
  [ch1Response, ch2Response, ch3Response, ch4Response],
  "GroupChallenge chapter",
);
const challenge = ch2Response.data!; // active chapter reference
console.log(
  "✅ Created 4-chapter Tokyo Quest campaign (Ch1 complete, Ch2 active, Ch3-4 locked)",
);

// ========================================================================
// SECTION 24: Easter Eggs
// ========================================================================
console.log("\n🥚 Creating easter eggs...");

const easterEggsResponse = await Promise.all([
  client.models.EasterEgg.create({
    trigger: "KEYWORD",
    triggerValue: "konnichiwa",
    xpReward: 10,
    revealMessage: "🎌 You spoke Japanese! +10 XP",
    active: true,
    // Student1 discovered this egg
    discoveries: [
      { studentId: student1OwnerSub, discoveredAt: daysAgo(4) },
    ] as any,
  }),
]);

const easterEggs = unwrap(easterEggsResponse, "EasterEgg");

console.log(`✅ Created ${easterEggs.length} easter eggs with 1 discovery`);

// ========================================================================
// SECTION 25: Practice Sessions
// ========================================================================
console.log("\n🎯 Creating practice sessions...");

const practiceSessionsResponse = await Promise.all([
  // Completed vocabulary drill
  client.models.PracticeSession.create({
    unitID: units[0].id,
    sectionID: sections[0].id, // units[0] is assigned in Japanese 101
    drillType: "VOCABULARY",
    data: JSON.stringify({
      "drill-block-1": {
        complete: true,
        accuracy: 100,
        userAnswer: "こんにちは",
      },
      "drill-block-2": {
        complete: true,
        accuracy: 100,
        userAnswer: "ありがとう",
      },
      "drill-block-3": { complete: true, accuracy: 80, userAnswer: "sayonara" },
      "drill-block-4": { complete: true, accuracy: 90, userAnswer: "Goodbye" },
    }),
    accuracy: 92.5,
    blockCount: 4,
    blocksCompleted: 4,
    complete: true,
    xpAwarded: 40,
    sourcesEnabled: { vocabulary: true, questions: false } as any,
    coverageSnapshot: [
      { total: 3, covered: 3 },
      { total: 1, covered: 0 },
    ] as any,
  }),
  // In-progress mixed drill
  client.models.PracticeSession.create({
    unitID: units[1].id,
    sectionID: sections[1].id, // units[1] is assigned in Biology 101
    drillType: "MIXED",
    data: JSON.stringify({
      "drill-block-1": {
        complete: true,
        accuracy: 75,
        userAnswer: "Glucose and oxygen",
      },
      "drill-block-2": { complete: false, accuracy: 0 },
      "drill-block-3": { complete: false, accuracy: 0 },
    }),
    accuracy: 25,
    blockCount: 3,
    blocksCompleted: 1,
    complete: false,
    xpAwarded: 0,
    sourcesEnabled: { vocabulary: true, questions: true } as any,
    coverageSnapshot: [
      { total: 2, covered: 1 },
      { total: 2, covered: 0 },
    ] as any,
  }),
]);

const practiceSessions = unwrap(practiceSessionsResponse, "PracticeSession");
console.log(`✅ Created ${practiceSessions.length} practice sessions`);

// ========================================================================
// SECTION 26: Instructor Insights (now fields on PracticeSession)
// ========================================================================
console.log("\n📊 Writing instructor insight fields onto practice session...");

// Sign back in as instructor1 for instructor-owned data
await signOut();
await signInUser({
  username: TEST_USERS.instructor1.username,
  password: passwordFor(TEST_USERS.instructor1.username),
  signInFlow: "Password",
});
console.log("✅ Signed back in as instructor1");

// A sample SquadMessage (instructor broadcast). Only its author and Admins can
// read it, so instructor1 creates it.
await client.models.SquadMessage.create({
  sectionID,
  recipientSquadIds: [squads[0]?.id, squads[1]?.id].filter(Boolean),
  template:
    "⚔️ {{SQUAD_NAME}}, your rival {{SQUAD_RIVAL}} is gaining on you! Chapter 2 is heating up — every XP counts.",
  resolvedMessages: JSON.stringify([
    {
      squadId: squads[0]?.id,
      squadName: "Dragon Scholars",
      body: "⚔️ Dragon Scholars, your rival Phoenix Writers is gaining on you! Chapter 2 is heating up — every XP counts.",
    },
    {
      squadId: squads[1]?.id,
      squadName: "Phoenix Writers",
      body: "⚔️ Phoenix Writers, your rival Dragon Scholars is gaining on you! Chapter 2 is heating up — every XP counts.",
    },
  ]),
  sentAt: daysAgo(2),
} as any);
console.log("✅ Created sample squad message");

if (practiceSessions[0]?.id) {
  await client.models.PracticeSession.update({
    id: practiceSessions[0].id,
    _version: practiceSessions[0]._version,
    insightStudentId: student1OwnerSub,
    weakAreas: ["pronunciation-accuracy"],
    strongAreas: ["vocabulary-recall", "definition-matching"],
    sourcesUsedList: ["vocabulary"],
    blockBreakdown: { vocabulary: 92, questions: 0 } as any,
    insightTimestamp: daysAgo(1),
  });
}

console.log("✅ Wrote instructor insight fields");

// ========================================================================
// SECTION 27: Homework Rooms & Workbook Comments
// ========================================================================
console.log("\n🏠 Creating homework rooms and comments...");

const homeworkRoomResponse = await client.models.HomeworkRoom.create({
  gradeId: grades[0].id,
  ownerId: student1OwnerSub,
  sectionID: sections[0].id,
  status: "OPEN",
  code: "REVIEW1",
  invitedUserIds: ["student2-placeholder", "seed-student-3"],
  messages: JSON.stringify([
    {
      senderId: student1OwnerSub,
      text: "Can someone check my answer for quiz-1?",
      timestamp: daysAgo(1),
    },
    {
      senderId: "student2-placeholder",
      text: "Looks good! こんにちは is correct.",
      timestamp: daysAgo(1),
    },
  ]),
});

const homeworkRoom = homeworkRoomResponse.data!;
console.log("✅ Created homework room");

// Workbook comments on student1's grade
await Promise.all([
  client.models.WorkbookComment.create({
    gradeId: grades[0].id,
    blockId: "quiz-1",
    threadId: "thread-1",
    content:
      "Great work on this answer! Your pronunciation notes are very detailed.",
    resolved: false,
  }),
  client.models.WorkbookComment.create({
    gradeId: grades[0].id,
    blockId: "quiz-1",
    threadId: "thread-1",
    content: "Thanks! I practiced with the audio tool.",
    resolved: false,
    replies: [
      {
        authorId: instructor1OwnerSub,
        content: "That shows in your accuracy!",
        createdAt: daysAgo(0),
      },
    ] as any,
  }),
  client.models.WorkbookComment.create({
    gradeId: grades[1]?.id || grades[0].id,
    blockId: "answer-1",
    threadId: "thread-2",
    content: "Try to include the full chemical equation in your answer.",
    resolved: true,
  }),
]);

console.log("✅ Created workbook comments");

// ========================================================================
// SECTION 28: AI Chat & Feedback
// ========================================================================
console.log("\n🤖 Creating AI chat and feedback...");

const chatResponse = await client.models.AssistantChat.create({
  model: "gpt-4o",
  threadInstructions: "Help the student understand photosynthesis concepts.",
  // The chat UI (AI SDK v6) reads message.parts; store the text as parts.
  messages: JSON.stringify([
    {
      role: "user",
      content: "Can you explain the light reactions?",
      timestamp: daysAgo(2),
    },
    {
      role: "assistant",
      content:
        "The light reactions occur in the thylakoid membranes of the chloroplast. They convert light energy into ATP and NADPH, which are then used in the Calvin cycle.",
      timestamp: daysAgo(2),
    },
    {
      role: "user",
      content: "What is the Calvin cycle?",
      timestamp: daysAgo(2),
    },
    {
      role: "assistant",
      content:
        "The Calvin cycle (also called the dark reactions or light-independent reactions) uses ATP and NADPH from the light reactions to fix CO2 into glucose. It occurs in the stroma of the chloroplast.",
      timestamp: daysAgo(2),
    },
  ].map(({ content, ...message }) => ({ ...message, parts: [{ type: "text", text: content }] }))),
  // Kept as history: the assistant opens the most recent non-archived chat
  // in every unit, and this one is about photosynthesis.
  archived: true,
  inputTokens: "450",
  outputTokens: "380",
});

console.log("✅ Created AI chat session");

await Promise.all([
  client.models.AIFeedback.create({
    contentType: "CHAT_MESSAGE",
    feedbackType: "POSITIVE",
    comment: "Very clear explanation of the Calvin cycle.",
    model: "gpt-4",
    prompt: "What is the Calvin cycle?",
    generatedContent: "The Calvin cycle uses ATP and NADPH...",
    unitID: units[1].id,
  }),
  client.models.AIFeedback.create({
    contentType: "GRADING_FEEDBACK",
    feedbackType: "NEGATIVE",
    reasons: "INCOMPLETE",
    comment: "The feedback did not address the specific error in my answer.",
    model: "gpt-4",
    gradeID: grades[1]?.id,
    unitID: units[1].id,
  }),
]);

console.log("✅ Created AI feedback records");

// ========================================================================
// SECTION 28b: Badge Definitions
// ========================================================================
console.log("\n🏅 Creating badge definitions...");

const badgesResponse = await Promise.all([
  client.models.Badge.create({
    title: "First Submission",
    description: "Submitted your first assignment",
    icon: "🎯",
    shape: "circle",
    rarity: "common",
    category: "Achievement",
    criteria: JSON.stringify({ type: "FIRST_SUBMISSION", count: 1 }),
    sectionID,
    autoEvaluate: true,
  }),
  client.models.Badge.create({
    title: "Perfect Score",
    description: "Achieved 100% accuracy on an assignment",
    icon: "💯",
    shape: "hexagon",
    rarity: "rare",
    category: "Excellence",
    criteria: JSON.stringify({ type: "PERFECT_SCORE", accuracy: 100 }),
    sectionID,
    autoEvaluate: true,
  }),
  client.models.Badge.create({
    title: "Week Warrior",
    description: "Maintained a 7-day activity streak",
    icon: "🔥",
    shape: "shield",
    rarity: "uncommon",
    category: "Consistency",
    criteria: JSON.stringify({ type: "STREAK_7", days: 7 }),
    sectionID,
    autoEvaluate: true,
  }),
  client.models.Badge.create({
    title: "Speed Demon",
    description: "Completed an assignment in under 60 seconds",
    icon: "⚡",
    shape: "diamond",
    rarity: "epic",
    category: "Speed",
    criteria: JSON.stringify({ type: "SPEED_DEMON", maxSeconds: 60 }),
    sectionID,
    autoEvaluate: true,
  }),
  client.models.Badge.create({
    title: TOKYO_QUEST_TEXT.badgeTitle,
    description: TOKYO_QUEST_TEXT.badgeDescription,
    icon: TOKYO_QUEST_TEXT.badgeIcon,
    shape: "hexagon",
    rarity: "uncommon",
    category: "Campaign",
    criteria: JSON.stringify({
      type: "BUG_SQUASHER_INITIATE",
      challengeChapter: 1,
    }),
    sectionID,
    autoEvaluate: false,
  }),
  client.models.Badge.create({
    title: "Completionist",
    description: "Completed all assignments in a section",
    icon: "✅",
    shape: "circle",
    rarity: "rare",
    category: "Achievement",
    criteria: JSON.stringify({ type: "COMPLETIONIST", allAssignments: true }),
    sectionID,
    autoEvaluate: true,
  }),
]);

const badges = unwrap(badgesResponse, "Badge");
console.log(`✅ Created ${badges.length} badge definitions`);

// ========================================================================
// SECTION 28c: Notifications
// ========================================================================
console.log("\n🔔 Creating notifications...");

// Sign in as admin — Notification model only allows ownerDefinedIn("recipientId") and Admins
await signOut();
await signInUser({
  username: TEST_USERS.admin.username,
  password: passwordFor(TEST_USERS.admin.username),
  signInFlow: "Password",
});
console.log("  Signed in as admin for notification creation");

const notificationsResponse = await Promise.all([
  client.models.Notification.create({
    recipientId: student1OwnerSub,
    type: "ASSIGNMENT_DUE_SOON",
    category: "ASSIGNMENT",
    title: "Assignment Due Tomorrow",
    body: "Japanese Greetings is due tomorrow. You have 100% completion — great job!",
    linkPath: `/workbook/${grades[0]?.id}`,
    linkLabel: "View Workbook",
    referenceId: assignments[0]?.id,
    referenceType: "Assignment",
    senderName: "Maria Garcia",
    seen: true,
    interacted: false,
  }),
  client.models.Notification.create({
    recipientId: student1OwnerSub,
    type: "BADGE_EARNED",
    category: "GAMIFICATION",
    title: "New Badge Earned! 🏅",
    body: "You earned the Perfectionist badge for scoring 100% on Japanese Greetings.",
    linkPath: "/profile/badges",
    linkLabel: "View Badges",
    referenceId: "PERFECTIONIST",
    referenceType: "Badge",
    seen: false,
    interacted: false,
  }),
  client.models.Notification.create({
    recipientId: student1OwnerSub,
    type: "PEER_REVIEW_COMPLETE",
    category: "COLLABORATION",
    title: "New Comment on Your Work",
    body: 'Maria Garcia commented: "Great work on this answer!"',
    linkPath: `/workbook/${grades[0]?.id}#thread-1`,
    linkLabel: "View Comment",
    referenceId: "thread-1",
    referenceType: "WorkbookComment",
    senderName: "Maria Garcia",
    seen: false,
    interacted: false,
  }),
  client.models.Notification.create({
    recipientId: student1OwnerSub,
    type: "CHALLENGE_ENDING_SOON",
    category: "GAMIFICATION",
    title: TOKYO_QUEST_TEXT.progressNotificationTitle,
    body: TOKYO_QUEST_TEXT.progressNotificationBody,
    linkPath: "/challenges",
    linkLabel: "View Challenge",
    referenceId: ch2Response.data?.id,
    referenceType: "GroupChallenge",
    seen: false,
    interacted: false,
  }),
]);

const notifications = unwrap(notificationsResponse, "Notification");
console.log(`✅ Created ${notifications.length} notification records`);

// Sign back as instructor1 for remaining data
await signOut();
await signInUser({
  username: TEST_USERS.instructor1.username,
  password: passwordFor(TEST_USERS.instructor1.username),
  signInFlow: "Password",
});

// ========================================================================
// SECTION 28d: Agent Jobs
// ========================================================================
console.log("\n🤖 Creating agent job records...");

await Promise.all([
  client.models.AgentJob.create({
    type: "pdf_analysis",
    status: "completed",
    documentID: documents[0]?.id,
    unitID: units[1].id,
    responseId: "chatcmpl-seed-analysis-001",
    startedAt: daysAgo(3),
    completedAt: daysAgo(3),
    modelUsed: "gpt-4",
    tokensUsed: 2500,
    estimatedCost: 0.08,
    retryCount: 0,
    metadata: JSON.stringify({
      pages: 5,
      extractedWords: 12,
      extractedQuestions: 4,
    }),
    identityId: instructor1IdentityId,
  }),
  client.models.AgentJob.create({
    type: "exercise_generation",
    status: "completed",
    unitID: units[3].id,
    responseId: "chatcmpl-seed-exercise-001",
    startedAt: daysAgo(2),
    completedAt: daysAgo(2),
    modelUsed: "gpt-4",
    tokensUsed: 1800,
    estimatedCost: 0.06,
    retryCount: 0,
    metadata: JSON.stringify({ questionsGenerated: 3, inputMode: "text" }),
    identityId: instructor1IdentityId,
  }),
  client.models.AgentJob.create({
    type: "vocabulary_extraction",
    status: "processing",
    documentID: documents[1]?.id,
    responseId: "chatcmpl-seed-vocab-001",
    startedAt: new Date().toISOString(),
    modelUsed: "gpt-4o",
    tokensUsed: 0,
    retryCount: 0,
    metadata: JSON.stringify({ estimatedPages: 8 }),
    identityId: instructor1IdentityId,
  }),
  client.models.AgentJob.create({
    type: "pdf_analysis",
    status: "failed",
    documentID: documents[1]?.id,
    unitID: units[0].id,
    startedAt: daysAgo(5),
    completedAt: daysAgo(5),
    modelUsed: "gpt-4",
    tokensUsed: 150,
    estimatedCost: 0.005,
    retryCount: 3,
    error: {
      code: "RATE_LIMIT",
      message: "OpenAI rate limit exceeded after 3 retries",
    } as any,
    metadata: JSON.stringify({ lastRetryAt: daysAgo(5) }),
    identityId: instructor1IdentityId,
  }),
]);

console.log("✅ Created 4 agent job records");

// ========================================================================
// SECTION 28e: Missing Join Tables (QuestionFile, WordFile, QuestionWord, DocumentWord, DocumentQuestion, UnitDocument, AssistantChatFile)
// ========================================================================
console.log("\n🔗 Creating additional join table relationships...");

const joinTablePromises = [];

// QuestionFile: Associate questions with image/audio files
const audioFile = files.find((f) => f!.name?.includes("cinematic"));
const imageFile = files.find((f) => f!.name?.includes("chloroplast"));
if (audioFile && questions[0]) {
  joinTablePromises.push(
    client.models.QuestionFile.create({
      questionID: questions[0].id,
      fileID: audioFile!.id,
    }),
  );
}
if (imageFile && questions[1]) {
  joinTablePromises.push(
    client.models.QuestionFile.create({
      questionID: questions[1].id,
      fileID: imageFile!.id,
    }),
  );
}

// WordFile: Associate words with audio files
const audioFile2 = files.find((f) => f!.name?.includes("descent"));
if (audioFile && words[0]) {
  joinTablePromises.push(
    client.models.WordFile.create({
      wordID: words[0].id,
      fileID: audioFile!.id,
    }),
  );
}
if (audioFile2 && words[1]) {
  joinTablePromises.push(
    client.models.WordFile.create({
      wordID: words[1].id,
      fileID: audioFile2!.id,
    }),
  );
}

// QuestionWord: Associate questions with related vocabulary
joinTablePromises.push(
  client.models.QuestionWord.create({
    questionID: questions[0].id,
    wordID: words[0].id,
  }),
  client.models.QuestionWord.create({
    questionID: questions[1].id,
    wordID: words[3].id,
  }),
  client.models.QuestionWord.create({
    questionID: questions[2].id,
    wordID: words[4].id,
  }),
);

// UnitDocument: Associate documents with units
if (documents[0]) {
  joinTablePromises.push(
    client.models.UnitDocument.create({
      unitID: units[1].id,
      documentID: documents[0].id,
    }),
  );
}
if (documents[1]) {
  joinTablePromises.push(
    client.models.UnitDocument.create({
      unitID: units[0].id,
      documentID: documents[1].id,
    }),
  );
}

// DocumentWord: Associate document vocabulary with word records
if (documents[0]) {
  joinTablePromises.push(
    client.models.DocumentWord.create({
      documentID: documents[0].id,
      wordID: words[3].id,
    }),
    client.models.DocumentWord.create({
      documentID: documents[0].id,
      wordID: words[4].id,
    }),
  );
}

// DocumentQuestion: Associate document questions with question records
if (documents[0]) {
  joinTablePromises.push(
    client.models.DocumentQuestion.create({
      documentID: documents[0].id,
      questionID: questions[1].id,
    }),
    client.models.DocumentQuestion.create({
      documentID: documents[0].id,
      questionID: questions[2].id,
    }),
  );
}

// AssistantChatFile: Associate the chat with relevant files
const chatRecord = chatResponse.data;
if (chatRecord && imageFile) {
  joinTablePromises.push(
    client.models.AssistantChatFile.create({
      chatID: chatRecord.id,
      fileID: imageFile!.id,
    }),
  );
}
if (chatRecord && jpnFile) {
  joinTablePromises.push(
    client.models.AssistantChatFile.create({
      chatID: chatRecord.id,
      fileID: jpnFile!.id,
    }),
  );
}

if (joinTablePromises.length > 0) {
  await Promise.all(joinTablePromises);
}
console.log(`✅ Created ${joinTablePromises.length} join table relationships`);

// ========================================================================
// SECTION 29: Student follow-up actions (instructor)
// ========================================================================
// Student memory is created in the student1 section (21c): StudentMemory is
// owned by the student, and only the student or an Admin can set that owner.
console.log("\n📝 Creating student follow-up action records...");

const initialActionResponse = await client.models.StudentActionRecord.create({
  studentId: student1OwnerSub,
  sectionID: sections[0].id,
  createdBy: TEST_USERS.instructor1.username,
  actionType: "follow-up",
  status: "planned",
  description:
    "Review pronunciation and sentence flow before the next Japanese greetings assignment.",
  targetDate: new Date(Date.now() + 4 * 86400000).toISOString(),
  outcome: "Continue practicing with a short warm-up routine.",
  followUp: "Re-check vocab recall in the next tutor session.",
  version: 1,
  createdAt: daysAgo(2),
  updatedAt: daysAgo(2),
});

const revisedActionResponse = await client.models.StudentActionRecord.create({
  studentId: student1OwnerSub,
  sectionID: sections[0].id,
  createdBy: TEST_USERS.instructor1.username,
  actionType: "follow-up",
  status: "in-progress",
  description:
    "Revise the pronunciation follow-up to focus on set phrases and listening checks.",
  targetDate: new Date(Date.now() + 3 * 86400000).toISOString(),
  outcome: "Short, targeted practice blocks are helping recall.",
  followUp: "Repeat with a 10-minute listening exercise before the next lesson.",
  version: 2,
  previousActionId: initialActionResponse.data?.id ?? null,
  createdAt: daysAgo(1),
  updatedAt: daysAgo(1),
});

console.log(
  `✅ Created action records for ${
    [initialActionResponse.data, revisedActionResponse.data].filter(Boolean).length
  } follow-ups`,
);

// ========================================================================
// SECTION 30: Student2 Data (Minimal - for empty/sparse states)
// ========================================================================
console.log("\n👤 Creating student2 data (sparse for empty-state testing)...");
await signOut();

let student2OwnerSub: string;
let student2Username: string;

try {
  await signInUser({
    username: TEST_USERS.student2.username,
    password: passwordFor(TEST_USERS.student2.username),
    signInFlow: "Password",
  });

  const session = await fetchAuthSession();
  student2OwnerSub = session.userSub!;
  student2Username =
    (session.tokens?.accessToken?.payload?.username as string | undefined) ||
    student2OwnerSub;
  console.log(`✅ Authenticated as student2 (sub: ${student2OwnerSub})`);
} catch (error: any) {
  console.error("❌ Failed to sign in as student2:", error.message);
  throw error;
}

// Student2 has minimal data - one XP log + StudentProfile with badge/streak/progress.
// Created by an admin with student2 as owner (students can't write these).
const student2Owner = `${student2OwnerSub}::${student2Username}`;
await signOut();
await signInUser({
  username: TEST_USERS.admin.username,
  password: passwordFor(TEST_USERS.admin.username),
  signInFlow: "Password",
});
await Promise.all([
  client.models.StudentXPLog.create({
    owner: student2Owner,
    studentId: student2OwnerSub,
    xpAmount: 50,
    reason: "HOMEWORK_SUBMITTED",
    sectionID,
    unitID: units[0].id,
  }),
  // Create StudentProfile with aggregated data (badges, streak, progress, skillProgress)
  client.models.StudentProfile.create({
    owner: student2Owner,
    studentId: student2OwnerSub,
    sectionID,
    studentName: "Chen, Liam",
    totalXP: 50,
    level: 1,
    currentStreak: 0,
    longestStreak: 3,
    lastActivityDate: daysAgo(5).split("T")[0],
    freezesRemaining: 0,
    freezesUsed: 0,
    badges: [
      { badgeType: "FIRST_SUBMISSION", awardedAt: daysAgo(8), sectionID },
    ] as any,
    // moduleId is the Section this student is enrolled in (jpn101) — 0 of 2
    // assignments done, matching the sparse/empty-state intent of this record.
    moduleProgress: [
      {
        moduleId: sections[0].id,
        completionPercent: 0,
        totalWorkbooks: 2,
        completedWorkbooks: 0,
        lastUpdatedAt: daysAgo(8),
      },
    ] as any,
    skillProgress: [{ skillId: skills[0].id, status: "AVAILABLE" }] as any,
  }),
  // Section progress feeds the instructor-only section leaderboard; profiles
  // are private to each student.
  client.models.SectionProgress.create({
    owner: student2Owner,
    studentId: student2OwnerSub,
    sectionId: sections[0].id,
    instructorGroup: JPN101_INSTRUCTORS,
    studentName: "Chen, Liam",
    totalXP: 50,
    level: 1,
    currentStreak: 0,
    longestStreak: 3,
    lastActivityDate: daysAgo(5).split("T")[0],
    freezesRemaining: 0,
    freezesUsed: 0,
    badges: [
      { badgeType: "FIRST_SUBMISSION", awardedAt: daysAgo(8), sectionID },
    ] as any,
    completedAssignments: 0,
    nailedItCount: 0,
    lastUpdated: daysAgo(5),
  }),
]);

// Student2 joins Phoenix Writers through the squad function, the same way
// the app does it (students can't write squads directly).
await signOut();
await signInUser({
  username: TEST_USERS.student2.username,
  password: passwordFor(TEST_USERS.student2.username),
  signInFlow: "Password",
});
const { errors: joinErrors } = await client.mutations.squadAction({
  action: "joinSquad",
  args: JSON.stringify({ squadId: squads[1].id }),
});
if (joinErrors?.length) {
  console.warn("  ⚠ student2 could not join Phoenix Writers:", joinErrors[0]?.message);
}

console.log("✅ Created minimal student2 gamification data");

// ========================================================================
// SECTION: Admin creates global PlatformSettings
// ========================================================================
console.log("\n🔐 Signing in as admin to create global PlatformSettings...");

await signOut();
await signInUser({
  username: TEST_USERS.admin.username,
  password: passwordFor(TEST_USERS.admin.username),
  signInFlow: "Password",
});

const adminSession = await fetchAuthSession();
console.log(`✅ Authenticated as admin (sub: ${adminSession.userSub})`);

// PlatformSettings was created earlier, before Thoth analysis.

// ========================================================================
// SECTION: Seed Analytics Summary Data (30 days of mock data)
// ========================================================================
console.log("\n📈 Creating analytics summary seed data...");

// AnalyticsSummary is Admins-only for writes, so this runs inside the admin
// session above. Fail fast rather than surfacing opaque NoSignedUser errors
// from every concurrent write.
if (!adminSession.tokens?.accessToken) {
  throw new Error("Admin session has no tokens for analytics seeding");
}

function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const analyticsSeedData: Schema["AnalyticsSummary"]["createType"][] = [];
const analyticsNow = new Date();
for (let i = 29; i >= 0; i--) {
  const d = new Date(analyticsNow);
  d.setDate(d.getDate() - i);
  const dateStr = d.toISOString().split("T")[0];

  // Weekend days have lower engagement
  const isWeekend = d.getDay() === 0 || d.getDay() === 6;
  const dauBase = isWeekend ? 5 : 20;
  const dau = randomBetween(dauBase, dauBase + 15);
  const sessions = randomBetween(dau, dau * 3);
  const pageViews = randomBetween(sessions * 3, sessions * 8);
  const gradesSubmitted = randomBetween(isWeekend ? 2 : 8, isWeekend ? 8 : 25);
  const workbooksStarted = gradesSubmitted + randomBetween(2, 8);
  const avgAccuracy = randomBetween(65, 95);
  const avgSessionMs = randomBetween(180_000, 900_000); // 3-15 min
  const avgEngagedMs = randomBetween(120_000, 600_000); // 2-10 min per grade

  // Platform-wide summary (no sectionId)
  analyticsSeedData.push({
    date: dateStr,
    scope: "platform",
    scopeId: "all",
    dailyActiveUsers: dau,
    totalPageViews: pageViews,
    totalSessions: sessions,
    avgSessionDurationMs: avgSessionMs,
    totalEngagedTimeMs: avgEngagedMs * gradesSubmitted,
    avgEngagedTimeMs: avgEngagedMs,
    gradesSubmitted,
    avgAccuracy,
    workbooksStarted,
    workbooksCompleted: gradesSubmitted,
    studentChatMessagesSent: randomBetween(4, 30),
    instructorChatMessagesSent: randomBetween(1, 10),
    documentsAnalyzed: randomBetween(0, 5),
    topPages: JSON.stringify([
      { path: "/workbook", views: randomBetween(20, 80) },
      { path: "/", views: randomBetween(15, 50) },
      { path: "/skills", views: randomBetween(5, 30) },
      { path: "/section", views: randomBetween(5, 20) },
    ]),
  });

  // Per-section summaries — each section gets proportional subset of platform data
  for (const section of sections) {
    const sectionDau = randomBetween(
      Math.max(1, Math.floor(dau * 0.3)),
      Math.floor(dau * 0.6),
    );
    const sectionGrades = randomBetween(
      Math.max(1, Math.floor(gradesSubmitted * 0.2)),
      Math.floor(gradesSubmitted * 0.5),
    );
    const sectionStarted = sectionGrades + randomBetween(1, 3);
    const sectionEngagedMs = randomBetween(120_000, 600_000);

    analyticsSeedData.push({
      date: dateStr,
      scope: "section",
      scopeId: section.id,
      sectionId: section.id,
      dailyActiveUsers: sectionDau,
      totalPageViews: randomBetween(sectionDau * 3, sectionDau * 8),
      totalSessions: randomBetween(sectionDau, sectionDau * 2),
      avgSessionDurationMs: randomBetween(180_000, 600_000),
      totalEngagedTimeMs: sectionEngagedMs * sectionGrades,
      avgEngagedTimeMs: sectionEngagedMs,
      gradesSubmitted: sectionGrades,
      avgAccuracy: randomBetween(60, 98),
      workbooksStarted: sectionStarted,
      workbooksCompleted: sectionGrades,
      studentChatMessagesSent: randomBetween(1, 12),
      instructorChatMessagesSent: randomBetween(0, 4),
      documentsAnalyzed: randomBetween(0, 2),
      topPages: JSON.stringify([
        { path: "/workbook", views: randomBetween(5, 30) },
        { path: `/section/${section.id}`, views: randomBetween(3, 15) },
      ]),
    });
  }
}

const ANALYTICS_BATCH_SIZE = 10;
const analyticsErrors: unknown[] = [];
const analyticsSummaries: Schema["AnalyticsSummary"]["type"][] = [];
for (let i = 0; i < analyticsSeedData.length; i += ANALYTICS_BATCH_SIZE) {
  const batch = await Promise.all(
    analyticsSeedData
      .slice(i, i + ANALYTICS_BATCH_SIZE)
      .map((input) => client.models.AnalyticsSummary.create(input)),
  );
  for (const response of batch) {
    if (response.errors?.length) analyticsErrors.push(...response.errors);
    if (response.data) analyticsSummaries.push(response.data);
  }
}
if (analyticsErrors.length > 0) {
  console.warn(
    `  ⚠ ${analyticsErrors.length} analytics summary write error(s):`,
    JSON.stringify(analyticsErrors.slice(0, 3), null, 2),
  );
}
console.log(
  `✅ Created ${analyticsSummaries.length}/${analyticsSeedData.length} analytics summary records (30 days, platform + per-section)`,
);

await signOut();

// ========================================================================
// SUMMARY
// ========================================================================
console.log("\n✨ Seed data generation complete!");
console.log("\n📊 Summary:");
console.log(`   • ${words.length} vocabulary words (with audio)`);
console.log(
  `   • ${questions.length} practice questions (with audio/thumbnails)`,
);
console.log(
  `   • ${units.length} curriculum units (with featuredImage/thumbnail)`,
);
console.log(
  `   • ${sections.length} class sections (with featuredImage/thumbnail)`,
);
console.log(`   • ${assignments.length} assignments`);
console.log(`   • ${grades.length} grade submissions`);
console.log(`   • ${files.length} file metadata records (including audio)`);
console.log(`   • ${documents.length} document records`);
console.log(
  `   • ${documents.length > 0 ? "1" : "0"} parsed content record(s)`,
);
console.log("   • 1 user settings record");
console.log(`   • ${xpLogs.length + 1} XP logs (student1 + student2)`);
console.log("   • 2 student profiles (aggregated badges, streak, progress)");
console.log("   • 3 section progress records");
console.log(
  `   • ${squads.length} squads with crest SVG, images, members & posts`,
);
console.log(`   • ${skills.length} skills with progress`);
console.log("   • 2 content locks");
console.log("   • 4-chapter Tokyo Quest campaign (with images)");
console.log(`   • ${badges.length} badge definitions`);
console.log("   • 4 notification records");
console.log("   • 4 agent job records");
console.log(`   • ${easterEggs.length} easter eggs`);
console.log(`   • ${practiceSessions.length} practice sessions`);
console.log("   • 1 instructor insight");
console.log("   • 1 homework room + 3 workbook comments");
console.log("   • 1 AI chat session + 2 feedback records");
console.log(`   • ${joinTablePromises.length} join table relationships`);
console.log("   • 1 student memory + 1 unit memory");
console.log("   • 1 global PlatformSettings (admin-owned)");
console.log(`   • ${analyticsSummaries.length} analytics summary records`);
console.log("\n🔐 Test Users Created:");
console.log("   Admin: admin@example.com");
console.log("   Instructors: instructor1@example.com, instructor2@example.com");
console.log("   Students: student1@example.com, student2@example.com");
console.log("\n🎯 Next Steps:");
console.log("   1. Run integration tests: npm run test:integration");
console.log("   2. Start development: npm run dev");
console.log("   3. Sign in with any test user to begin testing");
console.log("   4. student1 has rich data (badges, streaks, XP, squad leader)");
console.log("   5. student2 has minimal data (test empty/sparse UI states)\n");


// ========================================================================
// EXPORT: Write seed IDs to a fixture file for integration tests
// ========================================================================
console.log("\n📝 Writing seed data IDs to test fixture...");

const seedFixture = {
  generatedAt: new Date().toISOString(),
  users: {
    admin: {
      username: TEST_USERS.admin.username,
      sub: adminSession.userSub,
      group: TEST_USERS.admin.group,
    },
    instructor1: {
      username: TEST_USERS.instructor1.username,
      sub: instructor1OwnerSub,
      identityId: instructor1IdentityId,
      group: TEST_USERS.instructor1.group,
    },
    instructor2: {
      username: TEST_USERS.instructor2.username,
      group: TEST_USERS.instructor2.group,
    },
    student1: {
      username: TEST_USERS.student1.username,
      sub: student1OwnerSub,
      identityId: student1IdentityId,
      group: TEST_USERS.student1.group,
    },
    student2: {
      username: TEST_USERS.student2.username,
      group: TEST_USERS.student2.group,
    },
  },
  words: words.map((w) => ({
    id: w.id,
    phrase: w.phrase,
    pronunciation: w.pronunciation,
    definition: w.definition,
  })),
  questions: questions.map((q) => ({
    id: q.id,
    prompt: q.prompt,
    answer: q.answer,
  })),
  units: units.map((u) => ({ id: u.id, name: u.name, status: u.status })),
  sections: sections.map((s) => ({ id: s.id, name: s.name, code: s.code })),
  assignments: assignments.map((a) => ({
    id: a.id,
    sectionID: a.sectionID,
    unitID: a.unitID,
  })),
  thoth: thothSeedFixture ?? {
    fileId: "",
    documentId: "",
    parsedContentId: "",
    nlp: {
      fileId: "",
      documentId: "",
      parsedContentId: "",
      extractionReport: "test/integration/thoth/nlp-extraction-report.json",
    },
    sectionId: "",
    units: {
      orientation: "",
      trumps: "",
      small: "",
      courts: "",
      glossary: "",
      aces: "",
      counterchange: "",
      colourScales: "",
    },
    wordIdsByTerm: {},
    questionIdsByCardField: {},
    callResponse: { audioManifest: "test/fixtures/thoth/audio-manifest.json" },
    extractionReport: "test/integration/thoth/extraction-report.json",
  },
  grades: grades.map((g) => ({
    id: g.id,
    unitID: g.unitID,
    sectionID: g.sectionID,
    complete: g.complete,
  })),
  files: files.map((f) => ({
    id: f!.id,
    name: f!.name,
    path: f!.path,
    mimeType: f!.mimeType,
  })),
  documents: documents.map((d) => ({
    id: d!.id,
    filename: d!.filename,
    s3Key: d!.s3Key,
    status: d!.status,
  })),
  analyticsSummaries: analyticsSummaries.map((a) => ({
    id: a.id,
    date: a.date,
    scope: a.scope,
    scopeId: a.scopeId,
    dailyActiveUsers: a.dailyActiveUsers,
    gradesSubmitted: a.gradesSubmitted,
    avgAccuracy: a.avgAccuracy,
  })),
  squads: squads.map((g) => ({ id: g.id, name: g.name })),
  skills: skills.map((s) => ({ id: s.id, title: s.title })),
  badges: badges.map((b) => ({
    id: b.id,
    title: b.title,
    category: b.category,
  })),
  xpLogs: xpLogs.map((x) => ({
    id: x.id,
    studentId: x.studentId,
    xpAmount: x.xpAmount,
    reason: x.reason,
  })),
  challenges: [
    ch1Response.data,
    ch2Response.data,
    ch3Response.data,
    ch4Response.data,
  ]
    .filter(Boolean)
    .map((c) => ({
      id: c!.id,
      title: c!.title,
      chapterOrder: c!.chapterOrder,
      active: c!.active,
    })),
  notifications: notifications.map((n) => ({
    id: n.id,
    type: n.type,
    category: n.category,
    title: n.title,
  })),
  easterEggs: easterEggs.map((e) => ({
    id: e.id,
    trigger: e.trigger,
    triggerValue: e.triggerValue,
  })),
  practiceSessions: practiceSessions.map((p) => ({
    id: p.id,
    unitID: p.unitID,
    drillType: p.drillType,
    complete: p.complete,
  })),
  homeworkRoom: homeworkRoom
    ? { id: homeworkRoom.id, code: homeworkRoom.code }
    : null,
  platformSettings: gsResponse.data ? { id: gsResponse.data.id } : null,
};

// The seed signed out after the analytics section, but Document and
// ParsedContent reads need the owning instructor's session.
if (pendingAnalysisCaptures.length > 0) {
  await signInUser({
    username: TEST_USERS.instructor1.username,
    password: passwordFor(TEST_USERS.instructor1.username),
    signInFlow: "Password",
  });
  await captureAnalysisSnapshots();
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(__dirname, "../../test/integration/seed-data.json");
await writeFile(fixturePath, JSON.stringify(seedFixture, null, 2));
console.log(`✅ Seed fixture written to: ${fixturePath}`);

// Sign out
console.log("\n🔓 Signing out...");
await signOut();
console.log("✅ Signed out");
