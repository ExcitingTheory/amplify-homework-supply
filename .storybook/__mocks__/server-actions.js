/**
 * Mock server actions for Storybook
 *
 * Server actions (marked "use server") cannot be imported in Storybook's
 * client environment. These stubs return plausible mock data.
 */

import { MOCK_AUDIO_URL_1, MOCK_IMAGE_URL_1 } from "./media";

// --- app/actions/section ---
export async function joinSection(code) {
  return { success: true, sectionId: "mock-section-id" };
}

export async function createSection(data) {
  return { id: "mock-section-id", ...data };
}

export async function copyGamificationSettings(
  sourceSectionId,
  targetSectionId,
) {
  return { success: true };
}

export async function joinPeerReview(sectionId) {
  return { success: true };
}

export async function listSectionStudents(code) {
  return {
    success: true,
    students: [
      {
        id: "student-alice-sub",
        email: "alice@example.com",
        name: "Alice Johnson",
      },
      { id: "student-bob-sub", email: "bob@example.com", name: "Bob Smith" },
      {
        id: "student-carol-sub",
        email: "carol@example.com",
        name: "Carol Davis",
      },
      {
        id: "student-dave-sub",
        email: "dave@example.com",
        name: "Dave Wilson",
      },
      {
        id: "student-eve-sub",
        email: "eve@example.com",
        name: "Eve Martinez",
      },
      {
        id: "student-frank-sub",
        email: "frank@example.com",
        name: "Frank Nguyen",
      },
    ],
  };
}

export async function addStudentsToSection(sectionId, emails) {
  return {
    success: true,
    added: emails || [],
    alreadyEnrolled: [],
    notFound: [],
  };
}

export async function removeStudentFromSection(sectionId, username) {
  return { success: true };
}

export async function recomputeGradeAggregation(sectionId) {
  if (!sectionId || sectionId.trim().length === 0) {
    return { success: false, error: "Section is required" };
  }

  return { success: true, assignmentsUpdated: 0, studentsUpdated: 0 };
}

// --- app/actions/collaborator ---
export async function grantCollaboratorAccess() {
  return { success: true };
}
export async function revokeCollaboratorAccess() {
  return { success: true };
}
export async function listUnitCollaborators() {
  return { collaborators: [] };
}
export async function searchInstructors() {
  return { instructors: [] };
}

// --- app/actions/gamification ---
export async function awardXP() {
  return { success: true };
}
export async function recordGradeCompletion() {
  return { success: true };
}
export async function updateLearningMemory() {
  return { success: true };
}
export async function advanceSkill() {
  return { success: true };
}
export async function generateSkillTreeFromUnit() {
  return { skills: [] };
}
export async function discoverEasterEgg() {
  return { success: true };
}
export async function generateCampaignNarrative() {
  return { narrative: "" };
}
export async function rebuildLeaderboard() {
  return;
}

// --- app/actions/generate ---
export async function generateSpeech() {
  return { url: "" };
}
export async function generateImage() {
  return { url: "" };
}

// --- app/actions/submitAnswer ---
// Server-side grading; Storybook has no backend to sign verdicts.
export async function submitAnswer() {
  return { ok: false, error: "Grading is not available in Storybook" };
}

// --- app/actions/grading ---
export async function gradeDefinition() {
  return { answer: false, reason: "Mock", score: 0 };
}
export async function gradeShortAnswer() {
  return { answer: false, reason: "Mock", score: 0 };
}
export async function gradeImage() {
  return { answer: false, reason: "Mock", description: "Mock image", score: 0 };
}
export async function transcribeAudio() {
  return {
    answer: false,
    reason: "Mock",
    transcript: "Mock transcript",
    score: 0,
  };
}
export async function verifySketchImage() {
  return { answer: false, reason: "Mock", accuracy: 0 };
}
export async function gradeVocabularyWord({ studentWord, expectedWord } = {}) {
  const correct =
    String(studentWord ?? "").trim().toLowerCase() ===
    String(expectedWord ?? "").trim().toLowerCase();
  return correct
    ? { answer: true, reason: "Mock: correct", score: 100, verdict: "correct" }
    : { answer: false, reason: "Mock: incorrect", score: 0, verdict: "incorrect" };
}

// --- app/actions/chat ---
export async function chatCompletion() {
  return { content: "Mock response" };
}

// --- app/actions/feedback ---
export async function summarizeFeedback() {
  return { summary: "", insights: [] };
}

// --- app/actions/jobs ---
export async function listJobs(filter) {
  const jobs = [
    {
      id: "job-1",
      type: "document_analysis",
      status: "completed",
      createdAt: new Date(Date.now() - 3600000).toISOString(),
      startedAt: new Date(Date.now() - 3500000).toISOString(),
      completedAt: new Date(Date.now() - 3400000).toISOString(),
      resourceName: "Chapter1.pdf",
    },
    {
      id: "job-2",
      type: "media_transcode",
      status: "processing",
      createdAt: new Date(Date.now() - 1800000).toISOString(),
      startedAt: new Date(Date.now() - 1700000).toISOString(),
      completedAt: null,
      resourceName: "lecture.mp4",
    },
    {
      id: "job-3",
      type: "agent_job",
      status: "failed",
      createdAt: new Date(Date.now() - 7200000).toISOString(),
      startedAt: new Date(Date.now() - 7100000).toISOString(),
      completedAt: new Date(Date.now() - 7000000).toISOString(),
      error: { message: "Timeout after 300s" },
      resourceName: "Generate quiz",
    },
    {
      id: "job-4",
      type: "document_analysis",
      status: "queued",
      createdAt: new Date(Date.now() - 600000).toISOString(),
      startedAt: null,
      completedAt: null,
      resourceName: "Notes.pdf",
    },
  ];
  if (filter?.type) return jobs.filter((j) => j.type === filter.type);
  if (filter?.status) return jobs.filter((j) => j.status === filter.status);
  return jobs;
}
export async function retryJob() {
  return { success: true };
}
export async function cancelJob() {
  return { success: true };
}

