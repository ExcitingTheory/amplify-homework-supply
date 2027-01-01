import { a, defineData, type ClientSchema } from "@aws-amplify/backend";
import { computeBootstrapPhases } from "../custom/dataStackWaveOrder/resource";
import { openaiHandler } from "../functions/openai/resource";
import { sectionHandler } from "../functions/section/resource";
import { embeddingsHandler } from "../functions/embeddings/resource";
import { moderationHandler } from "../functions/moderation/resource";
import { documentAnalysisHandler } from "../functions/documentAnalysis/resource";
import { documentAnalysisWorkflowHandler } from "../functions/documentAnalysisWorkflow/resource";

import { mediaConvertHandler } from "../functions/mediaConvert/resource";
import { imageProcessHandler } from "../functions/imageProcess/resource";
import { documentThumbnailHandler } from "../functions/documentThumbnail/resource";
import { gamificationHandler } from "../functions/gamification/resource";
import { peerReviewAIHandler } from "../functions/peerReviewAI/resource";
import { generatePracticeDrillHandler } from "../functions/generatePracticeDrill/resource";
import { publishUnitHandler } from "../functions/publishUnit/resource";
import { rebuildNgramIndexHandler } from "../functions/rebuildNgramIndex/resource";
import { recycleBinHandler } from "../functions/recycleBin/resource";
import { gradeRollupStreamHandler } from "../functions/gradeRollupStream/resource";
import { collabSessionHandler } from "../functions/collabSession/resource";
import { collabHistoryHandler } from "../functions/collabHistory/resource";
import { collabCompactorHandler } from "../functions/collabCompactor/resource";

/**
 * Amplify Gen 2 Data Schema
 *
 * Migrated from Gen 1 GraphQL schema with simplified/consolidated fields:
 * - EmbeddingInfo type consolidates embedding fields
 * - ModerationInfo type consolidates moderation fields
 * - File-based organization by domain
 *
 * Note: Streaming operations (chatStream, contentCompletionStream, suggestBlocksStream)
 * are handled via HTTP API endpoints in amplify/backend.ts, not GraphQL mutations.
 *
 * Gen 2 Notes:
 * - Use hasOne/belongsTo for one-to-many relationships
 * - Many-to-many: explicit join tables (UnitFile, UnitWord, etc.)
 * - Authorization: allow.owner(), allow.group('name'), allow.authenticated()
 */

// ============================================================================
// ENUMS & SHARED TYPES
// ============================================================================

const PublishedStatus = a.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

const CollaboratorPermission = a.enum(["READ", "EDIT"]);

const FileProtectionLevels = a.enum(["PUBLIC", "PRIVATE", "PROTECTED"]);

const AiContentType = a.enum([
  "CHAT_MESSAGE",
  "CONTENT_COMPLETION",
  "AUDIO_GENERATION",
  "IMAGE_GENERATION",
  "DOCUMENT_ANALYSIS",
  "VOCABULARY_EXTRACTION",
  "TRANSCRIPTION",
  "IMAGE_DESCRIPTION",
  "GRADING_FEEDBACK",
  "BLOCK_SUGGESTION",
]);

const AiFeedbackType = a.enum(["POSITIVE", "NEGATIVE"]);

const AiFeedbackReason = a.enum([
  "INCORRECT",
  "INCOMPLETE",
  "INAPPROPRIATE",
  "NOT_HELPFUL",
  "IRRELEVANT",
  "POOR_QUALITY",
  "OTHER",
]);

const PracticeDrillType = a.enum([
  "MIXED",
  "VOCABULARY",
  "COMPREHENSION",
  "REVIEW",
]);

const NotificationType = a.enum([
  "ASSIGNMENT_NEW",
  "ASSIGNMENT_DUE_SOON",
  "ASSIGNMENT_DUE_NOW",
  "GRADE_RECEIVED",
  "PEER_REVIEW_COMPLETE",
  "PEER_REVIEW_INVITE",
  "PRACTICE_SESSION_INVITE",
  "WORKBOOK_SESSION_INVITE",
  "HOMEWORK_ROOM_OPENED",
  "XP_MILESTONE",
  "LEVEL_UP",
  "BADGE_EARNED",
  "BADGE_LOST",
  "DEBUFF_APPLIED",
  "DEBUFF_EXPIRED",
  "STREAK_MILESTONE",
  "STREAK_AT_RISK",
  "PERSONAL_BEST",
  "CHALLENGE_STARTED",
  "CHALLENGE_ENDING_SOON",
  "CHALLENGE_COMPLETED",
  "SQUAD_POST_NEW",
  "SQUAD_MEMBER_JOINED",
  "SQUAD_METADATA_UPDATED",
  "SQUAD_INVITE",
  "GUILD_POST_NEW",
  "GUILD_MEMBER_JOINED",
  "CHAT_MENTION",
  "CHAT_NEW_MESSAGE",
  "MODERATION_FLAGGED",
  "SYSTEM_ANNOUNCEMENT",
  "SYSTEM_MAINTENANCE",
]);

const NotificationCategory = a.enum([
  "ASSIGNMENT",
  "COLLABORATION",
  "GAMIFICATION",
  "MODERATION",
  "SQUAD",
  "GUILD",
  "CHAT",
  "SYSTEM",
]);

// Phase 6 — CloudFront signed cookie values returned by getUnitsCdnCookie
const CdnCookies = a.customType({
  policy: a.string().required(),
  signature: a.string().required(),
  keyPairId: a.string().required(),
});

const CollabSessionRoom = a.customType({
  docKey: a.string().required(),
  mode: a.string().required(),
});

const CollabSession = a.customType({
  ticket: a.string().required(),
  signature: a.string().required(),
  expiresAt: a.integer().required(),
  rooms: a.ref("CollabSessionRoom").array().required(),
  endpoint: a.string().required(),
  authorizerName: a.string().required(),
  tokenKeyName: a.string().required(),
});

// Short-lived S3 GET URLs for binary collaboration history (no bytes in GraphQL).
const CollabHistory = a.customType({
  manifestUrl: a.string(),
  checkpointUrl: a.string(),
  segmentUrls: a.string().required().array().required(),
  logUrls: a.string().required().array().required(),
  stateVector: a.integer().required().array().required(),
  nextLogCursor: a.string(),
  hasMoreLogs: a.boolean().required(),
  expiresAt: a.float().required(),
});

// Consolidated types for DRY principles
const EmbeddingInfo = a.customType({
  // Vector data moved to S3: private/{identityId}/embeddings/{model}/{id}.json
  model: a.string(),
  dimensions: a.integer(),
  version: a.timestamp(), // Cache key — fetch from S3 when version changes
  wordCount: a.integer(),
  pageCount: a.integer(), // Number of page embeddings (for multi-page files)
});

const ModerationInfo = a.customType({
  status: a.string(), // "pending", "approved", "flagged"
  flags: a.json(),
  checkedAt: a.datetime(),
});

// @ts-ignore - used via a.ref() string references in schema returns
const Choice = a.customType({
  choice: a.string(),
  correct: a.boolean(),
});

// ============================================================================
// PHASE 1: TYPED CUSTOM TYPES (replace a.json() usage)
// ============================================================================

// --- Gamification settings custom types ---
const LevelThreshold = a.customType({
  level: a.integer().required(),
  xpRequired: a.integer().required(),
  title: a.string(), // Optional custom title for this level (e.g., "Apprentice", "Master")
});

const BadgeConfig = a.customType({
  badgeType: a.string().required(),
  enabled: a.boolean().required(),
  // Override criteria thresholds per section
  thresholdOverride: a.integer(),
});

const CustomBadgeDefinition = a.customType({
  id: a.string().required(),
  title: a.string().required(),
  description: a.string(),
  icon: a.string(), // URL or emoji
  shape: a.string(), // "circle" | "hexagon" | "shield" | "diamond"
  rarity: a.string(), // "common" | "uncommon" | "rare" | "epic" | "legendary"
  category: a.string(),
  criteria: a.json(), // Evaluation criteria object
  isAnti: a.boolean(), // Whether this is an anti-badge
  autoEvaluate: a.boolean(),
});

// Recurring weekly class meeting time — used to compute accurate "next class" due dates
const ClassScheduleEntry = a.customType({
  dayOfWeek: a.integer().required(), // 0 = Sunday .. 6 = Saturday
  startTime: a.string().required(), // 24-hour local time, "HH:mm"
  endTime: a.string(), // 24-hour local time, "HH:mm"
});

const SectionSchool = a.customType({
  name: a.string().required(),
  address: a.string().required(),
});

const SectionLocation = a.customType({
  school: a.ref("SectionSchool"),
  campus: a.string(),
  buildingName: a.string(),
  roomNumber: a.string(),
});

const LateAssignmentStatus = a.enum(["PENDING", "KEPT", "DROPPED"]);

const TimingPattern = a.customType({
  id: a.string().required(),
  name: a.string().required(),
  availableFromAnchor: a.enum(["CLASS_START", "CLASS_END", "CUSTOM"]),
  availableFromOffsetMinutes: a.integer(),
  availableUntilAnchor: a.enum([
    "CLASS_END",
    "END_OF_DAY",
    "END_OF_WEEK",
    "CUSTOM",
  ]),
  availableUntilOffsetMinutes: a.integer(),
  allowLateCompletion: a.boolean(),
});

// Reusable planning position. Actual learner work remains an Assignment.
const AssignmentSlot = a.customType({
  id: a.string().required(),
  name: a.string(),
  week: a.integer().required(),
  meetingIndex: a.integer(),
  dueDate: a.datetime(),
  timingPatternId: a.string(),
});

const SectionGamificationConfig = a.customType({
  // Feature toggles — null means "use platform default"
  xpEnabled: a.boolean(), // Toggle XP earning and display (default: platform)
  leaderboardEnabled: a.boolean(), // Toggle leaderboard visibility (default: platform)
  badgesEnabled: a.boolean(), // Toggle badge awarding (default: platform)
  antiBadgesEnabled: a.boolean(), // Toggle anti-badge awarding (default: platform)
  easterEggsEnabled: a.boolean(), // Toggle easter egg discovery (default: platform)
  groupChallengesEnabled: a.boolean(), // Toggle group/boss battle challenges (default: platform)
  squadsEnabled: a.boolean(), // Toggle squad formation (default: platform)
  skillTreesEnabled: a.boolean(), // Toggle skill tree progression (default: platform)
  streaksEnabled: a.boolean(), // Toggle streak tracking (default: platform)
  collaborativePracticeEnabled: a.boolean(), // Toggle collaborative drill mode (default: platform)
  cosmeticsEnabled: a.boolean(), // Toggle avatar/cosmetic unlocks (default: platform)
  contentLocksEnabled: a.boolean(), // Toggle XP/badge-gated content locks (default: platform)
  // Streak settings
  streakFreezesAllowed: a.integer(), // Per-section freeze cap override
  // Badge configuration — which badge types are active in this section
  badgeConfigs: a.ref("BadgeConfig").array(),
  // Custom badge definitions — instructor-created badges for this section
  customBadges: a.ref("CustomBadgeDefinition").array(),
});

// --- Gamification aggregates ---
const BadgeEntry = a.customType({
  badgeType: a.string().required(),
  sourceId: a.string(),
  awardedAt: a.datetime(),
  sectionID: a.string(),
  unitID: a.string(),
  count: a.integer(),
  isAnti: a.boolean(),
});

const ModuleProgressEntry = a.customType({
  moduleId: a.string().required(),
  completionPercent: a.float().required(),
  totalWorkbooks: a.integer(),
  completedWorkbooks: a.integer(),
  lastUpdatedAt: a.datetime(),
});

const PersonalBestEntry = a.customType({
  unitID: a.string().required(),
  bestScore: a.float().required(),
  achievedAt: a.datetime(),
  previousBest: a.float(),
});

const SkillProgressEntry = a.customType({
  skillId: a.string().required(),
  status: a.string().required(), // LOCKED | AVAILABLE | IN_PROGRESS | MASTERED
});

const UnitMemoryEntry = a.customType({
  unitID: a.string().required(),
  weakConcepts: a.string().array(),
  strongConcepts: a.string().array(),
  totalAttempts: a.integer(),
  averageAccuracy: a.float(),
  reviewPriority: a.float(),
  lastPracticedAt: a.datetime(),
});

const SquadMember = a.customType({
  studentId: a.string().required(),
  role: a.string(), // LEADER | MEMBER
  joinedAt: a.datetime(),
  // Denormalized avatar config — synced from StudentProfile on rebuild
  avatarStyle: a.string(),
  avatarOverrides: a.json(),
  avatarSeed: a.string(),
});

const SquadPostEntry = a.customType({
  authorId: a.string().required(),
  title: a.string().required(),
  data: a.string(),
  createdAt: a.datetime(),
});

const ChallengeContribution = a.customType({
  studentId: a.string().required(),
  xpContributed: a.integer().required(),
  contributedAt: a.datetime(),
});

const CosmeticRewardEntry = a.customType({
  /** Type of cosmetic: ring | title | border | flair | style | theme */
  type: a.string().required(),
  /** Value: preset name, display text, style tier key, or theme key */
  value: a.string().required(),
  /** Duration in hours. null = permanent */
  durationHours: a.integer(),
  /** When this cosmetic was awarded */
  awardedAt: a.datetime(),
  /** When it expires (null = permanent) */
  expiresAt: a.datetime(),
  /** Source challenge/badge that granted it */
  sourceId: a.string(),
  /** Human-readable label for UI display */
  label: a.string(),
});

const SquadRecapEntry = a.customType({
  challengeId: a.string().required(),
  challengeTitle: a.string(),
  recap: a.string().required(),
  rivalSquadId: a.string(),
  rivalSquadName: a.string(),
  performance: a.string(),
  generatedAt: a.datetime(),
});

const EasterEggDiscoveryEntry = a.customType({
  studentId: a.string().required(),
  discoveredAt: a.datetime(),
});

const EasterEggProfileEntry = a.customType({
  easterEggId: a.string().required(),
  discoveredAt: a.datetime(),
  xpReward: a.integer(),
});

