"use server";

/**
 * Section Server Actions
 *
 * Replaces client-side section operations that traverse:
 * Client → AppSync GraphQL → Lambda → Cognito/DynamoDB → Lambda → AppSync → Client
 *
 * New flow: Client → Server Action → AppSync GraphQL → Lambda (1 fewer hop)
 *
 * Note: Cognito group management (addSelfToSection) must remain backed by
 * the Lambda since it requires IAM admin privileges for Cognito.
 */

import { getServerClient } from "@/utils/amplifyServerClient";

// ============================================================================
// Join Section
// ============================================================================

export interface JoinSectionResult {
  success: boolean;
  sectionName?: string;
  sectionId?: string;
  error?: string;
}

/**
 * Join a section by code — adds the current user to the section's Cognito group
 * and creates a membership record.
 *
 * This calls the `addSelfToSection` Lambda mutation server-side.
 */
export async function joinSection(code: string): Promise<JoinSectionResult> {
  if (!code || code.trim().length === 0) {
    return { success: false, error: "Section code is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (client as any).mutations.addSelfToSection({
      code: code.trim(),
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to join section";
      console.error("[section action] joinSection errors:", errors);
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    return {
      success: true,
      sectionName: result?.sectionName || result?.name || undefined,
      sectionId: result?.sectionId || result?.id || undefined,
    };
  } catch (err: any) {
    console.error("[section action] joinSection error:", err);
    return { success: false, error: err?.message || "Failed to join section" };
  }
}

// ============================================================================
// Create Section Group (Instructor)
// ============================================================================

export interface CreateSectionResult {
  success: boolean;
  sectionId?: string;
  code?: string;
  error?: string;
}

/**
 * Create a new section with a generated join code.
 * Instructor-only operation — creates the Cognito group and section record.
 * Optionally copies gamification settings from another section.
 */
export async function createSection(
  name: string,
  description?: string,
  copySettingsFromSectionId?: string,
): Promise<CreateSectionResult> {
  if (!name || name.trim().length === 0) {
    return { success: false, error: "Section name is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (client as any).mutations.createSectionGroup(
      {
        name: name.trim(),
        // Required by the API: null fails, an empty one is fine
        description: description?.trim() ?? "",
      },
    );

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to create section";
      console.error("[section action] createSection errors:", errors);
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    const sectionId = result?.id || result?.sectionId;

    // Copy gamification settings from source section if specified
    if (copySettingsFromSectionId && sectionId) {
      try {
        await (client as any).mutations.copyGamificationSettings({
          sourceSectionId: copySettingsFromSectionId,
          targetSectionId: sectionId,
        });
      } catch (copyErr: any) {
        console.warn(
          "[section action] Failed to copy gamification settings:",
          copyErr?.message,
        );
        // Don't fail section creation if settings copy fails
      }
    }

    return {
      success: true,
      sectionId,
      code: result?.code,
    };
  } catch (err: any) {
    console.error("[section action] createSection error:", err);
    return {
      success: false,
      error: err?.message || "Failed to create section",
    };
  }
}

// ============================================================================
// Copy Gamification Settings Between Sections
// ============================================================================

export interface CopySettingsResult {
  success: boolean;
  error?: string;
}

/**
 * Copy gamification settings (leveling curve, XP multipliers, badge configs)
 * from one section to another. Overwrites existing settings on the target.
 */
export async function copyGamificationSettings(
  sourceSectionId: string,
  targetSectionId: string,
): Promise<CopySettingsResult> {
  if (!sourceSectionId || !targetSectionId) {
    return {
      success: false,
      error: "Both source and target section IDs are required",
    };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (
      client as any
    ).mutations.copyGamificationSettings({
      sourceSectionId,
      targetSectionId,
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to copy settings";
      return { success: false, error: errorMsg };
    }

    return { success: true };
  } catch (err: any) {
    console.error("[section action] copyGamificationSettings error:", err);
    return { success: false, error: err?.message || "Failed to copy settings" };
  }
}

// ============================================================================
// Join Peer Review Room
// ============================================================================

export interface JoinPeerReviewResult {
  success: boolean;
  roomId?: string;
  error?: string;
}

/**
 * Join a peer review room by code.
 */
export async function joinPeerReview(
  code: string,
): Promise<JoinPeerReviewResult> {
  if (!code || code.trim().length === 0) {
    return { success: false, error: "Review room code is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (client as any).mutations.joinPeerReview({
      code: code.trim(),
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to join peer review";
      console.error("[section action] joinPeerReview errors:", errors);
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    if (!result?.success || typeof result.roomId !== "string" || !result.roomId) {
      return { success: false, error: "Peer review join returned no room" };
    }
    return {
      success: true,
      roomId: result.roomId,
    };
  } catch (err: any) {
    console.error("[section action] joinPeerReview error:", err);
    return {
      success: false,
      error: err?.message || "Failed to join peer review",
    };
  }
}

// ============================================================================
// List Section Students
// ============================================================================

export interface StudentInfo {
  id: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  preferredName?: string;
  email?: string;
}

export interface ListSectionStudentsResult {
  success: boolean;
  students?: StudentInfo[];
  error?: string;
}

/**
 * List students in a section by section code.
 * Wraps the `listSectionStudents` Lambda query server-side.
 */
export async function listSectionStudents(
  sectionCode: string,
): Promise<ListSectionStudentsResult> {
  if (!sectionCode || sectionCode.trim().length === 0) {
    return { success: false, error: "Section code is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (client as any).queries.listSectionStudents({
      sectionCode: sectionCode.trim(),
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to list students";
      console.error("[section action] listSectionStudents errors:", errors);
      return { success: false, error: errorMsg };
    }

    const students = Array.isArray(data) ? data : [];
    return { success: true, students };
  } catch (err: any) {
    console.error("[section action] listSectionStudents error:", err);
    return {
      success: false,
      error: err?.message || "Failed to list section students",
    };
  }
}

// ============================================================================
// Bulk Roster Enrollment (Instructor)
// ============================================================================

export interface AddStudentsToSectionResult {
  success: boolean;
  added?: string[];
  alreadyEnrolled?: string[];
  notFound?: string[];
  error?: string;
}

/**
 * Instructor-initiated bulk enrollment. Resolves each email to a Cognito user,
 * adds them to the section's learner group, and creates their assignment copies.
 * Wraps the `addStudentsToSection` Lambda mutation server-side.
 */
export async function addStudentsToSection(
  sectionId: string,
  emails: string[],
): Promise<AddStudentsToSectionResult> {
  if (!sectionId || sectionId.trim().length === 0) {
    return { success: false, error: "Section is required" };
  }

  const cleaned = Array.from(
    new Set(
      (emails || [])
        .map((e) => (e || "").trim().toLowerCase())
        .filter((e) => e.length > 0),
    ),
  );

  if (cleaned.length === 0) {
    return { success: false, error: "At least one email is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (
      client as any
    ).mutations.addStudentsToSection({
      sectionId: sectionId.trim(),
      emails: cleaned,
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to enroll students";
      console.error("[section action] addStudentsToSection errors:", errors);
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    return {
      success: true,
      added: result?.added || [],
      alreadyEnrolled: result?.alreadyEnrolled || [],
      notFound: result?.notFound || [],
    };
  } catch (err: any) {
    console.error("[section action] addStudentsToSection error:", err);
    return {
      success: false,
      error: err?.message || "Failed to enroll students",
    };
  }
}

export interface RemoveStudentFromSectionResult {
  success: boolean;
  error?: string;
}

/**
 * Instructor-initiated removal — removes a student from the section's learner group.
 * Wraps the `removeStudentFromSection` Lambda mutation server-side.
 */
export async function removeStudentFromSection(
  sectionId: string,
  username: string,
): Promise<RemoveStudentFromSectionResult> {
  if (!sectionId || sectionId.trim().length === 0) {
    return { success: false, error: "Section is required" };
  }
  if (!username || username.trim().length === 0) {
    return { success: false, error: "Student is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (
      client as any
    ).mutations.removeStudentFromSection({
      sectionId: sectionId.trim(),
      username: username.trim(),
    });

    if (errors?.length) {
      const errorMsg = errors[0]?.message || "Failed to remove student";
      console.error(
        "[section action] removeStudentFromSection errors:",
        errors,
      );
      return { success: false, error: errorMsg };
    }

    void data;
    return { success: true };
  } catch (err: any) {
    console.error("[section action] removeStudentFromSection error:", err);
    return {
      success: false,
      error: err?.message || "Failed to remove student",
    };
  }
}

export interface RecomputeGradeAggregationResult {
  success: boolean;
  assignmentsUpdated?: number;
  studentsUpdated?: number;
  error?: string;
}

/**
 * Instructor-initiated — recomputes Assignment.gradeSummary/Section.studentProgress
 * `effective` grades from already-stored recentValues under the section's CURRENT
 * gradeAggregationMethod/Overrides, so changing the method mid-term doesn't require
 * a new Grade submission for the instructor dashboard to reflect it.
 * Wraps the `recomputeGradeAggregation` Lambda mutation server-side.
 */
export async function recomputeGradeAggregation(
  sectionId: string,
): Promise<RecomputeGradeAggregationResult> {
  if (!sectionId || sectionId.trim().length === 0) {
    return { success: false, error: "Section is required" };
  }

  const client = getServerClient();

  try {
    const { data, errors } = await (
      client as any
    ).mutations.recomputeGradeAggregation({
      sectionId: sectionId.trim(),
    });

    if (errors?.length) {
      const errorMsg =
        errors[0]?.message || "Failed to recompute grade aggregation";
      console.error(
        "[section action] recomputeGradeAggregation errors:",
        errors,
      );
      return { success: false, error: errorMsg };
    }

    const result = typeof data === "string" ? JSON.parse(data) : data;
    return {
      success: true,
      assignmentsUpdated: result?.assignmentsUpdated ?? 0,
      studentsUpdated: result?.studentsUpdated ?? 0,
    };
  } catch (err: any) {
    console.error("[section action] recomputeGradeAggregation error:", err);
    return {
      success: false,
      error: err?.message || "Failed to recompute grade aggregation",
    };
  }
}