// --- app/actions/moderate ---
export async function moderateContent() {
  return { flagged: false, categories: {} };
}
export async function moderateImage() {
  return { flagged: false, categories: {} };
}

// --- app/actions/moderation-notify ---
export async function notifyModerationFlagged() {
  return { success: true };
}

// --- app/actions/drill ---
export async function generatePracticeDrill() {
  return {
    blocks: [
      {
        type: "quiz",
        instruction: "What is the powerhouse of the cell?",
        sourceItemId: "drill-question-1",
        sourceType: "question",
        choices: [
          { choice: "Mitochondria", correct: true },
          { choice: "Nucleus", correct: false },
          { choice: "Ribosome", correct: false },
        ],
      },
      {
        type: "answer",
        instruction: "Define photosynthesis in your own words.",
        sourceItemId: "drill-word-1",
        sourceType: "vocabulary",
        expectedAnswer:
          "The process by which plants convert light energy into chemical energy.",
      },
    ],
  };
}

// --- app/actions/embeddings ---
export async function generateEmbedding() {
  return {
    embedding: new Array(384).fill(0),
    model: "Xenova/all-MiniLM-L6-v2",
    dimensions: 384,
    tokenCount: 10,
  };
}
export async function generateUnitEmbeddings() {
  return { success: true };
}
export async function generateFileEmbeddings() {
  return { success: true };
}
export async function analyzeDocument() {
  return { success: true, status: "completed" };
}
export async function cancelDocumentAnalysis() {
  return { success: true };
}

// --- app/actions/storage ---
export async function getStudentSubmissionUrl() {
  return { url: "https://example.com/mock-submission.pdf" };
}
export async function getStudentSubmissionUrls(_gradeId, keys = []) {
  return {
    urls: Object.fromEntries(
      keys.map((key) => [key, `https://example.com/mock/${key.split("/").pop()}`]),
    ),
  };
}

// --- app/actions/forkUnit ---
export async function forkUnit(unitId, username, identityId) {
  return { success: true, id: "mock-forked-unit-id" };
}

// --- app/actions/collaborator ---
export async function listSharedWithMe() {
  return { units: [] };
}
export async function listCommunityUnits() {
  return { units: [] };
}

// --- app/actions/peerReview ---
export async function getPeerReviewSubmissionUrls(roomId, keys) {
  const urls = {
    "private/story-learner/greeting.mp3": MOCK_AUDIO_URL_1,
    "private/story-learner/farewell.jpg": MOCK_IMAGE_URL_1,
  };
  if (roomId !== "peer-room" || !keys.length || keys.length > 100) {
    throw new Error("Invalid peer review attachment request");
  }
  return Object.fromEntries(keys.map((key) => {
    if (!Object.hasOwn(urls, key)) {
      throw new Error(`Unknown Storybook peer review attachment: ${key}`);
    }
    return [key, urls[key]];
  }));
}
export async function loadPeerReview(roomId) {
  return {
    success: true,
    room: { id: roomId, gradeId: "peer-grade", ownerId: "student-bob-sub" },
    grade: { id: "peer-grade", unitID: "peer-unit", data: "{}" },
    responses: [],
    content: JSON.stringify({
      root: { type: "root", version: 1, format: "", indent: 0, direction: null, children: [
        { type: "paragraph", version: 1, format: "", indent: 0, direction: null, children: [] },
      ] },
    }),
  };
}
export async function handleAIMention() {
  return { success: true };
}
export async function generateReviewSummary() {
  return { summary: "Mock review summary." };
}
export async function createPeerReviewRoom() {
  return { id: "mock-peer-review-room-id", success: true };
}
export async function randomAssignPeerReview() {
  return { success: true, assignedCount: 4 };
}
export async function awardTopReviewerXP() {
  return { success: true };
}

// --- Actions added since this mock was last updated. Without an export for
// each name a component imports from app/actions, every story fails to load.

// app/actions/embedding-constants (aliased here with the rest of app/actions)
export const EMBEDDING_DIMENSIONS = 384;
export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";

// app/actions/collaborator
export async function getSharedUnit() {
  return { success: false, error: "Not available in Storybook" };
}

// app/actions/confirmAssignmentDueDate
export async function confirmAssignmentDueDate() {
  return { success: true };
}

// app/actions/studentProfile
export async function createStudentActionRecord() {
  return { success: true };
}
export async function generateSectionStudentSummary() {
  return { success: false, error: "Not available in Storybook" };
}

// app/actions/debugReport
export async function sendDebugReport() {
  return { success: true };
}

// app/actions/feedback
export async function summarizeGradeForSave() {
  return { feedback: "", token: null };
}