// --- Document analysis ---
// A further place a term appears, where its definition or surrounding text differs
// from the entry's own, so each can be shown in context.
const VocabularyOccurrence = a.customType({
  definition: a.string(),
  contexts: a.string().array(), // Each passage showing this sense, in page order
  pages: a.integer().array(), // The pages this sense appears on, ascending
});

// A reviewer's corrections, kept apart from what the analysis extracted so
// editing never overwrites the source text or its occurrences.
const VocabularyEdit = a.customType({
  word: a.string(),
  definition: a.string(),
  context: a.string(),
});

const VocabularyEntry = a.customType({
  word: a.string().required(),
  definition: a.string(),
  context: a.string(),
  pages: a.integer().array(), // Every page the entry appeared on, ascending; the first is where it first appears
  wordID: a.id(), // The Word this entry was imported as; set by the importer
  occurrences: a.ref("VocabularyOccurrence").array(), // Each sense of the term, with the passages and pages showing it
  edited: a.ref("VocabularyEdit"), // Reviewer corrections; these win over the extracted fields
});

const SummaryEntry = a.customType({
  title: a.string().required(),
  content: a.string(),
  pageRange: a.string(),
});

const CourseOutlineEntry = a.customType({
  unitId: a.id().required(),
  name: a.string().required(),
  number: a.float(),
  summary: a.string(),
  vocabularyCount: a.integer(),
  questionCount: a.integer(),
  fileCount: a.integer(),
  documentSummaries: a.string(),
});

const ObjectiveEntry = a.customType({
  objective: a.string().required(),
  bloomLevel: a.string(),
});

const ConceptEntry = a.customType({
  concept: a.string().required(),
  description: a.string(),
  relatedVocabulary: a.string().array(),
});

const QuestionEntry = a.customType({
  prompt: a.string(),
  answer: a.string(),
  hint: a.string(),
  questionType: a.string(),
  difficulty: a.string(),
  pages: a.integer().array(), // Every page the entry appeared on, ascending; the first is where it first appears
  questionID: a.id(), // The Question this entry was imported as; set by the importer
  subject: a.string(),
  field: a.string(),
  sourceText: a.string(),
  accept: a.string().array(),
});

const PendingMediaEntry = a.customType({
  filename: a.string().required(),
  mimeType: a.string().required(),
  s3Key: a.string().required(),
  size: a.integer().required(),
  description: a.string(),
  approved: a.boolean(),
});

// --- Practice / Insights ---
const SourcesEnabled = a.customType({
  vocabulary: a.boolean(),
  questions: a.boolean(),
  text: a.boolean(),
});

const CoverageSnapshot = a.customType({
  total: a.integer(),
  covered: a.integer(),
});

const BlockBreakdown = a.customType({
  vocabulary: a.float(),
  questions: a.float(),
  text: a.float(),
});

// --- Document processing ---
const ResumeState = a.customType({
  lastProcessedPage: a.integer(),
  accumulatedPages: a.integer(),
  totalPages: a.integer(),
});

// --- Grading ---
const CurveSettings = a.customType({
  unitID: a.string().required(),
  method: a.string().required(), // scale-to-top | linear-adjustment
});

// Late-submission policy — presence of a percent field implies that penalty is
// active (no separate enabled flags). acceptLateWork: false auto-resolves the
// submission to lateStatus DROPPED instead of the legacy manual PENDING review.
const LatePolicy = a.customType({
  acceptLateWork: a.boolean(), // false = auto-DROPPED; true/unset = auto-KEPT
  scorePenaltyPercent: a.float(), // 0-100 — unset means no score penalty
  xpPenaltyPercent: a.float(), // 0-100 — unset means no XP penalty; 100 = no XP
});

const LatePolicyOverride = a.customType({
  unitID: a.string().required(),
  acceptLateWork: a.boolean(),
  scorePenaltyPercent: a.float(),
  xpPenaltyPercent: a.float(),
});

// Grade-aggregation method — which stat across a student's attempts counts as
// "the" grade for an assignment: MIN | MAX | AVG | MEDIAN. Per-assignment
// override by unitID; unset falls back to Section.gradeAggregationMethod,
// which itself falls back to MAX (legacy "highest attempt" behavior).
const GradeAggregationOverride = a.customType({
  unitID: a.string().required(),
  method: a.string().required(), // MIN | MAX | AVG | MEDIAN
});

// --- Workbook comments ---
const CommentReply = a.customType({
  authorId: a.string().required(),
  content: a.string().required(),
  createdAt: a.datetime(),
});

// --- Agent job ---
const JobError = a.customType({
  message: a.string(),
  code: a.string(),
  stack: a.string(),
  timestamp: a.datetime(),
});

// --- Student memory ---
const ConceptStrength = a.customType({
  concept: a.string().required(),
  sourceType: a.string(),
  frequency: a.integer(),
  lastSeen: a.datetime(),
});

const ConfusionPair = a.customType({
  conceptA: a.string().required(),
  conceptB: a.string().required(),
  frequency: a.integer(),
});

// --- Report Card (grade rollup stats) ---
const GradeStats = a.customType({
  min: a.float().required(),
  max: a.float().required(),
  avg: a.float().required(),
  count: a.integer().required(),
});

const TimeStats = a.customType({
  min: a.integer().required(), // fastest completion (ms)
  max: a.integer().required(), // slowest completion (ms)
  avg: a.integer().required(), // mean completion time (ms)
  count: a.integer().required(),
});

const ReportCard = a.customType({
  gradeStats: a.ref("GradeStats"),
  timeStats: a.ref("TimeStats"),
  lastUpdated: a.datetime(),
});

// ============================================================================
// MAIN SCHEMA DEFINITION
// ============================================================================

/**
 * CloudFormation caps a single deploy operation at 2500 total nested-stack
 * resource changes. This schema's full model set exceeds that on a from-
 * scratch deploy — even after excluding relation-free "isolated" models.
 * When AMPLIFY_BOOTSTRAP_PHASE=<N> (1-indexed) and AMPLIFY_BOOTSTRAP_TOTAL_PHASES=<T>
 * are both set, only models assigned to cumulative phase N (see
 * computeBootstrapPhases) are included — connected components (models
 * linked by hasMany/hasOne/belongsTo/manyToMany) are never split across
 * phases, and each phase is a strict superset of the previous one, so later
 * phases only ever ADD models, never touching already-created resources.
 * See scripts/deploy-bootstrap.mjs for the multi-phase orchestration.
 */
