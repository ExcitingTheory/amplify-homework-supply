/**
 * Shared notification utilities for Lambda functions.
 * Creates Notification records via IAM-auth GraphQL.
 */

const CREATE_NOTIFICATION = `mutation CreateNotification($input: CreateNotificationInput!) {
  createNotification(input: $input) {
    id recipientId type category title body linkPath linkLabel referenceId referenceType senderName seen interacted expiresAt metadata _version _lastChangedAt _deleted
  }
}`;

const LIST_NOTIFICATIONS_BY_RECIPIENT = `query ListNotificationByRecipientId($recipientId: String!, $limit: Int, $nextToken: String) {
  listNotificationByRecipientId(recipientId: $recipientId, limit: $limit, nextToken: $nextToken) {
    items { id recipientId type referenceId createdAt _version }
    nextToken
  }
}`;

/**
 * Type → Category mapping
 */
const TYPE_TO_CATEGORY: Record<string, string> = {
  ASSIGNMENT_NEW: "ASSIGNMENT",
  ASSIGNMENT_DUE_SOON: "ASSIGNMENT",
  ASSIGNMENT_DUE_NOW: "ASSIGNMENT",
  GRADE_RECEIVED: "ASSIGNMENT",
  PEER_REVIEW_COMPLETE: "COLLABORATION",
  PEER_REVIEW_INVITE: "COLLABORATION",
  PRACTICE_SESSION_INVITE: "COLLABORATION",
  WORKBOOK_SESSION_INVITE: "COLLABORATION",
  HOMEWORK_ROOM_OPENED: "COLLABORATION",
  XP_MILESTONE: "GAMIFICATION",
  LEVEL_UP: "GAMIFICATION",
  BADGE_EARNED: "GAMIFICATION",
  BADGE_LOST: "GAMIFICATION",
  DEBUFF_APPLIED: "GAMIFICATION",
  DEBUFF_EXPIRED: "GAMIFICATION",
  STREAK_MILESTONE: "GAMIFICATION",
  STREAK_AT_RISK: "GAMIFICATION",
  PERSONAL_BEST: "GAMIFICATION",
  CHALLENGE_STARTED: "SQUAD",
  CHALLENGE_ENDING_SOON: "SQUAD",
  CHALLENGE_COMPLETED: "SQUAD",
  SQUAD_POST_NEW: "SQUAD",
  SQUAD_MEMBER_JOINED: "SQUAD",
  SQUAD_METADATA_UPDATED: "SQUAD",
  SQUAD_INVITE: "SQUAD",
  CHAT_MENTION: "CHAT",
  CHAT_NEW_MESSAGE: "CHAT",
  MODERATION_FLAGGED: "MODERATION",
  SYSTEM_ANNOUNCEMENT: "SYSTEM",
  SYSTEM_MAINTENANCE: "SYSTEM",
};

export interface CreateNotificationInput {
  recipientId: string;
  type: string;
  title: string;
  body?: string;
  linkPath?: string;
  linkLabel?: string;
  referenceId?: string;
  referenceType?: string;
  senderName?: string;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Create a single notification via GraphQL.
 * Automatically resolves `category` from `type`.
 */
export async function createNotification(
  gqlClient: any,
  input: CreateNotificationInput,
): Promise<void> {
  const category = TYPE_TO_CATEGORY[input.type] || "SYSTEM";
  try {
    await gqlClient.graphql({
      query: CREATE_NOTIFICATION,
      variables: {
        input: {
          ...input,
          category,
          seen: false,
          interacted: false,
          metadata: input.metadata ? JSON.stringify(input.metadata) : undefined,
        },
      },
    });
  } catch (err) {
    console.warn(
      `[notification] Failed to create ${input.type} for ${input.recipientId}:`,
      err,
    );
  }
}

/**
 * Create a notification only if one with the same (recipientId, type, referenceId)
 * doesn't already exist. Used for deduplication in scheduled jobs.
 * With `since`, only one created at or after that time counts as existing.
 */
export async function createNotificationIfNotExists(
  gqlClient: any,
  input: CreateNotificationInput,
  { since }: { since?: Date } = {},
): Promise<boolean> {
  if (!input.referenceId) {
    await createNotification(gqlClient, input);
    return true;
  }

  try {
    // Results come in no useful order, so read every page: a student with a
    // full inbox would otherwise get the same reminder on every run.
    let nextToken: string | null = null;
    do {
      const { data } = await gqlClient.graphql({
        query: LIST_NOTIFICATIONS_BY_RECIPIENT,
        variables: { recipientId: input.recipientId, limit: 100, nextToken },
      });
      const page: any = data?.listNotificationByRecipientId;
      const exists = (page?.items || []).some(
        (n: any) =>
          n?.type === input.type &&
          n.referenceId === input.referenceId &&
          (!since || !n.createdAt || new Date(n.createdAt) >= since),
      );
      if (exists) {
        return false; // Already exists, skip
      }
      nextToken = page?.nextToken || null;
    } while (nextToken);
  } catch (err) {
    console.warn(`[notification] Dedup check failed, creating anyway:`, err);
  }

  await createNotification(gqlClient, input);
  return true;
}

/**
 * Batch create notifications for multiple recipients.
 * Used for system announcements and section-wide notifications.
 */
export async function createNotificationsForRecipients(
  gqlClient: any,
  recipientIds: string[],
  baseInput: Omit<CreateNotificationInput, "recipientId">,
): Promise<{ created: number; failed: number }> {
  let created = 0;
  let failed = 0;

  // Process in batches of 25
  const batchSize = 25;
  for (let i = 0; i < recipientIds.length; i += batchSize) {
    const batch = recipientIds.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map((recipientId) =>
        createNotification(gqlClient, { ...baseInput, recipientId }),
      ),
    );
    for (const r of results) {
      if (r.status === "fulfilled") created++;
      else failed++;
    }
  }

  return { created, failed };
}
