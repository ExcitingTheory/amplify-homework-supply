"use server";

/**
 * Peer Review Server Actions
 *
 * Wraps the peerReviewAI Lambda mutations server-side to eliminate
 * client-side AppSync GraphQL calls.
 *
 * Flow: Client → Server Action → AppSync → Lambda (peerReviewAI) → OpenAI
 */

import { getServerClient } from "@/utils/amplifyServerClient";
import { loadPublishedUnitContent } from "@/utils/publishedUnitContent";
import { collectPages } from "@/utils/parsedContentChunks";
import { moderateContent } from "./moderate";
import { notifyModerationFlagged } from "./moderation-notify";

// ============================================================================
// Handle AI Mention
// ============================================================================

export interface AIMentionResult {
  success: boolean;
  response?: string;
  error?: string;
}

/**
 * Process a @kai mention in a peer review chat room.
 * The AI reads chat context and generates a helpful response.
 */
export async function handleAIMention(
  roomId: string,
  message: string,
  chatHistory?: string,
): Promise<AIMentionResult> {
  if (!roomId) {
    return { success: false, error: "Room ID is required" };
  }
  if (!message || message.trim().length === 0) {
    return { success: false, error: "Message is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (client as any).mutations.handleAIMention({
      roomId,
      message: message.trim(),
      chatHistory: chatHistory || undefined,
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "AI mention failed";
      console.error("[peerReview action] handleAIMention errors:", errors);
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    return {
      success: true,
      response: result?.response || result?.message || undefined,
    };
  } catch (err: any) {
    console.error("[peerReview action] handleAIMention error:", err);
    return {
      success: false,
      error: err?.message || "Failed to process AI mention",
    };
  }
}

// ============================================================================
// Generate Review Summary
// ============================================================================

export interface ReviewSummaryResult {
  success: boolean;
  summary?: string;
  error?: string;
}

/**
 * Generate an AI summary of a completed peer review session.
 * Called when the review owner closes the room.
 */
export async function generateReviewSummary(
  roomId: string,
  chatLog: string,
): Promise<ReviewSummaryResult> {
  if (!roomId) {
    return { success: false, error: "Room ID is required" };
  }
  if (!chatLog || chatLog.trim().length === 0) {
    return { success: false, error: "Chat log is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (
      client as any
    ).mutations.generateReviewSummary({
      roomId,
      chatLog: chatLog.trim(),
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Summary generation failed";
      console.error(
        "[peerReview action] generateReviewSummary errors:",
        errors,
      );
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;

    // Batch-moderate the full chat log on room close (periodic Yjs moderation)
    moderateContent({ content: chatLog.trim() })
      .then(async (modResult) => {
        if (modResult.flagged) {
          const flaggedCategories = Object.entries(modResult.categories || {})
            .filter(([, v]) => v === true)
            .map(([k]) => k);
          console.warn("[peerReview] Chat log flagged on room close:", {
            roomId,
            categories: flaggedCategories,
          });
          // Look up section from room for notification routing
          try {
            const { data: room } = await (client as any).models.HomeworkRoom.get({ id: roomId });
            await notifyModerationFlagged({
              modelName: "HomeworkRoom",
              recordId: roomId,
              sectionId: room?.sectionID || undefined,
              ownerId: room?.ownerId || undefined,
              flaggedCategories,
            });
          } catch (notifyErr) {
            console.warn("[peerReview] Moderation notification failed:", notifyErr);
          }
        }
      })
      .catch((err) => console.warn("[peerReview] Batch moderation failed:", err));

    return {
      success: true,
      summary: result?.summary || result?.aiReviewSummary || undefined,
    };
  } catch (err: any) {
    console.error("[peerReview action] generateReviewSummary error:", err);
    return {
      success: false,
      error: err?.message || "Failed to generate review summary",
    };
  }
}

// ============================================================================
// Create Peer Review Room (Instructor Assignment)
// ============================================================================

export interface CreateRoomResult {
  success: boolean;
  roomId?: string;
  error?: string;
}

export interface PeerReviewResponse extends Record<string, unknown> {
  blockKey: string;
  questionKey: string;
}

export async function getPeerReviewSubmissionUrls(roomId: string, submissionKeys: string[]) {
  if (!roomId || !submissionKeys.length || submissionKeys.length > 100) {
    throw new Error("Invalid peer review attachment request");
  }
  const { data, errors } = await getServerClient().mutations.gradeAction({
    action: "peerReviewSubmissionUrls",
    args: JSON.stringify({ roomId, submissionKeys }),
  });
  if (errors?.length) throw new Error(errors[0]?.message || "Peer review attachments unavailable");
  const result = typeof data === "string" ? JSON.parse(data) : data;
  const requested = new Set(submissionKeys);
  if (
    !Array.isArray(result) || result.length !== requested.size ||
    result.some((item) =>
      !item || typeof item.key !== "string" || !requested.delete(item.key) ||
      typeof item.url !== "string"
    )
  ) {
    throw new Error("Peer review attachment response is incomplete");
  }
  return Object.fromEntries(result.map((item) => [item.key, item.url])) as Record<string, string>;
}

export async function loadPeerReview(roomId: string) {
  if (!roomId) return { success: false as const, error: "Room ID is required" };
  try {
    const client = getServerClient();
    const { data, errors } = await client.mutations.gradeAction({
      action: "readPeerReview",
      args: JSON.stringify({ roomId }),
    });
    if (errors?.length) throw new Error(errors[0]?.message || "Peer review access failed");
    const result = typeof data === "string" ? JSON.parse(data) : data;
    if (
      !result || typeof result !== "object" || Array.isArray(result) ||
      !result.room || !result.grade || !Array.isArray(result.responses) ||
      result.room.id !== roomId || result.room.gradeId !== result.grade.id ||
      typeof result.grade.unitID !== "string" ||
      result.responses.some((item: unknown) =>
        !item || typeof item !== "object" ||
        typeof (item as PeerReviewResponse).blockKey !== "string" ||
        typeof (item as PeerReviewResponse).questionKey !== "string",
      )
    ) {
      throw new Error("Peer review data is incomplete");
    }
    const content = await loadPublishedUnitContent(result.grade.unitID);
    if (!content) throw new Error("Published workbook content is unavailable");
    return {
      success: true as const,
      room: result.room,
      grade: result.grade,
      responses: result.responses as PeerReviewResponse[],
      content,
    };
  } catch (error) {
    console.error("[peerReview action] Loading review failed:", error);
    return { success: false as const, error: "Failed to load peer review" };
  }
}

/**
 * Create a HomeworkRoom for a specific grade and invite reviewer(s).
 * Called by the instructor to manually assign peer review.
 */
export async function createPeerReviewRoom(
  gradeId: string,
  reviewerIds: string[],
  sectionId: string,
  ownerId: string,
): Promise<CreateRoomResult> {
  if (!gradeId || !sectionId || !ownerId) {
    return {
      success: false,
      error: "gradeId, sectionId, and ownerId are required",
    };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await client.mutations.createPeerReviewRoom({
      gradeId,
      invitedUserIds: reviewerIds,
    });

    if (errors?.length) {
      console.error("[peerReview action] createPeerReviewRoom errors:", errors);
      return {
        success: false,
        error: errors[0]?.message || "Failed to create room",
      };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    if (!result?.success || typeof result.roomId !== "string" || !result.roomId) {
      return { success: false, error: "Peer review room creation returned no room" };
    }
    return { success: true, roomId: result.roomId };
  } catch (err: any) {
    console.error("[peerReview action] createPeerReviewRoom error:", err);
    return {
      success: false,
      error: err?.message || "Failed to create peer review room",
    };
  }
}

// ============================================================================
// Random-Assign Peer Review
// ============================================================================

export interface RandomAssignResult {
  success: boolean;
  created: number;
  pairs: Array<{ gradeOwner: string; reviewer: string; roomId: string }>;
  error?: string;
}

/**
 * Randomly pair students who have completed grades for a unit but have no open review room.
 * Creates HomeworkRooms for each pairing.
 */
export async function randomAssignPeerReview(
  sectionId: string,
  unitId: string,
): Promise<RandomAssignResult> {
  if (!sectionId || !unitId) {
    return {
      success: false,
      created: 0,
      pairs: [],
      error: "sectionId and unitId are required",
    };
  }

  const client = getServerClient();

  try {
    // Fetch all completed grades for this section+unit
    const gradesData = await collectPages<unknown>(async (nextToken) => {
      const page = await (client as any).models.Grade.list({
        filter: {
          sectionID: { eq: sectionId },
          unitID: { eq: unitId },
          complete: { eq: true },
        },
        nextToken,
      });
      if (page.errors?.length) throw new Error(page.errors[0]?.message || "Failed to load grades");
      if (!Array.isArray(page.data)) throw new Error("Grades are unavailable");
      return page;
    });

    const grades = gradesData.map((grade) => {
      if (!grade || typeof grade !== "object" || !("id" in grade) ||
          typeof grade.id !== "string" || !grade.id || !("owner" in grade) ||
          typeof grade.owner !== "string" || !grade.owner) {
        throw new Error("A completed grade is missing its owner or ID");
      }
      return { id: grade.id, owner: grade.owner };
    });
    if (grades.length < 2) {
      return {
        success: false,
        created: 0,
        pairs: [],
        error: "Not enough completed grades to pair",
      };
    }

    // Fetch existing open rooms for this section
    const roomsData = await collectPages<unknown>(async (nextToken) => {
      const page = await (client as any).models.HomeworkRoom.list({
        filter: {
          sectionID: { eq: sectionId },
          status: { ne: "REVIEW_COMPLETE" },
        },
        nextToken,
      });
      if (page.errors?.length) throw new Error(page.errors[0]?.message || "Failed to load rooms");
      if (!Array.isArray(page.data)) throw new Error("Review rooms are unavailable");
      return page;
    });
    const assignedGradeIds = new Set(roomsData.map((room) => {
      if (!room || typeof room !== "object" || !("gradeId" in room) ||
          typeof room.gradeId !== "string" || !room.gradeId) {
        throw new Error("A review room is missing its grade ID");
      }
      return room.gradeId;
    }));

    // Filter to grades without rooms
    const unassignedGrades = grades.filter(
      (g) => !assignedGradeIds.has(g.id),
    );
    const completedAttemptByOwner = new Map<string, (typeof unassignedGrades)[number]>();
    for (const grade of unassignedGrades) {
      if (typeof grade.owner === "string" && grade.owner && !completedAttemptByOwner.has(grade.owner)) {
        completedAttemptByOwner.set(grade.owner, grade);
      }
    }
    const eligibleGrades = [...completedAttemptByOwner.values()];
    if (eligibleGrades.length < 2) {
      return {
        success: false,
        created: 0,
        pairs: [],
        error: "All grades already have review rooms",
      };
    }

    // Shuffle and pair
    const shuffled = [...eligibleGrades].sort(() => Math.random() - 0.5);
    const pairs: Array<{
      gradeOwner: string;
      reviewer: string;
      roomId: string;
    }> = [];

    for (let i = 0; i < shuffled.length - 1; i += 2) {
      const gradeA = shuffled[i];
      const gradeB = shuffled[i + 1];

      for (const [grade, reviewer] of [[gradeA, gradeB.owner], [gradeB, gradeA.owner]] as const) {
        const room = await createPeerReviewRoom(
          grade.id,
          [reviewer],
          sectionId,
          grade.owner,
        );
        if (!room.success || !room.roomId) {
          return {
            success: false,
            created: pairs.length,
            pairs,
            error: room.error || "Failed to create a peer review room",
          };
        }
        pairs.push({
          gradeOwner: grade.owner,
          reviewer,
          roomId: room.roomId,
        });
      }
    }

    return { success: true, created: pairs.length, pairs };
  } catch (err: any) {
    console.error("[peerReview action] randomAssignPeerReview error:", err);
    return {
      success: false,
      created: 0,
      pairs: [],
      error: err?.message || "Failed to random-assign",
    };
  }
}

// ============================================================================
// Award Top Reviewer XP
// ============================================================================

export interface TopReviewerResult {
  success: boolean;
  studentId?: string;
  reviewCount?: number;
  xpAwarded?: boolean;
  error?: string;
}

/**
 * Find the student with the most completed peer reviews for a unit in a section,
 * then award them PEER_REVIEW_TOP_REVIEWER XP. Badge check is triggered automatically
 * by the gamification Lambda.
 */
export async function awardTopReviewerXP(
  sectionId: string,
  unitId: string,
): Promise<TopReviewerResult> {
  if (!sectionId || !unitId) {
    return { success: false, error: "sectionId and unitId are required" };
  }

  const client = getServerClient();

  try {
    // Fetch all completed rooms for this section whose grade belongs to this unit
    const { data: gradesData } = await (client as any).models.Grade.list({
      filter: {
        sectionID: { eq: sectionId },
        unitID: { eq: unitId },
        complete: { eq: true },
      },
    });
    const grades: any[] = (gradesData ?? []).filter(
      (g: any) => g != null && g.id != null,
    );
    const gradeIds = new Set(grades.map((g: any) => g.id));

    const { data: roomsData } = await (client as any).models.HomeworkRoom.list({
      filter: {
        sectionID: { eq: sectionId },
        status: { eq: "REVIEW_COMPLETE" },
      },
    });
    const completedRooms: any[] = (roomsData ?? []).filter(
      (r: any) => r != null && gradeIds.has(r.gradeId),
    );

    if (completedRooms.length === 0) {
      return {
        success: false,
        error: "No completed peer reviews found for this unit",
      };
    }

    // Count reviews given per student (reviewers are in invitedUserIds)
    const reviewCounts: Record<string, number> = {};
    for (const room of completedRooms) {
      const reviewers: string[] = room.invitedUserIds ?? [];
      for (const reviewer of reviewers) {
        if (reviewer)
          reviewCounts[reviewer] = (reviewCounts[reviewer] ?? 0) + 1;
      }
    }

    if (Object.keys(reviewCounts).length === 0) {
      return { success: false, error: "No reviewers found in completed rooms" };
    }

    // Find top reviewer
    const [topStudentId, topCount] = Object.entries(reviewCounts).sort(
      ([, a], [, b]) => b - a,
    )[0];

    // Award XP via gamification action
    const { awardXP } = await import("./gamification");
    const xpResult = await awardXP(
      topStudentId,
      "PEER_REVIEW_TOP_REVIEWER",
      `top-reviewer-${sectionId}-${unitId}`,
      sectionId,
      unitId,
    );

    return {
      success: true,
      studentId: topStudentId,
      reviewCount: topCount,
      xpAwarded: !xpResult?.alreadyAwarded,
    };
  } catch (err: any) {
    console.error("[peerReview action] awardTopReviewerXP error:", err);
    return {
      success: false,
      error: err?.message || "Failed to award top reviewer XP",
    };
  }
}