function filterSchemaForBootstrapPhase<T extends Record<string, unknown>>(
  schemaDefinition: T,
): T {
  const phase = Number(process.env.AMPLIFY_BOOTSTRAP_PHASE);
  const totalPhases = Number(process.env.AMPLIFY_BOOTSTRAP_TOTAL_PHASES);
  if (
    !Number.isInteger(phase) ||
    !Number.isInteger(totalPhases) ||
    phase < 1 ||
    totalPhases < 1 ||
    phase > totalPhases
  ) {
    return schemaDefinition;
  }
  const phases = computeBootstrapPhases(totalPhases);
  const includedModels = phases[phase - 1];
  // Models that already exist in the deployed stack must never be dropped: removing
  // a model deletes its DynamoDB table and all data. deploy-bootstrap.mjs passes the
  // deployed model names so a phase can only ever add models to an existing stack.
  const keptModels = new Set(
    (process.env.AMPLIFY_BOOTSTRAP_KEEP_MODELS ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
  );
  const filtered = { ...schemaDefinition } as Record<string, unknown>;
  for (const key of Object.keys(filtered)) {
    // Only ever remove known model names — custom types/mutations/queries
    // are never keys returned by computeBootstrapPhases, so they're kept.
    const isModel = phases[totalPhases - 1].has(key);
    if (isModel && !includedModels.has(key) && !keptModels.has(key)) {
      delete filtered[key];
    }
  }
  return filtered as T;
}

const rawSchemaDefinition = {
  // ========================================================================
  // CUSTOM TYPES FOR LAMBDA FUNCTION RETURNS
  // ========================================================================

  StudentInfo: a.customType({
    id: a.id().required(),
    name: a.string(),
    email: a.string(),
  }),

  PageEmbedding: a.customType({
    page: a.integer().required(),
    embedding: a.float().array().required(),
    text: a.string(),
  }),

  EmbeddingResult: a.customType({
    embedding: a.float().array().required(),
    model: a.string().required(),
    dimensions: a.integer().required(),
    tokenCount: a.integer().required(),
    error: a.string(),
  }),

  ModerationResult: a.customType({
    flagged: a.boolean().required(),
    categories: a.json().required(), // OpenAI moderation categories
    categoryScores: a.json().required(),
    model: a.string().required(),
    error: a.string(),
    transcript: a.string(), // Populated for audio moderation (Whisper output)
  }),

  AnalyzeDocumentResult: a.customType({
    success: a.boolean().required(),
    fileID: a.id().required(),
    documentID: a.id(),
    responseId: a.string(),
    pageCount: a.integer(),
    progress: a.string(),
    message: a.string(),
  }),

  CancelDocumentAnalysisResult: a.customType({
    success: a.boolean().required(),
    fileID: a.id().required(),
    documentID: a.id(),
    message: a.string(),
  }),

  ApproveMediaResult: a.customType({
    success: a.boolean().required(),
    parsedContentID: a.id().required(),
    approvedCount: a.integer(),
    message: a.string(),
  }),

  GenerateEmbeddingsResult: a.customType({
    success: a.boolean().required(),
    fileID: a.id().required(),
    documentID: a.id(),
    embeddingCount: a.integer(),
    message: a.string(),
  }),

  // ========================================================================
  // REGISTERED CUSTOM TYPES (defined above, referenced via a.ref())
  // ========================================================================
  LevelThreshold,
  BadgeConfig,
  CustomBadgeDefinition,
  SectionGamificationConfig,
  ClassScheduleEntry,
  SectionSchool,
  SectionLocation,
  TimingPattern,
  AssignmentSlot,
  BadgeEntry,
  ModuleProgressEntry,
  PersonalBestEntry,
  SkillProgressEntry,
  UnitMemoryEntry,
  SquadMember,
  SquadPostEntry,
  CollabSessionRoom,
  CollabSession,
  CollabHistory,
  ChallengeContribution,
  CosmeticRewardEntry,
  SquadRecapEntry,
  EasterEggDiscoveryEntry,
  EasterEggProfileEntry,
  VocabularyOccurrence,
  VocabularyEdit,
  VocabularyEntry,
  SummaryEntry,
  CourseOutlineEntry,
  ObjectiveEntry,
  ConceptEntry,
  QuestionEntry,
  PendingMediaEntry,
  SourcesEnabled,
  CoverageSnapshot,
  BlockBreakdown,
  ResumeState,
  CurveSettings,
  LatePolicy,
  LatePolicyOverride,
  GradeAggregationOverride,
  CommentReply,
  JobError,
  ConceptStrength,
  ConfusionPair,
  GradeStats,
  TimeStats,
  ReportCard,
  CdnCookies,

  // ========================================================================
  // CORE MODELS
  // ========================================================================

  Unit: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      // "create" for the owner stays: it stamps a new unit with its owner.
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      identityId: a.string(),
      number: a.float(),
      name: a.string(),
      description: a.string(),
      // S3-backed content versioning (content stored in S3, not DynamoDB)
      contentVersion: a.integer(),
      draftContentHash: a.string(),
      publishedContentVersion: a.integer(),
      status: PublishedStatus,
      timeLimitSeconds: a.integer(),
      retryEnabled: a.boolean(),
      // Relationships
      assignments: a.hasMany("Assignment", ["unitID"]),
      grades: a.hasMany("Grade", ["unitID"]),
      unitFiles: a.hasMany("UnitFile", ["unitID"]),
      unitWords: a.hasMany("UnitWord", ["unitID"]),
      questionUnits: a.hasMany("QuestionUnit", ["unitID"]),
      unitDocuments: a.hasMany("UnitDocument", ["unitID"]),
      agentJobs: a.hasMany("AgentJob", ["unitID"]),
      collaborators: a.hasMany("CollaboratorAccess", ["unitID"]),
      // Dynamic group authorization - students and instructors can read
      // Format: ['section-{sectionId}-instructors', 'section-{sectionId}-learners']
      readableGroups: a.string().array(),
      // Dynamic group authorization - only instructors can update
      // Format: ['section-{sectionId}-instructors']
      writableGroups: a.string().array(),
      // Metadata
      featuredImage: a.string(),
      featuredVideo: a.string(),
      thumbnail: a.string(),
      embedding: EmbeddingInfo,
      moderation: ModerationInfo,
      publishedAt: a.timestamp(),
      isDraft: a.boolean(),
      // AI-generated summary of unit content (headings + key points)
      // Written on publish by publishUnit Lambda; used for course outline context
      summary: a.string(),
      // Content gating (absorbed from ContentLock model)
      requiredXP: a.integer(),
      requiredBadgeId: a.string(),
      requiredModuleCompletion: a.float(),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .authorization((allow) => [
      // Owners have full control of their units. Owning is not a way to create
      // one: that would let any signed-in user do it.
      allow.owner().to(["read", "update", "delete"]),
      // Admins have full access
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      // Instructors can create new units (see also custom/unitCreateGuard)
      allow.group("Instructors").to(["create"]),
      // Learners can read all units (for published/assigned content)
      allow.group("Learners").to(["read"]),
      // Note: readableGroups/writableGroups used for client-side filtering
      // Cannot use allow.groupsDefinedIn() - it generates invalid containsAny subscription filters
    ]),

  Assignment: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      dueDate: a.datetime(),
      unlockDate: a.datetime(),
      availableFrom: a.datetime(),
      availableUntil: a.datetime(),
      allowLateCompletion: a.boolean(),
      lateStatus: LateAssignmentStatus,
      timingPatternId: a.string(),
      workbookChatEnabled: a.boolean(),
      aiChatEnabled: a.boolean(),
      studentID: a.id(),
      // Optional placement within a recurring class cadence.
      cadenceWeek: a.integer(),
      cadenceMeetingIndex: a.integer(),
      slotID: a.string(),
      status: PublishedStatus,
      // Foreign keys for relationships
      sectionID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.group("Instructors").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unitID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.group("Instructors").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      section: a.belongsTo("Section", ["sectionID"]),
      unit: a.belongsTo("Unit", ["unitID"]),
      // Dynamic group authorization - students and instructors can read
      // Format: ['section-{sectionId}-instructors', 'section-{sectionId}-learners']
      readableGroups: a.string().array(),
      // Dynamic group authorization - only instructors can update
      // Format: ['section-{sectionId}-instructors']
      writableGroups: a.string().array(),
      // Tracking
      learner: a.string(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          // Any of the class's instructors can remove an assignment.
          allow.group("Instructors").to(["read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      // Lambda-maintained rollup of this assignment's grades, keyed by studentId —
      // { perStudentBest: { [studentId]: { best, worst, sum, effective, attempts,
      //   firstCompletedAt } }, submittedCount, totalStudents, lastComputedAt }.
      // `effective` is "the" grade under the section's configured
      // gradeAggregationMethod (MIN | MAX | AVG | MEDIAN; default MAX).
      // Instructor/Admin read-only — no owner()/Learners()/authenticated() so the
      // assigned student can never see classmates' scores through this field.
      // Written only by the rollup Lambda via the schema-level allow.resource() grant.
      // "delete" lets staff remove the assignment itself: a record can only be
      // deleted by a role allowed to delete every restricted field on it
      // (sectionID, unitID, owner, gradeSummary, classStats).
      gradeSummary: a
        .json()
        .authorization((allow) => [
          allow.group("Admins").to(["read", "delete"]),
          allow.group("Instructors").to(["read", "delete"]),
        ]),
      // Anonymous class-wide aggregate derived from the same gradeSummary.perStudentBest
      // .effective values — { avg, min, max, count }, no studentId keys. The one rollup
      // slice safe for the assigned student to read directly ("you're at 85%, class avg
      // is 78%") without exposing any classmate's individual score.
      classStats: a
        .json()
        .authorization((allow) => [
          allow.group("Admins").to(["read", "delete"]),
          allow.group("Instructors").to(["read", "delete"]),
          allow.group("Learners").to(["read"]),
        ]),
    })
    .authorization((allow) => [
      // Student owns their assignment
      allow.owner(),
      // Admins have full access
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      // Instructors and Learners have access based on section membership
      allow.group("Instructors"),
      allow.group("Learners").to(["read"]),
      // Note: readableGroups/writableGroups used for client-side filtering
      // Cannot use allow.groupsDefinedIn() - it generates invalid containsAny subscription filters
    ]),

  Grade: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a.string(),
      // Completion tracking
      percentComplete: a.float(),
      accuracy: a.float(),
      timerStarted: a.boolean(),
      complete: a.boolean(),
      outsideSectionDateRange: a.boolean(),
      // Submission data
      data: a.json(), // JSON object keyed by block IDs with { complete, accuracy, userAnswer, feedback }
      feedback: a.json(), // Generated feedback by block
      files: a.string().array(), // Submitted file paths
      // Engaged time — accumulated ms of active interaction (visible + focused + not idle)
      engagedTimeMs: a.integer(),
      unitVersion: a.integer(),
      // Peer review
      reviewRoomId: a.id(),
      // Cognito subject IDs authorized to review this grade. Only trusted
      // backend operations may change the list.
      reviewerIds: a
        .string()
        .array()
        .authorization((allow) => [
          allow.owner().to(["read"]),
          allow.group("Admins").to(["create", "read", "update", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      verifiedStorageIdentity: a.string().authorization((allow) => [
        allow.owner().to(["read"]),
        allow.group("Admins").to(["create", "read", "update", "delete"]),
        allow.groupDefinedIn("instructorGroup").to(["read"]),
      ]),
      aiReviewSummary: a.string(),
      nailedItCount: a.integer(),
      // Dynamic group auth for peer review — Cognito group name like 'review-{roomId}-peers'
      peerReviewGroup: a.string(),
      // Practice drill link — null for workbook grades
      practiceSessionID: a.id(),
      attempt: a.integer(),
      // Instructor review tracking — set when an instructor opens this grade in the review drawer
      reviewedAt: a.datetime(),
      reviewedBy: a.string(),
      // Foreign keys
      unitID: a.id().required(),
      unit: a.belongsTo("Unit", ["unitID"]),
      sectionID: a.id(), // Section this grade is for (for section-based authorization)
      // Dynamic group authorization - single instructor group that can grade this submission
      // Format: 'section-{sectionId}-instructors'
      instructorGroup: a.string(),
      instructor: a.string(),
      // Metadata
      identityId: a.string(),
      moderation: ModerationInfo,
      // Graded blocks in the unit, from signed grading verdicts; the grade is
      // complete once that many blocks are.
      gradedBlockCount: a.integer(),
      // Late policy applied when the grade completed:
      // { lateStatus, scorePenaltyPercent, xpPenaltyPercent }.
      latePolicy: a.json(),
    })
    .secondaryIndexes((index) => [
      index("practiceSessionID").name("byPracticeSession"),
      index("sectionID").name("bySectionID"),
      // Lets a per-student query (e.g. module progress recompute) read only that
      // student's own rows for a section, instead of scanning every student's
      // attempts via bySectionID.
      index("owner").sortKeys(["sectionID"]).name("byOwnerAndSection"),
    ])
    .authorization((allow) => [
      // Students read their own grades. Every student write goes through the
      // gradeAction mutation, which decides scores from signed verdicts.
      allow.owner().to(["read"]),
      // Admins have full access
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      // Dynamic group authorization: only instructors of the section can read/update
      // Single group with access to this grade
      allow.groupDefinedIn("instructorGroup").to(["read", "update"]),
      // Dynamic group authorization: peers invited to review can read
      allow.groupDefinedIn("peerReviewGroup").to(["read"]),
    ]),

  // ==========================================================================
  // STUDENT RESPONSES: one typed item per answer (no AWSJSON)
  // ==========================================================================
  // What the student actually submitted (typed text, transcript, drawing
  // strokes, S3 keys of recordings and photos) and the grader's verdict.
  // Kept out of Grade.data so each answer is its own item: saving a grade does
  // not rewrite every answer, and no single item nears the 400KB limit.
  // Binary files stay in S3 (GraphQL has no binary scalar); instructors get
  // signed URLs for them from getStudentSubmissionUrls.
  ResponseInputMethod: a.enum(["TEXT", "AUDIO", "DRAWING", "IMAGE", "CHOICE"]),
  ResponseVerdict: a.enum(["CORRECT", "MISSPELLED", "INCORRECT", "ERROR"]),

  // One pen stroke. `points` is [x0, y0, dx1, dy1, ...] in whole pixels and
  // `times` the per-point time deltas in ms. See encodeStrokes() in
  // src/utils/strokeLog.ts.
  ResponseStroke: a.customType({
    order: a.integer().required(),
    startMs: a.integer(),
    durationMs: a.integer(),
    points: a.integer().array(),
    times: a.integer().array(),
    restored: a.boolean(),
    erasedMs: a.integer(),
    color: a.string(),
    width: a.float(),
    pointCount: a.integer(),
  }),

  // Every stroke of a drawing in the order it was drawn.
  ResponseStrokes: a.customType({
    version: a.integer(),
    startedAt: a.float(), // epoch ms; too large for GraphQL Int
    tolerance: a.float(), // path simplification used, in px
    truncated: a.boolean(),
    total: a.integer(),
    strokes: a.ref("ResponseStroke").array(),
  }),

  // An earlier attempt at the same question (without stroke data).
  ResponseAttempt: a.customType({
    inputMethod: a.ref("ResponseInputMethod"),
    text: a.string(),
    transcript: a.string(),
    audioPath: a.string(),
    imagePath: a.string(),
    strokeCount: a.integer(),
    verdict: a.ref("ResponseVerdict"),
    correct: a.boolean(),
    score: a.float(),
    reason: a.string(),
    needsReview: a.boolean(),
    submittedAt: a.datetime(),
  }),

  GradeResponse: a
    .model({
      gradeID: a.id().required(),
      blockKey: a.string().required(), // Persisted response block ID
      questionKey: a.string().required(), // question or word within the block
      unitID: a.id(),
      sectionID: a.id(),
      // The student's owner value, copied from the grade. Declared so the
      // gradeAction backend can set it: with only allow.owner().to(["read"])
      // the generated create input had no owner field, every saveResponse
      // failed, and no block could be completed from verified answers.
      // Students may only read it (written through the section Lambda's
      // schema-level allow.resource() grant, or by admins in the seed).
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["read"]),
          allow.group("Admins").to(["create", "read", "update", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      // Copied from the grade so the section's instructors can read it
      instructorGroup: a.string(),
      inputMethod: a.ref("ResponseInputMethod").required(),
      prompt: a.string(), // what the student was shown
      text: a.string(), // typed answer, verbatim
      transcript: a.string(), // speech-to-text of the recording
      audioPath: a.string(), // S3 key: private/{identityId}/user-submissions/...
      imagePath: a.string(), // S3 key of an uploaded photo
      strokes: a.ref("ResponseStrokes"), // drawings are stored as strokes
      verdict: a.ref("ResponseVerdict"),
      correct: a.boolean(),
      score: a.float(),
      confidence: a.float(),
      reason: a.string(),
      needsReview: a.boolean(), // low confidence: a teacher should look
      attempts: a.integer(),
      history: a.ref("ResponseAttempt").array(), // up to 3 earlier attempts
      submittedAt: a.datetime(),
      // Written by gradeAction from the signed verdict:
      blockRef: a.string(), // block ID from the unit content
      parentBlockRef: a.string(), // call-response block, for blocks on its slides
      parentQuestionKey: a.string(), // the cue whose slide holds the block
      slideBlockCount: a.integer(), // graded blocks on a cue's slide
      blockType: a.string(),
      questionCount: a.integer(), // questions in the block
      mode: a.string(), // meaning association mode
      blockModes: a.string().array(), // meaning association modes on the block
      selected: a.boolean(), // quiz option currently ticked
      verdictNonce: a.string(), // makes a resent verdict count once
      gradedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("gradeID").sortKeys(["blockKey"]).name("byGrade"),
    ])
    .authorization((allow) => [
      // Written by the gradeAction backend; admins may also write them (the
      // seed script does).
      allow.owner().to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.groupDefinedIn("instructorGroup").to(["read"]),
    ]),

  // One signed URL per requested key; url is null when the key is refused.
  SubmissionUrl: a.customType({
    key: a.string().required(),
    url: a.string(),
  }),

  Section: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      name: a.string(),
      description: a.string(),
      status: PublishedStatus,
      retryEnabled: a.boolean().default(true),
      code: a.string(),
      instructor: a.string(), // User ID of instructor
      // Recurring weekly meeting times — powers "Next class" due-date suggestions
      classSchedule: a.ref("ClassScheduleEntry").array(),
      assignmentSlots: a.ref("AssignmentSlot").array(),
      timezone: a.string(), // IANA timezone (e.g. "America/New_York") used to interpret classSchedule
      location: a.ref("SectionLocation"),
      startDate: a.date(),
      endDate: a.date(),
      academicTerm: a.string(),
      acceptWorkOutsideSectionDates: a.boolean(),
      // Relationships
      assignments: a.hasMany("Assignment", ["sectionID"]),
      // Gamification items scoped to this section (real FK, replaces sectionID-by-convention)
      badges: a.hasMany("Badge", ["sectionID"]),
      skills: a.hasMany("Skill", ["sectionID"]),
      easterEggs: a.hasMany("EasterEgg", ["sectionID"]),
      // Dynamic group authorization - students and instructors can read
      // Format: ['section-{sectionId}-instructors', 'section-{sectionId}-learners']
      readableGroups: a.string().array(),
      // Dynamic group authorization - only instructors can update
      // Format: ['section-{sectionId}-instructors']
      writableGroups: a.string().array(),
      // Metadata
      featuredImage: a.string(),
      featuredVideo: a.string(),
      thumbnail: a.string(),
      backgroundColor: a.string(),
      embedding: EmbeddingInfo,
      learner: a.string(), // For student access
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      identityId: a.string(),
      // Gradebook curve settings — per-assignment
      curveSettings: a.ref("CurveSettings").array(),
      // Late-submission policy — section-wide default; a matching entry in
      // latePolicyOverrides (by unitID) wins when present. Neither set means
      // the legacy behavior: late submissions are flagged lateStatus PENDING
      // for manual instructor review (see Assignment.lateStatus).
      lateWorkPolicy: a.ref("LatePolicy"),
      latePolicyOverrides: a.ref("LatePolicyOverride").array(),
      // Grade-aggregation method — section-wide default (MIN | MAX | AVG |
      // MEDIAN); a matching entry in gradeAggregationOverrides (by unitID)
      // wins when present. Unset means the legacy behavior: MAX (highest
      // attempt). Consumed by the gradebook (client) and the Lambda-maintained
      // Assignment.gradeSummary/Section.studentProgress rollups.
      gradeAggregationMethod: a.string(),
      gradeAggregationOverrides: a.ref("GradeAggregationOverride").array(),
      // Instructor grade overrides — per-student per-unit. Field-level override so
      // Learners/authenticated (granted read at the model level below, for section-code
      // lookup) can never read another student's — or their own — override here.
      gradeOverrides: a
        .json() // { [studentId]: { [unitID]: { score: number, updatedAt: string } } }
        .authorization((allow) => [
          allow.owner(),
          allow.group("Admins"),
          allow.group("Instructors"),
        ]),
      // Per-student accommodations — extra time / due-date extensions applied across this section's assignments
      // { [studentId]: { dueDateExtensionDays?: number, timeMultiplier?: number, note?: string, updatedAt: string } }
      // Same field-level restriction as gradeOverrides above.
      accommodations: a
        .json()
        .authorization((allow) => [
          allow.owner(),
          allow.group("Admins"),
          allow.group("Instructors"),
        ]),
      // Lambda-maintained per-student rollup across every unit in this section —
      // { [studentId]: { perUnitStats: { [unitID]: { best, worst, sum, attempts,
      //   recentValues } }, perUnitEffective: { [unitID]: number }, averageGrade,
      //   unitsCompleted, lastActive } }.
      // perUnitEffective is "the" per-unit grade under the section's configured
      // gradeAggregationMethod (MIN | MAX | AVG | MEDIAN; default MAX) — averageGrade
      // is derived from perUnitEffective, not a hardcoded best-attempt.
      // Instructor/Admin read-only — no owner()/Learners()/authenticated() so a student
      // can never see their own or classmates' rollup through this field.
      // Written only by the rollup Lambda via the schema-level allow.resource() grant.
      studentProgress: a
        .json()
        .authorization((allow) => [
          allow.group("Admins").to(["read"]),
          allow.group("Instructors").to(["read"]),
        ]),
      // Lambda-maintained section-wide activity rollup — { activityByDay: { [date]:
      // count }, recentActivity: [{ owner, unitID, accuracy, timestamp }], recentGradeIds,
      // lastComputedAt }. Bounded to a trailing window (days and entry count), not every
      // Grade attempt. Instructor/Admin read-only, same reasoning as studentProgress above —
      // recentActivity carries other students' identities/scores.
      // Written only by the rollup Lambda via the schema-level allow.resource() grant.
      activityFeed: a
        .json()
        .authorization((allow) => [
          allow.group("Admins").to(["read"]),
          allow.group("Instructors").to(["read"]),
        ]),
      // Leaderboard
      leaderboardEnabled: a.boolean(), // Instructor toggle — show leaderboard for this section
      leaderboardRebuiltAt: a.datetime(), // Timestamp of last successful leaderboard rebuild (debounce)
      leaderboardUpdateInProgressAt: a.datetime(), // Lock timestamp — prevents concurrent rebuilds; ignored after staleness threshold
      // Linear progression — lock units in due-date order until prior is completed
      linearLockEnabled: a.boolean(),
      // XP tuner — per-section overrides for XP multipliers and caps
      // { multipliers?: Record<XPReason, number>, dailyCap?: number, weeklyCap?: number, enabled?: boolean }
      xpConfig: a.json(),
      // Badge toggles — per-section control over badge awarding
      badgesEnabled: a.boolean(), // Instructor toggle — enable/disable all badge awarding for this section (default: true)
      antiBadgesEnabled: a.boolean(), // Instructor toggle — enable/disable anti-badge awarding specifically (default: true)
      // Per-section gamification feature config (typed)
      gamificationConfig: a.ref("SectionGamificationConfig"),
      // AI-generated course outline — rolled up from published unit summaries
      // Ordered by unit number; rebuilt on each unit publish
      courseOutline: a.ref("CourseOutlineEntry").array(),
      // Per-section AI configuration overrides — JSON shape:
      // { kaiEnabled?, sageEnabled?, kaiModel?, sageModel?, kaiTemperature?, sageTemperature?,
      //   kaiMaxTokens?, sageMaxTokens?, kaiMaxSteps?, sageMaxSteps?,
      //   kaiSystemPromptAppend?, sageSystemPromptAppend?, searchThreshold?, memoryEnabled? }
      aiConfig: a.json(),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors"),
      allow.group("Learners").to(["read"]),
      allow.authenticated().to(["read"]), // Allow authenticated users to find sections by code
      // Note: readableGroups/writableGroups used for client-side filtering
      // Cannot use allow.groupsDefinedIn() - it generates invalid containsAny subscription filters
    ]),

  // ========================================================================
  // CONTENT MODELS
  // ========================================================================

  Question: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      identityId: a.string(),
      // Question content
      prompt: a.string(),
      answer: a.string(),
      hint: a.string(),
      choices: a.json(), // Array of Choice objects
      // Audio/media
      audio: a.string().array(),
      answerAudio: a.string().array(),
      // Generation metadata
      generated: a.boolean(),
      model: a.string(),
      promptHex: a.string(),
      byPromptHex: a.string(),
      // Visual
      thumbnail: a.string(),
      difficulty: a.string(),
      metadata: a.string(),
      importedAt: a.datetime(),
      // Embeddings
      embedding: EmbeddingInfo,
      // Moderation
      moderation: ModerationInfo,
      // Relationships
      questionUnits: a.hasMany("QuestionUnit", ["questionID"]),
      questionWords: a.hasMany("QuestionWord", ["questionID"]),
      questionFiles: a.hasMany("QuestionFile", ["questionID"]),
      documentQuestions: a.hasMany("DocumentQuestion", ["questionID"]),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Learners").to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  /**
   * File Model - Associates S3 storage with database records for file metadata tracking
   *
   * Stores metadata for files uploaded to Storage, enabling:
   * - File ownership and protection level tracking
   * - Associations with Units, Words, Questions, Documents
   * - Embedding and moderation metadata
   *
   * Integration with Storage:
   * - path field points to S3 location (e.g., "public/units/file-123.json")
   * - level field (PUBLIC/PROTECTED/PRIVATE) determines S3 access pattern
   * - owner field auto-populated by Cognito at creation
   *
   * Owner Authorization Pattern:
   * - File owner can create/read/update/delete their files
   * - Learners group can read all files (for embedded content access)
   * - Admins have full access
   * - Storage layer enforces identity-based path access (protected/{identityId}/*)
   *
   * Frontend workflow:
   * 1. Upload to Storage: uploadData({ path: `public/file-${id}.ext`, data })
   * 2. Create File record: client.models.File.create({ path, owner, level, ... })
   * 3. Get signed URL: getUrl({ path: file.path })
   * 4. Associate: Create join record (UnitFile, WordFile, etc.)
   */ File: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership - auto-populated by Cognito, controls Data model access
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Instructors").to(["create", "read"]),
          allow.group("Learners").to(["read"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      identityId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]), // Cognito Identity ID for protected/{identityId}/* paths
      // File metadata
      name: a.string(),
      description: a.string(),
      // Generation metadata - if generated by AI
      prompt: a.string(),
      model: a.string(),
      variant: a.string(),
      // File details
      mimeType: a.string(),
      level: FileProtectionLevels, // PUBLIC, PROTECTED, PRIVATE - determines S3 path prefix
      path: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]), // Full S3 path (e.g., "public/units/file-123.json"),
      size: a.integer(),
      duration: a.integer(),
      generated: a.boolean(),
      hex: a.string(),
      byHex: a.string(),
      thumbnail: a.string(),
      // Relationships - enable querying files by associated model
      documentID: a.id(),
      document: a.belongsTo("Document", ["documentID"]),
      unitFiles: a.hasMany("UnitFile", ["fileID"]),
      wordFiles: a.hasMany("WordFile", ["fileID"]),
      questionFiles: a.hasMany("QuestionFile", ["fileID"]),
      chatFiles: a.hasMany("AssistantChatFile", ["fileID"]),
      parsedContent: a.hasMany("ParsedContent", ["fileID"]),
      // Metadata for semantic search
      embedding: EmbeddingInfo,
      moderation: ModerationInfo,
      // HLS transcoding — populated by MediaConvert pipeline
      hlsUrl: a.string(), // S3 path to .m3u8 manifest (e.g. protected/{identityId}/{fileId}/{fileId}.m3u8)
      transcodeStatus: a.string(), // PENDING | PROCESSING | COMPLETE | ERROR
      mediaConvertJobId: a.string(), // AWS MediaConvert job ID for tracking
      // Per-file settings (e.g. audioCleanupStrength override from RecordingStudio3)
      settings: a.json(),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .secondaryIndexes((index) => [
      // The upload pipeline (thumbnails, image variants, transcoding) is told
      // only the S3 key, so it has to find the File by its path. Without this
      // the lookup is a scan of every file in the table.
      index("path").name("byPath"),
    ])
    .authorization((allow) => [
      // Owner has full control
      allow.owner(),
      // Instructors can create and manage files
      allow.group("Instructors"),
      // Learners can read files (for embedded content, shared resources)
      allow.group("Learners").to(["read"]),
      // Admins have full access
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      // Note: Lambda function access (openai, documentAnalysis, embeddings, mediaConvert)
      // is granted via schema-level .authorization() - see bottom of schema definition
    ]),

  Word: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      identityId: a.string(),
      // Content
      phrase: a.string(),
      pronunciation: a.string(),
      definition: a.string(),
      rubyTags: a.string(),
      // Audio
      audio: a.string().array(),
      definitionAudio: a.string().array(),
      // Metadata
      importedAt: a.datetime(),
      // Embeddings
      embedding: EmbeddingInfo,
      // Moderation
      moderation: ModerationInfo,
      // Relationships
      unitWords: a.hasMany("UnitWord", ["wordID"]),
      wordFiles: a.hasMany("WordFile", ["wordID"]),
      questionWords: a.hasMany("QuestionWord", ["wordID"]),
      documentWords: a.hasMany("DocumentWord", ["wordID"]),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Learners").to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // ========================================================================
  // JOIN TABLES (Explicit Many-to-Many)
  // ========================================================================

  UnitFile: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unitID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unit: a.belongsTo("Unit", ["unitID"]),
      fileID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      file: a.belongsTo("File", ["fileID"]),
      deletedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("unitID").name("byUnitId"),
      index("fileID").name("byFileId"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  UnitWord: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unitID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unit: a.belongsTo("Unit", ["unitID"]),
      wordID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      word: a.belongsTo("Word", ["wordID"]),
      deletedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("unitID").name("byUnitId"),
      index("wordID").name("byWordId"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  QuestionUnit: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      questionID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      question: a.belongsTo("Question", ["questionID"]),
      unitID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unit: a.belongsTo("Unit", ["unitID"]),
      deletedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("questionID").name("byQuestionId"),
      index("unitID").name("byUnitId"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  UnitDocument: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unitID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unit: a.belongsTo("Unit", ["unitID"]),
      documentID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      document: a.belongsTo("Document", ["documentID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  QuestionFile: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      questionID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      question: a.belongsTo("Question", ["questionID"]),
      fileID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      file: a.belongsTo("File", ["fileID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  WordFile: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      wordID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      word: a.belongsTo("Word", ["wordID"]),
      fileID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      file: a.belongsTo("File", ["fileID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  QuestionWord: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      questionID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      question: a.belongsTo("Question", ["questionID"]),
      wordID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      word: a.belongsTo("Word", ["wordID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  DocumentWord: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      documentID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      document: a.belongsTo("Document", ["documentID"]),
      wordID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      word: a.belongsTo("Word", ["wordID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  DocumentQuestion: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      documentID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      document: a.belongsTo("Document", ["documentID"]),
      questionID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      question: a.belongsTo("Question", ["questionID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  AssistantChatFile: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      chatID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      chat: a.belongsTo("AssistantChat", ["chatID"]),
      fileID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      file: a.belongsTo("File", ["fileID"]),
      deletedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // ========================================================================
  // COLLABORATION MODELS
  // ========================================================================

  /**
   * CollaboratorAccess - Grants instructor-to-instructor visibility on units
   *
   * Owner of the unit can share with other instructors at "read" or "edit" level.
   * Collaborators discover shared units by querying their own collaboratorId.
   */
  CollaboratorAccess: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // The unit being shared
      unitID: a.id().required(),
      unit: a.belongsTo("Unit", ["unitID"]),
      // The instructor being granted access
      collaboratorId: a.string().required(),
      // Who granted the access
      grantedBy: a.string().required(),
      // Permission level
      permission: CollaboratorPermission,
      // Metadata
      grantedAt: a.datetime(),
      // The unit's owner, set by the grant mutation. Access checks honor a
      // grant only when this matches the unit's owner (collaboratorGrants).
      owner: a.string(),
    })
    .secondaryIndexes((index) => [index("unitID").name("byUnitId")])
    // Read-only through the API. Grants are written only by the
    // grantCollaboratorAccess / revokeCollaboratorAccess mutations (section
    // Lambda), which check who may share the unit. Before, anyone signed in
    // could create a grant naming themselves and get edit access.
    .authorization((allow) => [
      allow.group("Admins").to(["read", "delete"]),
      allow.authenticated().to(["read"]),
    ]),

  // ========================================================================
  // ANALYSIS MODELS
  // ========================================================================

  /**
   * Document Model - Tracks PDF/document analysis processing pipeline
   *
   * Lifecycle:
   * 1. User uploads PDF → File record created, Document created (status: 'uploaded')
   * 2. Lambda triggered → Text extraction (status: 'extracting' → 'extracted')
   * 3. Lambda sends to OpenAI → Analysis (status: 'analyzing')
   * 4. Results saved → ParsedContent records with vocabulary, questions, summaries (status: 'completed')
   * 5. On error → status: 'failed', resumeState cleared
   *
   * Async Processing:
   * - Initial request returns immediately with status 'uploaded'
   * - Lambda invokes itself asynchronously with isAsyncInvocation: true
   * - Lambda handles timeouts via resumeState for large PDFs
   * - Client polls Document.status or subscribes via subscription
   *
   * Owner Authorization:
   * - Document owner (student uploading) can read/update/delete their documents
   * - Learners can read all documents (collaborative learning)
   * - Admins have full access
   */ Document: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership - auto-populated by Cognito, tracks document creator
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      identityId: a.string(),
      learner: a.string(), // Alternate learner reference
      // Section context - for section-based authorization
      sectionID: a.id(), // Section this document is associated with (optional for backwards compatibility)
      // Dynamic group authorization - contains group names with read access to this document
      // Format: ['section-{sectionId}-instructors', 'section-{sectionId}-learners']
      readableGroups: a.string().array(),
      // Dynamic group authorization - contains group names with write access to this document
      // Format: ['section-{sectionId}-instructors']
      writableGroups: a.string().array(),
      // Document metadata
      filename: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      s3Key: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      status: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]), // uploaded, extracting, extracted, analyzing, completed, failed, cancelled
      // Content (full text stored in S3: private/{identityId}/documents/{id}/extracted-text.txt)
      textExtractedAt: a.timestamp(), // Signals text is available in S3
      pageCount: a.integer(),
      fileSize: a.integer(),
      mimeType: a.string(),
      sourceFormat: a.string(), // Detected format: pdf, txt, md, csv, doc, docx, xls, xlsx, ppt, pptx, odt, ods, odp, scorm-1.2, scorm-2004, imscc-1.1, imscc-1.2, imscc-1.3, imscp-1.2, qti-2.1, qti-3.0, epub-2, epub-3, gift
      uploadedAt: a.datetime(),
      // Processing State - for resuming long-running operations on timeout
      resumeState: a.ref("ResumeState"),
      // Note: pageEmbeddings kept in separate ParsedContent table to avoid item size limits
      // Relationships
      files: a.hasMany("File", ["documentID"]), // Metadata records for uploaded files
      parsedContent: a.hasMany("ParsedContent", ["documentID"]), // Extracted vocabulary, questions, summaries
      agentJobs: a.hasMany("AgentJob", ["documentID"]), // Track OpenAI API calls and costs
      unitDocuments: a.hasMany("UnitDocument", ["documentID"]), // Associate documents with curriculum units
      documentWords: a.hasMany("DocumentWord", ["documentID"]), // Extracted vocabulary from document
      documentQuestions: a.hasMany("DocumentQuestion", ["documentID"]), // Generated comprehension questions
      // Metadata
      metadata: a.json(),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .authorization((allow) => [
      // Document owner (student) can manage their documents
      allow.owner(),
      // Admins have full access
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      // Instructors can create and manage documents
      allow.group("Instructors"),
      // Learners can read documents (section-based access controlled by Lambda/client-side)
      allow.group("Learners").to(["read"]),
      // Note: Lambda function access (documentAnalysis, embeddings)
      // is granted via schema-level .authorization() - see bottom of schema definition
      // Note: readableGroups/writableGroups used for client-side filtering
      // Cannot use allow.groupsDefinedIn() - it generates invalid containsAny subscription filters
    ]),

  ParsedContent: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner(),
          allow.group("Admins").to(["create", "read", "update", "delete"]),
          allow.group("Instructors").to(["read"]),
        ]),
      identityId: a.string(),
      // Foreign keys
      documentID: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner(),
          allow.group("Admins").to(["create", "read", "update", "delete"]),
          allow.group("Instructors").to(["read"]),
        ]),
      document: a.belongsTo("Document", ["documentID"]),
      fileID: a.id(),
      file: a.belongsTo("File", ["fileID"]),
      // A long document is stored as several records split by page; chunk 0 is
      // the primary record. Unset means a single record.
      // See amplify/functions/shared/parsedContentChunks.ts.
      chunkIndex: a.integer(),
      chunkCount: a.integer(),
      // Note: This model is referenced by File via parsedContentID for one-to-one relationship
      // Extracted content (as JSON for flexibility)
      vocabularyJSON: a.ref("VocabularyEntry").array(),
      summariesJSON: a.ref("SummaryEntry").array(),
      objectivesJSON: a.ref("ObjectiveEntry").array(),
      conceptsJSON: a.ref("ConceptEntry").array(),
      questionsJSON: a.ref("QuestionEntry").array(),
      pendingMediaJSON: a.ref("PendingMediaEntry").array(),
      // API tracking
      responseId: a.string(), // OpenAI response ID
      modelUsed: a.string(),
      tokensUsed: a.integer(),
      processingTime: a.integer(),
      // Timestamps (createdAt/updatedAt auto-generated)
      importedAt: a.datetime(),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors").to(["read"]),
      // Note: Lambda function access (documentAnalysis, embeddings)
      // is granted via schema-level .authorization() - see bottom of schema definition
    ]),

  AgentJob: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      // Job tracking
      type: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]), // pdf_analysis, exercise_generation, vocabulary_extraction
      status: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]), // queued, processing, completed, failed, cancelled
      // Foreign keys
      documentID: a.id(),
      document: a.belongsTo("Document", ["documentID"]),
      unitID: a.id(),
      unit: a.belongsTo("Unit", ["unitID"]),
      // API tracking
      responseId: a.string(),
      webhookData: a.json(),
      error: a.ref("JobError"),
      // Processing details
      startedAt: a.datetime(),
      completedAt: a.datetime(),
      modelUsed: a.string(),
      tokensUsed: a.integer(),
      estimatedCost: a.float(),
      retryCount: a.integer(),
      metadata: a.json(),
      identityId: a.string(),
    })
    // Jobs belong to the user whose document is being processed. The
    // documentAnalysisWorkflow Lambda sets owner from the Document on create.
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // ========================================================================
  // CHAT & ASSISTANT MODELS
  // ========================================================================

  AssistantChat: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      // Record type: "chat" (default) or "memory" (aggregated conversation memory)
      type: a.enum(["chat", "memory"]),
      // Scoping — which unit/section this chat or memory belongs to
      unitID: a.id(),
      sectionID: a.id(),
      // Assistant configuration
      model: a.string(),
      threadInstructions: a.string(),
      additionalInstructions: a.string(),
      threadId: a.string(), // OpenAI thread ID
      moderationFlag: a.boolean(),
      // Chat session (type=chat)
      messages: a.json(), // Chat messages as JSON array
      draft: a.string(), // Current draft message
      archived: a.boolean(),
      // Usage tracking (legacy string fields kept for backward compat)
      inputTokens: a.string(),
      outputTokens: a.string(),
      // Token usage tracking (actual values from LLM responses)
      totalPromptTokens: a.integer(), // Cumulative prompt tokens for this chat
      totalCompletionTokens: a.integer(), // Cumulative completion tokens
      totalTokens: a.integer(), // Cumulative total tokens (prompt + completion)
      turnCount: a.integer(), // Number of chat turns (for averaging)
      lastTurnPromptTokens: a.integer(), // Most recent turn prompt tokens
      lastTurnCompletionTokens: a.integer(), // Most recent turn completion tokens
      // Memory fields (type=memory) — rolling conversation summaries & insights
      summary: a.string(), // Rolling summary of recent conversations
      insights: a.json(), // [{topic, insight, confidence, updatedAt}]
      topicsDiscussed: a.json(), // [{topic, lastDiscussedAt, depth, wasResolved}]
      // Embedding for semantic memory recall
      embedding: a.string(), // JSON-encoded 384d vector
      embeddingModel: a.string(), // e.g. "Xenova/all-MiniLM-L6-v2"
      embeddingDimensions: a.integer(), // e.g. 384
      // Relationships
      chatFiles: a.hasMany("AssistantChatFile", ["chatID"]),
      // Soft delete
      deletedAt: a.datetime(),
      deletedBy: a.string(),
    })
    .secondaryIndexes((index) => [
      index("unitID").sortKeys(["type"]).name("byUnit"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // ========================================================================
  // USER & SETTINGS MODELS
  // ========================================================================

  Settings: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      identityId: a.string(),
      timingPatterns: a.ref("TimingPattern").array(),
      // Document analysis
      autoAnalyzeDocuments: a.boolean(),
      documentAnalysisModel: a.string(),
      documentAnalysisLlmExtractionOverride: a.boolean(),
      // Editor
      editorTheme: a.string(),
      editorFontSize: a.integer(),
      // AI assistant
      defaultAIModel: a.string(),
      assistantVoice: a.string(),
      // Notifications
      emailNotifications: a.boolean(),
      webhookNotifications: a.boolean(),
      // Localization
      language: a.string(),
      timezone: a.string(),
      // Profile
      displayName: a.string(),
      // Profile visibility — what others see on your profile page
      showBadgesOnProfile: a.boolean(), // Show earned badges on profile (default: true)
      showAntiBadgesOnProfile: a.boolean(), // Show anti-badges on profile (default: false)
      profileThemeId: a.string(), // Cosmetic theme applied to profile page (from CosmeticSelector)
      customThemePalette: a.json(), // User-mixed custom theme colors (when profileThemeId is 'custom')
      // Accessibility
      reducedMotion: a.boolean(), // Suppress animations/transitions app-wide (default: false)
      highContrastMode: a.boolean(), // Increase text/UI contrast app-wide (default: false)
      // Leaderboard & gamification
      leaderboardOptIn: a.boolean(), // Student opt-in for overall leaderboard
      // Recording settings
      audioCleanupStrength: a.string(), // 'off' | 'light' | 'standard' | 'aggressive' (default: 'standard')
      // First-visit page tips
      pageHintsEnabled: a.boolean(), // Show first-visit page tips (unset = enabled)
      pageHintsSeen: a.string().array(), // Hint ids already shown or dismissed
      metadata: a.json(),
    })
    // Signed-in users can read other users' settings (display name, profile
    // theme, badge visibility on public profiles and squads) but only the
    // owner can change them.
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.authenticated().to(["read"]),
    ]),

  Notification: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      recipientId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.authenticated().to(["read"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      type: NotificationType,
      category: NotificationCategory,
      title: a
        .string()
        .required()
        .authorization((allow) => [
          allow.authenticated().to(["read"]),
          allow.group("Admins").to(["create", "read"]),
        ]),
      body: a.string(),
      linkPath: a.string(),
      linkLabel: a.string(),
      referenceId: a.string(),
      referenceType: a.string(),
      senderName: a.string(),
      seen: a.boolean().default(false),
      interacted: a.boolean().default(false),
      expiresAt: a.datetime(),
      // Soft-delete marker for the recycle bin; null/unset = active (shown in inbox + search).
      hiddenAt: a.datetime(),
      metadata: a.json(),
    })
    .secondaryIndexes((index) => [
      index("recipientId").name("byRecipient"),
      index("type").name("byType"),
    ])
    .authorization((allow) => [
      allow.ownerDefinedIn("recipientId"),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  AIFeedback: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Ownership
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      identityId: a.string(),
      // Content type
      contentType: AiContentType,
      feedbackType: AiFeedbackType,
      reasons: AiFeedbackReason,
      comment: a.string(),
      // AI metadata
      model: a.string(),
      prompt: a.string(),
      generatedContent: a.string(),
      // Context
      unitID: a.id(),
      gradeID: a.id(),
      documentID: a.id(),
      messageId: a.string(),
      sessionId: a.string(),
      metadata: a.json(),
    })
    // Holds prompts and generated content (which can include student work):
    // owner and Admins only.
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // ========================================================================
  // GAMIFICATION, PEER REVIEW & AI MEMORY MODELS
  // ========================================================================

  WorkbookComment: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      gradeId: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      blockId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      threadId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      content: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      resolved: a.boolean(),
      replies: a.ref("CommentReply").array(),
    })
    .secondaryIndexes((index) => [
      index("gradeId").sortKeys(["blockId"]).name("byGradeBlock"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors"),
    ]),

  HomeworkRoom: a
    .model({
      _version: a
        .integer()
        .authorization((allow) => [
          allow.owner().to(["read"]),
          allow.group("Admins").to(["read"]),
          allow.group("Instructors").to(["read"]),
          allow.groupDefinedIn("peerGroup").to(["read"]),
        ]),
      _lastChangedAt: a
        .timestamp()
        .authorization((allow) => [
          allow.owner().to(["read"]),
          allow.group("Admins").to(["read"]),
          allow.group("Instructors").to(["read"]),
          allow.groupDefinedIn("peerGroup").to(["read"]),
        ]),
      _deleted: a
        .boolean()
        .authorization((allow) => [
          allow.owner().to(["read"]),
          allow.group("Admins").to(["read"]),
          allow.group("Instructors").to(["read"]),
          allow.groupDefinedIn("peerGroup").to(["read"]),
        ]),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      gradeId: a
        .id()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      ownerId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      sectionID: a.id(), // Section this room belongs to (for same-section validation)
      status: a.enum(["OPEN", "IN_REVIEW", "REVIEW_COMPLETE"]),
      code: a.string(), // Short join code for self-join (like Section.code)
      invitedUserIds: a.string().array(),
      messages: a.json(),
      aiReviewSummary: a.string(),
      closedAt: a.datetime(),
      // Dynamic group auth — Cognito group name like 'review-{roomId}-peers'
      peerGroup: a.string(),
    })
    .secondaryIndexes((index) => [
      index("gradeId").name("byGrade"),
      index("ownerId").name("byOwner"),
      index("code").name("byCode"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors").to(["read"]),
      // Invited peers can read the room
      allow.groupDefinedIn("peerGroup").to(["read"]),
    ]),

  StudentXPLog: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      studentId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      xpAmount: a
        .integer()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      accuracy: a.float(),
      reason: a.enum([
        "HOMEWORK_SUBMITTED",
        "AI_FEEDBACK_REVISED",
        "ALL_BLOCKS_COMPLETED",
        "PEER_REVIEW_GIVEN",
        "PEER_REVIEW_HOSTED",
        "NAILED_IT",
        "ON_TIME_SUBMISSION",
        "STREAK_3DAY",
        "STREAK_7DAY",
        "STREAK_14DAY",
        "STREAK_30DAY",
        "PERFECT_SCORE",
        "COMEBACK",
        "PERSONAL_BEST",
        "EASTER_EGG",
        "SQUAD_CHALLENGE_BONUS",
        "PRACTICE_DRILL_COMPLETED",
        "PRACTICE_DRILL_ACCURACY_BONUS",
      ]),
      referenceId: a.string(),
      sectionID: a.string(),
      unitID: a.string(),
    })
    .secondaryIndexes((index) => [
      index("studentId").name("byStudent"),
      index("sectionID").name("bySection"),
    ])
    // XP history is the student's own (and admins'): it no longer feeds a
    // public leaderboard or profile page.
    // Students read their own log; only the backend writes it (the
    // gamification Lambda's gamificationAction and the XP stream), so a
    // student can't give themselves XP.
    .authorization((allow) => [
      allow.owner().to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // Aggregate student gamification profile (absorbs 7 models)
  StudentProfile: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      studentId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      sectionID: a.string(),
      studentName: a.string(),
      // XP & Level (computed from StudentXPLog by Lambda)
      totalXP: a.integer().default(0),
      level: a.integer().default(1),
      // Streak (was StudentStreak)
      currentStreak: a.integer().default(0),
      longestStreak: a.integer().default(0),
      lastActivityDate: a.date(),
      freezesRemaining: a.integer().default(0),
      freezesUsed: a.integer().default(0),
      // Badges (was StudentBadge)
      badges: a.ref("BadgeEntry").array(),
      // Module progress (was StudentProgress)
      moduleProgress: a.ref("ModuleProgressEntry").array(),
      // Personal bests (was StudentPersonalBest)
      personalBests: a.ref("PersonalBestEntry").array(),
      // Skill progress (was StudentSkillProgress)
      skillProgress: a.ref("SkillProgressEntry").array(),
      // Unit memory summaries (was StudentUnitMemory): weak and strong
      // concepts and accuracy per unit. Only the student and admins, like the
      // rest of the profile; kept explicit in case the profile is ever opened
      // up again. Section instructors get the section summary from
      // StudentMemory.
      unitMemories: a
        .ref("UnitMemoryEntry")
        .array()
        .authorization((allow) => [allow.owner(), allow.group("Admins")]),
      // Leaderboard fields (was LeaderboardEntry)
      completedAssignments: a.integer(),
      onTimeSubmissions: a.integer().default(0),
      nailedItCount: a.integer(),
      lastUpdated: a.datetime(),
      // Rollup counters — maintained by XP stream handler, eliminates log scans
      reasonCounts: a.json(), // { "PERFECT_SCORE": 5, "NAILED_IT": 12, ... }
      totalSubmissions: a.integer().default(0),
      maxFailedAttemptsOnSingleRef: a.integer().default(0),
      recentSubmissionTimestamps: a.json(), // last 5 HOMEWORK_SUBMITTED timestamps
      activeDaysCount: a.integer().default(0),
      // Bounded window of StudentXPLog ids already folded into totalXP/reasonCounts/etc —
      // makes the stream handler's cumulative sum safe against DynamoDB Streams redelivery.
      recentXpLogIds: a.string().array(),
      // Cosmetic penalty (boss battle consequence)
      cosmeticPenalty: a.json(),
      // Earned cosmetic rewards (rings, titles, borders, styles, themes)
      cosmeticRewards: a.ref("CosmeticRewardEntry").array(),
      // Active debuffs from anti-badges (JSON array with expiry timestamps)
      activeDebuffs: a.json(),
      // Easter eggs discovered by this student
      easterEggs: a.ref("EasterEggProfileEntry").array(),
      // Report card — rollup of grade accuracy and engaged time stats
      reportCard: a.ref("ReportCard"),
      // Legacy: the instructor's student page used to save a generated summary
      // here on every visit. Nothing writes or reads these any more; what is
      // stored stays with the profile's owner and admins.
      summaryText: a
        .string()
        .authorization((allow) => [allow.owner(), allow.group("Admins")]),
      summaryVersion: a
        .string()
        .authorization((allow) => [allow.owner(), allow.group("Admins")]),
      summaryGeneratedAt: a
        .datetime()
        .authorization((allow) => [allow.owner(), allow.group("Admins")]),
      summaryContext: a
        .json()
        .authorization((allow) => [allow.owner(), allow.group("Admins")]),
      // Denormalized avatar config — synced from Settings.metadata on save & rebuild
      avatarStyle: a.string(),
      avatarOverrides: a.json(),
      avatarSeed: a.string(),
    })
    .secondaryIndexes((index) => [
      index("studentId").name("byStudent"),
      index("sectionID").name("bySection"),
    ])
    // The student's own (and admins'). It no longer feeds a public
    // leaderboard or profile page; section instructors see this section's
    // numbers through SectionProgress.
    // Students read their own profile; XP, level, badges, streaks and
    // avatar are written only by the backend (gamificationAction and the XP
    // stream).
    .authorization((allow) => [
      allow.owner().to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // Global platform settings — admin-only singleton for all platform-wide configuration
  PlatformSettings: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      defaultSectionLocation: a.ref("SectionLocation"),
      defaultAcceptWorkOutsideSectionDates: a.boolean().default(true),
      // === Gamification Feature Defaults ===
      // These are the system-wide defaults. Teachers can override per section.
      xpEnabled: a.boolean().default(true), // Master XP toggle
      badgesEnabled: a.boolean().default(true),
      antiBadgesEnabled: a.boolean().default(true),
      leaderboardEnabled: a.boolean().default(true),
      leaderboardAnonymous: a.boolean().default(false),
      streaksEnabled: a.boolean().default(true),
      easterEggsEnabled: a.boolean().default(true),
      groupChallengesEnabled: a.boolean().default(true),
      squadsEnabled: a.boolean().default(true),
      skillTreesEnabled: a.boolean().default(true),
      collaborativePracticeEnabled: a.boolean().default(true),
      cosmeticsEnabled: a.boolean().default(true),
      contentLocksEnabled: a.boolean().default(true),
      // === Gamification Tuning ===
      // Leveling curve — ordered thresholds defining XP needed per level
      levelThresholds: a.ref("LevelThreshold").array(),
      // XP multipliers per reason (overrides global defaults)
      xpMultipliers: a.json(), // { "PERFECT_SCORE": 1.5, "NAILED_IT": 2.0, ... }
      // XP caps
      dailyCap: a.integer(),
      weeklyCap: a.integer(),
      // Badge toggles — which badge/anti-badge types are active
      badgeConfigs: a.ref("BadgeConfig").array(),
      // Streak settings
      streakFreezesAllowed: a.integer().default(3),
      // Custom badge definitions (admin-created badges)
      customBadges: a.ref("CustomBadgeDefinition").array(),
      // Avatar unlock schedule — JSON: { unlocks: [{minLevel, tier}], glowOnLevelUp?, featureUnlockLevels? }
      avatarUnlockConfig: a.json(),
      // === AI & Document Analysis ===
      autoAnalyzeDocuments: a.boolean().default(true),
      documentAnalysisModel: a.string(), // e.g. "gpt-4", "gpt-4o"
      documentAnalysisLlmExtractionEnabled: a.boolean().default(false),
      documentAnalysisOpenAiRequestsPerMinute: a.integer().default(10),
      documentAnalysisOpenAiTokensPerMinute: a.integer().default(1000000),
      documentAnalysisOpenAiMaxConcurrentRequests: a.integer().default(1),
      documentAnalysisAnthropicRequestsPerMinute: a.integer().default(10),
      documentAnalysisAnthropicTokensPerMinute: a.integer().default(1000000),
      documentAnalysisAnthropicMaxConcurrentRequests: a.integer().default(1),
      defaultAIModel: a.string().default("gpt-4o-mini"), // default model for chat/assistant
      // === Bot Personas ===
      kaiEnabled: a.boolean().default(true), // Student tutor bot
      sageEnabled: a.boolean().default(true), // Instructor assistant bot
      kaiModel: a.string(), // Model override for Kai (defaults to defaultAIModel)
      sageModel: a.string(), // Model override for Sage
      kaiSystemPromptOverride: a.string(), // Custom system prompt (replaces default)
      sageSystemPromptOverride: a.string(), // Custom system prompt (replaces default)
      // === Agent Behavior Tuning ===
      agentMaxSteps: a.integer(), // Max tool-calling rounds per turn (default: 5)
      kaiTemperature: a.float(), // Temperature override for Kai (default: 0.7)
      kaiMaxTokens: a.integer(), // Max output tokens for Kai (default: 2000)
      kaiMaxSteps: a.integer(), // Max agent steps for Kai
      sageTemperature: a.float(), // Temperature override for Sage (default: 0.7)
      sageMaxTokens: a.integer(), // Max output tokens for Sage (default: 4000)
      sageMaxSteps: a.integer(), // Max agent steps for Sage
      // === Search Tuning ===
      searchThreshold: a.float(), // Min cosine similarity (default: 0.3)
      searchDefaultLimit: a.integer(), // Default result count (default: 5)
      // === Memory ===
      memoryEnabled: a.boolean().default(true), // Enable conversation memory
      memorySummarizationModel: a.string(), // Model for summarization (default: gpt-4o-mini)
      // === Token Budgets ===
      systemPromptBudget: a.integer(), // Max tokens for system prompt (default: 2000)
      toolResultBudget: a.integer(), // Max tokens per tool result (default: 4000)
      totalTurnBudget: a.integer(), // Max total tokens per agent turn (default: 16000)
      kaiSystemPromptBudget: a.integer(), // Per-persona system prompt budget
      sageSystemPromptBudget: a.integer(),
      kaiToolResultBudget: a.integer(), // Per-persona tool result budget
      sageToolResultBudget: a.integer(),
      kaiTotalTurnBudget: a.integer(), // Per-persona total turn budget
      sageTotalTurnBudget: a.integer(),
      enforceTokenBudget: a.boolean(), // Whether to actively enforce totalTurnBudget (default: true)
      // === Ownership ===
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
    })
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.authenticated().to(["read"]),
    ]),

  // Per-student, per-section progress — enables different XP/level/badges per section
  SectionProgress: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      studentId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      sectionId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      studentName: a.string(),
      // XP & Level (scoped to this section, computed using section's leveling curve)
      totalXP: a.integer().default(0),
      level: a.integer().default(1),
      // Streak (scoped to this section)
      currentStreak: a.integer().default(0),
      longestStreak: a.integer().default(0),
      lastActivityDate: a.date(),
      freezesRemaining: a.integer().default(0),
      freezesUsed: a.integer().default(0),
      // Badges earned in this section
      badges: a.ref("BadgeEntry").array(),
      // Active debuffs from anti-badges
      activeDebuffs: a.json(),
      // Easter eggs discovered in this section
      easterEggs: a.ref("EasterEggProfileEntry").array(),
      // Leaderboard position fields
      completedAssignments: a.integer().default(0),
      onTimeSubmissions: a.integer().default(0),
      nailedItCount: a.integer().default(0),
      lastUpdated: a.datetime(),
      // Rollup counters — maintained by stream handler (same as StudentProfile)
      reasonCounts: a.json(),
      totalSubmissions: a.integer().default(0),
      maxFailedAttemptsOnSingleRef: a.integer().default(0),
      recentSubmissionTimestamps: a.json(),
      activeDaysCount: a.integer().default(0),
      // Same redelivery-safety field as StudentProfile.recentXpLogIds.
      recentXpLogIds: a.string().array(),
      // Module progress within this section
      moduleProgress: a.ref("ModuleProgressEntry").array(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      // section-{sectionId}-instructors, set by the leaderboardStream Lambda.
      // Lets the section's instructors read this record (groupDefinedIn).
      instructorGroup: a.string(),
      // Denormalized avatar config — synced from Settings.metadata on save & rebuild
      avatarStyle: a.string(),
      avatarOverrides: a.json(),
      avatarSeed: a.string(),
    })
    .secondaryIndexes((index) => [
      index("studentId").name("byStudent"),
      index("sectionId").name("bySection"),
    ])
    // Student, Admins, and the section's instructors. Not readable by other
    // students: it holds per-student rollups (failed attempts, submission
    // times). Field-level rules above must not grant authenticated read: any
    // field rule a role has opens the list/get queries to that role.
    // Students read their own row; only the backend writes it (the XP
    // stream and gamificationAction), so the leaderboard total can't be
    // edited by the student.
    .authorization((allow) => [
      allow.owner().to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.groupDefinedIn("instructorGroup").to(["read"]),
    ]),

  StudentMemory: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      studentId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.groupDefinedIn("instructorGroup").to(["read"]),
        ]),
      sectionID: a.string(), // Section-scoped memory, otherwise global when null
      // section-{sectionID}-instructors for section-scoped memory, so only
      // that section's instructors can read it. Unset for global memory.
      instructorGroup: a.string(),
      unitID: a.string(), // null = global memory, set = per-unit memory
      memoryMarkdown: a.string(),
      structuredProfile: a.json(),
      lastUpdatedBy: a.string(),
      version: a.integer(),
      // Per-unit concept tracking (populated when unitID is set)
      weakConcepts: a.ref("ConceptStrength").array(),
      strongConcepts: a.ref("ConceptStrength").array(),
      confusionPairs: a.ref("ConfusionPair").array(),
      accuracyBySource: a.json(),
      totalAttempts: a.integer().default(0),
      averageAccuracy: a.float(),
      reviewPriority: a.float(),
      lastPracticedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("studentId").name("byStudent"),
      index("sectionID").name("bySection"),
      index("unitID").name("byUnit"),
    ])
    // Was readable by every Instructor. Now only the student, Admins, and
    // the instructors of the memory's section. Field-level rules above mirror
    // this: an authenticated read on any field opens list/get to everyone.
    // Students and their instructors read it; only the backend writes it
    // (gamificationAction), so a student can't rewrite what instructors read.
    .authorization((allow) => [
      allow.owner().to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.groupDefinedIn("instructorGroup").to(["read"]),
    ]),

  StudentActionRecord: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.group("Instructors").to(["read", "create", "update"]),
        ]),
      studentId: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.group("Instructors").to(["read", "create", "update"]),
        ]),
      sectionID: a.string().required(),
      createdBy: a.string().required(),
      actionType: a.string(),
      status: a.string().default("planned"),
      description: a.string().required(),
      targetDate: a.datetime(),
      outcome: a.string(),
      followUp: a.string(),
      version: a.integer().default(1),
      previousActionId: a.string(),
      createdAt: a.datetime(),
      updatedAt: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("studentId").name("byStudent"),
      index("sectionID").name("bySection"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors").to(["create", "read", "update"]),
    ]),

  EasterEgg: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      trigger: a.enum(["KEYWORD", "SCHEDULE", "SECRET_LINK", "ACHIEVEMENT"]),
      triggerValue: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      xpReward: a
        .integer()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      badgeId: a.string(),
      revealMessage: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      active: a.boolean().default(true),
      sectionID: a.id(),
      section: a.belongsTo("Section", ["sectionID"]),
      // Embedded discoveries (absorbed from EasterEggDiscovery)
      discoveries: a.ref("EasterEggDiscoveryEntry").array(),
    })
    .secondaryIndexes((index) => [index("sectionID").name("bySection")])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors"),
      allow.authenticated().to(["read"]),
    ]),

  Skill: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      title: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      description: a.string(),
      prerequisites: a.json(),
      xpReward: a.integer(),
      sectionID: a.id(),
      section: a.belongsTo("Section", ["sectionID"]),
      unitIds: a.string().array(),
      minimumAccuracy: a.integer().default(70),
    })
    .secondaryIndexes((index) => [index("sectionID").name("bySection")])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors"),
      allow.authenticated().to(["read"]),
    ]),

  Squad: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // Who started the squad, "sub::username". Informational only: the
      // leader is the member with role LEADER in members.
      owner: a.string(),
      name: a.string().required(),
      sectionID: a.string().required(),
      // section-{sectionID}-learners / -instructors, set on create. The squad
      // functions check learnerGroup before letting a student join; members
      // of instructorGroup can read the squad.
      learnerGroup: a.string(),
      instructorGroup: a.string(),
      // "sub::username" of every member, kept in step with members by the
      // squad functions (amplify/functions/section/squadMembership.ts).
      memberIds: a.string().array(),
      totalXP: a.integer().default(0),
      description: a.string(),
      // Embedded members (absorbed from SquadMembership)
      members: a.ref("SquadMember").array(),
      // Embedded posts (absorbed from SquadPost)
      posts: a.ref("SquadPostEntry").array(),
      // Squad identity
      crestSvg: a.string(),
      featuredImage: a.string(),
      // Per-challenge recaps (generated at challenge resolution)
      recaps: a.ref("SquadRecapEntry").array(),
    })
    .secondaryIndexes((index) => [index("sectionID").name("bySection")])
    // Readable only by the squad's members, its section's instructors and
    // Admins. Students cannot write squads at all: creating, joining,
    // leaving, posting, editing and team XP go through the squad functions
    // on sectionHandler, which check membership. The squads in a section are
    // listed for joining by listSectionSquads (names, crests, avatars; no
    // posts or team XP). Squads used to be readable by every signed-in user
    // and writable by anyone in the section.
    //
    // Squads made before memberIds existed are visible only to instructors
    // and Admins. Live updates for a user in more than 5 groups exceed
    // AppSync's filter limit on instructorGroup; observeQueryWithPolling
    // (src/utils) falls back to polling for them.
    .authorization((allow) => [
      allow.ownersDefinedIn("memberIds").to(["read"]),
      allow.groupDefinedIn("instructorGroup").to(["read"]),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  GroupChallenge: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      sectionID: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      title: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      targetXP: a
        .integer()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      currentXP: a.integer().default(0),
      deadline: a.datetime(),
      active: a.boolean().default(true),
      bonusMultiplier: a.float().default(1.5),
      // Campaign narrative (absorbed from Campaign model)
      setting: a.string(),
      stakes: a.string(),
      systemPromptSeed: a.string(),
      chapterOrder: a.integer(),
      unlockDate: a.datetime(),
      // Image generation
      featuredImage: a.string(),
      bodyImages: a.json(),
      // Resolution / outcome
      outcome: a.string(),
      // Cloning provenance
      clonedFrom: a.id(),
      // Rewards on completion
      rewardXP: a.integer(), // bonus XP awarded to all contributors on victory
      rewardBadge: a.string(), // badge type key to award on victory
      rewardCosmetic: a.string(), // cosmetic item key (title/border/flair)
      unlockContentId: a.id(), // Unit ID to unlock on victory
      // Scoped XP: only XP from these units contributes to this chapter
      linkedUnitIds: a.string().array(),
      // Embedded contributions (absorbed from GroupChallengeContribution)
      contributions: a.ref("ChallengeContribution").array(),
      // Bounded window of StudentXPLog ids already credited to currentXP/contributions —
      // same redelivery-safety pattern as StudentProfile.recentXpLogIds.
      creditedXpLogIds: a.string().array(),
    })
    .secondaryIndexes((index) => [index("sectionID").name("bySection")])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors"),
      allow.authenticated().to(["read"]),
    ]),

  Badge: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      title: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      description: a.string(),
      icon: a.string(),
      shape: a.enum(["circle", "hexagon", "shield", "diamond"]),
      rarity: a.enum(["common", "uncommon", "rare", "epic", "legendary"]),
      category: a.string(),
      criteria: a.json(),
      sectionID: a.id(),
      section: a.belongsTo("Section", ["sectionID"]),
      autoEvaluate: a.boolean().default(true),
    })
    .secondaryIndexes((index) => [index("sectionID").name("bySection")])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors"),
      allow.authenticated().to(["read"]),
    ]),

  // ========================================================================
  // SQUAD MESSAGING
  // ========================================================================

  SquadMessage: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      sectionID: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      // Target squads (one or many)
      recipientSquadIds: a
        .string()
        .array()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      // Template with {{SQUAD_NAME}}, {{SQUAD_RIVAL}}, {{SQUAD_XP}} vars
      template: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
      // Hydrated per-squad messages [{squadId, squadName, body}]
      resolvedMessages: a.json(),
      sentAt: a.datetime(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
        ]),
    })
    .secondaryIndexes((index) => [index("sectionID").name("bySection")])
    // An instructor's broadcast: only its author and Admins. It used to be
    // readable by every signed-in user and editable by any instructor. The app
    // does not read these yet.
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["create", "read", "update", "delete"]),
    ]),

  // ========================================================================
  // PRACTICE DRILL MODELS
  // ========================================================================

  PracticeSession: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      owner: a
        .string()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      unitID: a
        .string()
        .required()
        .authorization((allow) => [
          allow.owner().to(["create", "read", "delete"]),
          allow.group("Admins").to(["create", "read", "delete"]),
          allow.authenticated().to(["read"]),
        ]),
      // Section the drill was practiced in, from the learner's section groups
      // (src/utils/learnerSection.ts). Unset for self-study or an instructor
      // preview. Section memory and per-section drill lists use it.
      sectionID: a.string(),
      drillType: PracticeDrillType,
      data: a.json(), // Same format as Grade.data — keyed by generated block IDs
      accuracy: a.float(), // Overall accuracy 0-100
      blockCount: a.integer(), // How many blocks in this drill
      blocksCompleted: a.integer(),
      complete: a.boolean().default(false),
      xpAwarded: a.integer().default(0),
      generatedContent: a.json(), // PracticeDrillBlock[] for replay/review
      // Signed by the server that generated generatedContent; server grading
      // only grades drills whose content matches it (gradingSignature.ts).
      contentToken: a.string(),
      sourcesEnabled: a.ref("SourcesEnabled"),
      coverageSnapshot: a.ref("CoverageSnapshot").array(),
      // Collaborative practice
      collaborative: a.boolean().default(false),
      roomCode: a.string(), // Short join code for group sessions
      maxParticipants: a.integer(),
      participantIds: a.json(), // string[] — Cognito subs of participants
      // Instructor insight fields (absorbed from InstructorInsight)
      insightStudentId: a.string(),
      weakAreas: a.string().array(),
      strongAreas: a.string().array(),
      sourcesUsedList: a.string().array(),
      blockBreakdown: a.ref("BlockBreakdown"),
      insightTimestamp: a.datetime(),
    })
    .secondaryIndexes((index) => [
      index("unitID").name("byUnit"),
      index("roomCode").name("byRoomCode"),
      index("sectionID").name("bySection"),
    ])
    .authorization((allow) => [
      allow.owner(),
      allow.group("Admins").to(["read", "create", "update", "delete"]),
      allow.group("Instructors").to(["read"]),
      allow.authenticated().to(["read"]),
    ]),

  // ========================================================================
  // ANALYTICS — daily rollups for admin dashboard
  // ========================================================================

  AnalyticsSummary: a
    .model({
      _version: a.integer(),
      _lastChangedAt: a.timestamp(),
      _deleted: a.boolean(),
      // ─── Dimension keys ───
      date: a.date().required(),
      scope: a.string().required(),
      scopeId: a.string().required(),
      sectionId: a.string(), // Parent section (for unit/squad/section records)
      unitId: a.string(), // Set when scope = "unit"
      squadId: a.string(), // Set when scope = "squad"
      isWorkbook: a.boolean(), // true = workbook content
      isReview: a.boolean(), // true = peer review content
      // ─── Geolocation ───
      country: a.string(), // ISO 3166-1 alpha-2 (e.g., "US", "JP", "BR")
      region: a.string(), // Region/state (e.g., "California", "Tokyo")
      city: a.string(), // City name (optional, for page/perf scope)
      // ─── User activity ───
      dailyActiveUsers: a.integer().default(0),
      totalPageViews: a.integer().default(0),
      totalSessions: a.integer().default(0),
      avgSessionDurationMs: a.integer(),
      // ─── Engagement ───
      totalEngagedTimeMs: a.integer().default(0),
      avgEngagedTimeMs: a.integer(),
      // ─── Academic ───
      gradesSubmitted: a.integer().default(0),
      avgAccuracy: a.float(),
      workbooksStarted: a.integer().default(0),
      workbooksCompleted: a.integer().default(0),
      // ─── Chat (split by role) ───
      studentChatMessagesSent: a.integer().default(0),
      instructorChatMessagesSent: a.integer().default(0),
      // ─── AI usage ───
      documentsAnalyzed: a.integer().default(0),
      // ─── Performance (Web Vitals p75) ───
      p75LCP: a.integer(), // Largest Contentful Paint (ms)
      p75INP: a.integer(), // Interaction to Next Paint (ms)
      p75TTFB: a.integer(), // Time to First Byte (ms)
      p75FCP: a.integer(), // First Contentful Paint (ms)
      p75CLS: a.float(), // Cumulative Layout Shift (score)
      perfSampleCount: a.integer(), // Number of measurements
      // ─── JSON Rollups (on platform/section records) ───
      topPages: a.json(), // [{ path, views, avgTimeMs }]
      slowestPages: a.json(), // [{ path, p75LCP, p75INP, sampleCount }]
      topUnits: a.json(), // [{ unitId, name, completions, avgAccuracy }]
      bottomUnits: a.json(), // [{ unitId, name, completions, avgAccuracy }]
      topSquads: a.json(), // [{ squadId, name, xp, avgAccuracy }]
      bottomSquads: a.json(), // [{ squadId, name, xp, avgAccuracy }]
      topCountries: a.json(), // [{ country, sessions, avgEngagedTimeMs, p75LCP }]
    })
    .secondaryIndexes((index) => [
      index("date").sortKeys(["scope"]).name("byDate"),
      index("sectionId").sortKeys(["scope"]).name("bySection"),
      index("scope").sortKeys(["date"]).name("byScope"),
      index("country").sortKeys(["date"]).name("byCountry"),
    ])
    .authorization((allow) => [
      allow.group("Admins").to(["create", "read", "update", "delete"]),
      allow.group("Instructors").to(["read"]),
    ]),

  // ========================================================================
  // CUSTOM QUERIES & MUTATIONS (Phase D - Lambda Integration)
  // ========================================================================

  // OpenAI & Verification Queries
  verifyDefinition: a
    .query()
    .arguments({
      phrase: a.string().required(),
      expected: a.string().required(),
      definition: a.string().required(),
      model: a.string(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  verifyWord: a
    .query()
    .arguments({
      word: a.string().required(),
      expected: a.string().required(),
      definition: a.string().required(),
      model: a.string(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  verifyShortAnswer: a
    .query()
    .arguments({
      expected: a.string().required(),
      answer: a.string().required(),
      prompt: a.string().required(),
      model: a.string(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  transcribe: a
    .query()
    .arguments({
      audio: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  verifyAudio: a
    .query()
    .arguments({
      expected: a.string().required(),
      audio: a.string().required(),
      model: a.string(),
      chatModel: a.string().required(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  verifyAudioUrl: a
    .query()
    .arguments({
      expected: a.string().required(),
      audioUrl: a.string().required(),
      model: a.string().required(),
      chatModel: a.string().required(),
      prompt: a.string(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  transcribeUrl: a
    .query()
    .arguments({
      audioUrl: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  processImage: a
    .query()
    .arguments({
      image: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  processImageUrl: a
    .query()
    .arguments({
      imageUrl: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  verifyImage: a
    .query()
    .arguments({
      expected: a.string().required(),
      image: a.string().required(),
      model: a.string(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  verifyImageUrl: a
    .query()
    .arguments({
      expected: a.string().required(),
      imageUrl: a.string().required(),
      model: a.string(),
      studentMemory: a.string(),
      contentContext: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  summarizeFeedback: a
    .query()
    .arguments({
      gradeData: a.string().required(),
      assignmentData: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  // Chat & Content Mutations
  chat: a
    .mutation()
    .arguments({
      messages: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  generateAudio: a
    .mutation()
    .arguments({
      phrase: a.string().required(),
      voice: a.string(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  generateAudioFile: a
    .mutation()
    .arguments({
      phrase: a.string().required(),
      voice: a.string().required(),
      model: a.string().required(),
    })
    .returns(a.ref("File"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  generateImage: a
    .mutation()
    .arguments({
      phrase: a.string().required(),
      model: a.string(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  generateImageFile: a
    .mutation()
    .arguments({
      phrase: a.string().required(),
      model: a.string(),
    })
    .returns(a.ref("File"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(openaiHandler)),

  // Document Analysis Mutations

  generatePracticeDrill: a
    .mutation()
    .arguments({
      unitId: a.string().required(),
      drillType: a.string().required(),
      count: a.integer().required(),
      sourcesEnabled: a.json().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(generatePracticeDrillHandler)),

  analyzeDocument: a
    .mutation()
    .arguments({
      fileID: a.id().required(),
    })
    .returns(a.ref("AnalyzeDocumentResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(documentAnalysisHandler)),

  cancelDocumentAnalysis: a
    .mutation()
    .arguments({
      fileID: a.id().required(),
    })
    .returns(a.ref("CancelDocumentAnalysisResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(documentAnalysisHandler)),

  approveMedia: a
    .mutation()
    .arguments({
      parsedContentID: a.id().required(),
      approvedIndices: a.integer().array().required(),
    })
    .returns(a.ref("ApproveMediaResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(documentAnalysisHandler)),

  // Embeddings Mutations
  generateEmbeddings: a
    .mutation()
    .arguments({
      fileID: a.id().required(),
    })
    .returns(a.ref("GenerateEmbeddingsResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(embeddingsHandler)),

  generateEmbedding: a
    .mutation()
    .arguments({
      content: a.string().required(),
      model: a.string(),
      dimensions: a.integer(),
    })
    .returns(a.ref("EmbeddingResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(embeddingsHandler)),

  // Moderation Mutations
  // modelName + recordId are optional — when provided, the Lambda persists
  // moderation result directly to the record (server-authoritative write).
  moderateContent: a
    .mutation()
    .arguments({
      content: a.string().required(),
      modelName: a.string(),
      recordId: a.id(),
    })
    .returns(a.ref("ModerationResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(moderationHandler)),

  moderateImage: a
    .mutation()
    .arguments({
      imageUrl: a.string().required(),
      modelName: a.string(),
      recordId: a.id(),
    })
    .returns(a.ref("ModerationResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(moderationHandler)),

  moderateAudio: a
    .mutation()
    .arguments({
      audioUrl: a.string().required(),
      modelName: a.string(),
      recordId: a.id(),
    })
    .returns(a.ref("ModerationResult"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(moderationHandler)),

  // Section Management Mutations
  openCollabSession: a
    .mutation()
    .arguments({
      clientId: a.string().required(),
      rooms: a.string().array().required(),
    })
    .returns(a.ref("CollabSession"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(collabSessionHandler)),

  createSectionGroup: a
    .mutation()
    .arguments({
      name: a.string().required(),
      description: a.string().required(),
      location: a.ref("SectionLocation"),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  addSelfToSection: a
    .mutation()
    .arguments({
      code: a.string().required(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Instructor-initiated bulk enrollment — resolves each email to a Cognito user,
  // adds them to the section's learner group, and creates their assignment copies.
  addStudentsToSection: a
    .mutation()
    .arguments({
      sectionId: a.id().required(),
      emails: a.string().array().required(),
    })
    .returns(a.string())
    .authorization((allow) => [
      allow.group("Instructors"),
      allow.group("Admins"),
    ])
    .handler(a.handler.function(sectionHandler)),

  // Instructor-initiated removal — removes a student from the section's learner group.
  removeStudentFromSection: a
    .mutation()
    .arguments({
      sectionId: a.id().required(),
      username: a.string().required(),
    })
    .returns(a.string())
    .authorization((allow) => [
      allow.group("Instructors"),
      allow.group("Admins"),
    ])
    .handler(a.handler.function(sectionHandler)),

  // Instructor-initiated — recomputes Assignment.gradeSummary.perStudentBest[*].effective
  // and Section.studentProgress.perUnitEffective/averageGrade from already-stored
  // recentValues under the section's CURRENT gradeAggregationMethod/Overrides, so
  // changing the method mid-term doesn't require a new Grade submission to "self-heal"
  // the rollups the instructor overview dashboard reads.
  recomputeGradeAggregation: a
    .mutation()
    .arguments({
      sectionId: a.id().required(),
    })
    .returns(a.json())
    .authorization((allow) => [
      allow.group("Instructors"),
      allow.group("Admins"),
    ])
    .handler(a.handler.function(sectionHandler)),

  // Unit collaborator grants: the only way to write CollaboratorAccess. The
  // Lambda checks the caller owns the unit, is an admin or holds an edit
  // grant from the owner (grant), or owns the unit, is an admin or is the
  // collaborator leaving (revoke).
  grantCollaboratorAccess: a
    .mutation()
    .arguments({
      unitId: a.id().required(),
      collaboratorId: a.string().required(),
      permission: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  revokeCollaboratorAccess: a
    .mutation()
    .arguments({
      collaboratorAccessId: a.id().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Squad functions (amplify/functions/section/squadMembership.ts): the only
  // way students change squads. The Lambda checks section and squad
  // membership on every call. `action` is one of startSquad, joinSquad,
  // leaveSquad, postToSquad, deleteSquadPost, updateSquadProfile,
  // disbandSquad or syncSquadAvatar, and `args` holds that
  // action's arguments (SQUAD_ACTIONS lists them). One operation for all of
  // them because each Lambda-backed operation adds 6 resources to the data
  // stack's FunctionDirectiveStack, which is near CloudFormation's limit of
  // 500 resources per stack.
  squadAction: a
    .mutation()
    .arguments({
      action: a.string().required(),
      args: a.json(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Other people's published units for the Units page's Community tab.
  // Units are readable only by their owner and admins, so the section Lambda
  // reads them with IAM after checking the caller is an instructor or admin.
  listCommunityUnits: a
    .query()
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // A unit's details for a co-author holding a grant from the unit's owner
  // (the editor showed "Untitled Unit" without them).
  getSharedUnit: a
    .query()
    .arguments({ unitId: a.id().required() })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Squads in the caller's sections (or one of them), for choosing a squad
  // to join: names, crests and members' avatars, no posts or team XP.
  listSectionSquads: a
    .query()
    .arguments({ sectionId: a.string() })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Peer Review Mutations
  bindPeerReviewStorageIdentity: a
    .mutation()
    .arguments({ gradeId: a.id().required() })
    .returns(a.boolean())
    .authorization((allow) => [allow.authenticated("identityPool")])
    .handler(a.handler.function(sectionHandler)),

  createPeerReviewRoom: a
    .mutation()
    .arguments({
      gradeId: a.id().required(),
      invitedUserIds: a.string().array(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  joinPeerReview: a
    .mutation()
    .arguments({
      code: a.string().required(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Section Management Queries
  listSectionStudents: a
    .query()
    .arguments({
      sectionCode: a.string().required(),
    })
    .returns(a.ref("StudentInfo").array())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Returns a short-lived presigned/signed URL for a student's private submission file.
  // AppSync enforces that only Instructors and Admins can call this query.
  // The Lambda further validates the caller is an instructor of the grade's section
  // and that the submissionKey belongs to the grade owner (path traversal prevention).
  getCollabHistory: a
    .query()
    .arguments({
      docType: a.string().required(),
      docId: a.string().required(),
      haveCheckpoint: a.integer(),
      haveLogTs: a.float(),
      logCursor: a.string(),
    })
    .returns(a.ref("CollabHistory"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(collabHistoryHandler)),

  // Unit drafts live in the owner's private folder. Co-authors, the unit's
  // instructor groups and admins get a short-lived signed URL here after the
  // same live access check as the collaboration document; learners and
  // anyone else get null and read the published copy.
  getUnitDraftUrl: a
    .query()
    .arguments({ unitId: a.id().required() })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(collabHistoryHandler)),

  getStudentSubmissionUrl: a
    .query()
    .arguments({
      gradeId: a.id().required(),
      submissionKey: a.string().required(),
    })
    .returns(a.string())
    .authorization((allow) => [
      allow.group("Instructors"),
      allow.group("Admins"),
    ])
    .handler(a.handler.function(sectionHandler)),

  // Batch form of getStudentSubmissionUrl: signs every recording and photo of
  // one grade in a single call, with the same authorization checks.
  getStudentSubmissionUrls: a
    .query()
    .arguments({
      gradeId: a.id().required(),
      submissionKeys: a.string().required().array().required(),
    })
    .returns(a.ref("SubmissionUrl").array())
    .authorization((allow) => [
      allow.group("Instructors"),
      allow.group("Admins"),
    ])
    .handler(a.handler.function(sectionHandler)),

  // The only write path for a student's Grade and GradeResponse items (see
  // amplify/functions/section/gradeWrites.ts): creates grades, stores answers
  // with verdicts signed by server-side grading, and decides accuracy,
  // completion and late policy. Replaces saveStudentResponse.
  gradeAction: a
    .mutation()
    .arguments({
      action: a.string().required(),
      args: a.json(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Phase 6 — Issues CloudFront signed cookie values for the protected/units/* path prefix.
  // Authenticated users receive a 4-hour custom-policy cookie so their browser can fetch
  // published unit JSON, images, and audio directly from CloudFront without per-request
  // signing. The app/providers.tsx AuthGate sets these via document.cookie on login.
  getUnitsCdnCookie: a
    .query()
    .returns(a.ref("CdnCookies"))
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(sectionHandler)),

  // Phase 6 — Reads the unit draft from S3, rewrites media paths, and writes
  // protected/units/{unitId}/published.json. Also updates Unit.publishedContentVersion
  // and publishedAt in DynamoDB. Replaces the client-side publishContent() call.
  publishUnit: a
    .mutation()
    .arguments({
      unitId: a.id().required(),
    })
    .returns(a.json())
    .authorization((allow) => [
      allow.group("Instructors"),
      allow.group("Admins"),
    ])
    .handler(a.handler.function(publishUnitHandler)),

  // Phase 6 — Admin-only mutation that scans all published units and writes a
  // bigram/trigram frequency index to protected/units/ngrams/v1.json for the
  // layout suggestion system. Served via CloudFront behind the signed cookie.
  rebuildNgramIndex: a
    .mutation()
    .returns(a.json())
    .authorization((allow) => [allow.group("Admins")])
    .handler(a.handler.function(rebuildNgramIndexHandler)),

  // Gamification Mutations
  awardXP: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      reason: a.string().required(),
      referenceId: a.string(),
      sectionID: a.string(),
      unitID: a.string(),
      accuracy: a.float(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  checkBadges: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  checkBadgesBatch: a
    .mutation()
    .arguments({
      entries: a.json().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  updateStreak: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  rebuildLeaderboard: a
    .mutation()
    .arguments({
      sectionID: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  upsertStudentMemory: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      feedbackMarkdown: a.string().required(),
      source: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  bootstrapStudentMemory: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  updateStudentUnitMemoryFromGrade: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      unitID: a.string().required(),
      accuracy: a.float().required(),
      weakAreas: a.json(),
      strongAreas: a.json(),
      confusionPairs: a.json(),
      accuracyBySource: a.json(),
      sourceType: a.string(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  rebuildStudentMemoryProfile: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  checkPersonalBest: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      unitID: a.string().required(),
      score: a.float().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  recomputeProgress: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      moduleId: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  checkEasterEggs: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      submissionText: a.string().required(),
      triggerType: a.string(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  discoverEasterEgg: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      eggId: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  // Admins only: it takes any studentId and amount. Team XP is added by the
  // gamification engine (gamificationAction) with backend credentials.
  updateSquadXP: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      xpAmount: a.integer().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.group("Admins")])
    .handler(a.handler.function(gamificationHandler)),

  // The app's gamification flows (awardXP, recordGradeCompletion,
  // updateLearningMemory, advanceSkill, generateSkillTree, discoverEasterEgg,
  // rebuildLeaderboard, syncAvatar), run with backend credentials after the
  // Lambda checks the caller (amplify/functions/gamification/engineActions.ts).
  // XP logs, profiles, section progress and AI memory are read-only for
  // students, so this is how they get written.
  gamificationAction: a
    .mutation()
    .arguments({
      action: a.string().required(),
      args: a.json(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  // Admins only: it takes any student, section and amount, which let any
  // signed-in user complete a section's group challenge. Challenge XP comes
  // from the leaderboardStream Lambda, which credits each XP log once.
  contributeToChallenge: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      sectionID: a.string().required(),
      xpContributed: a.integer().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.group("Admins")])
    .handler(a.handler.function(gamificationHandler)),

  generateSkillTree: a
    .mutation()
    .arguments({
      unitID: a.id().required(),
      sectionID: a.string(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  advanceSkillProgress: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      skillId: a.string().required(),
      newStatus: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  evaluateSkillsForUnit: a
    .mutation()
    .arguments({
      studentId: a.string().required(),
      unitId: a.string().required(),
      sectionID: a.string(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  claimStorybookBadges: a
    .mutation()
    .arguments({
      completedTasks: a.string().array().required(),
      completedPersonas: a.string().array().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(gamificationHandler)),

  // Peer Review AI Mutations
  handleAIMention: a
    .mutation()
    .arguments({
      roomId: a.id().required(),
      message: a.string().required(),
      chatHistory: a.string(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(peerReviewAIHandler)),

  generateReviewSummary: a
    .mutation()
    .arguments({
      roomId: a.id().required(),
      chatLog: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(peerReviewAIHandler)),

  // Image Processing Mutations
  processFileImage: a
    .mutation()
    .arguments({
      fileID: a.id().required(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(imageProcessHandler)),

  // Generates a small blurred WebP preview next to a raw (unprocessed) image
  // path — used by ContentLockCard to tease locked content.
  generateBlurredPreview: a
    .mutation()
    .arguments({
      path: a.string().required(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(imageProcessHandler)),

  // Document Thumbnail Mutations
  processDocumentThumbnail: a
    .mutation()
    .arguments({
      fileID: a.id().required(),
    })
    .returns(a.string())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(documentThumbnailHandler)),

  // ========================================================================
  // RECYCLE BIN OPERATIONS
  // ========================================================================

  softDelete: a
    .mutation()
    .arguments({
      modelName: a.string().required(),
      id: a.id().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(recycleBinHandler)),

  restoreRecord: a
    .mutation()
    .arguments({
      modelName: a.string().required(),
      id: a.id().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(recycleBinHandler)),

  permanentDelete: a
    .mutation()
    .arguments({
      modelName: a.string().required(),
      id: a.id().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.authenticated()])
    .handler(a.handler.function(recycleBinHandler)),

  unarchiveRecord: a
    .mutation()
    .arguments({
      archiveKey: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.group("Admins")])
    .handler(a.handler.function(recycleBinHandler)),

  listArchives: a
    .query()
    .arguments({
      modelName: a.string(),
      limit: a.integer(),
      continuationToken: a.string(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.group("Admins")])
    .handler(a.handler.function(recycleBinHandler)),

  getArchive: a
    .query()
    .arguments({
      archiveKey: a.string().required(),
    })
    .returns(a.json())
    .authorization((allow) => [allow.group("Admins")])
    .handler(a.handler.function(recycleBinHandler)),
};

const schema = a
  .schema(filterSchemaForBootstrapPhase(rawSchemaDefinition))
  .authorization((allow) => [
    allow.resource(openaiHandler),
    allow.resource(documentAnalysisHandler),
    allow.resource(documentAnalysisWorkflowHandler),
    allow.resource(embeddingsHandler),
    allow.resource(mediaConvertHandler),
    allow.resource(imageProcessHandler),
    allow.resource(documentThumbnailHandler),
    allow.resource(gamificationHandler),
    allow.resource(moderationHandler),
    allow.resource(recycleBinHandler),
    allow.resource(gradeRollupStreamHandler),
    allow.resource(collabCompactorHandler).to(["query", "mutate"]),
    // Amplify grants Lambda access at schema scope; the handler checks ownership before response writes.
    allow.resource(sectionHandler).to(["query", "mutate"]),
  ]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: "userPool",
    apiKeyAuthorizationMode: {
      expiresInDays: 30,
    },
  },
});
