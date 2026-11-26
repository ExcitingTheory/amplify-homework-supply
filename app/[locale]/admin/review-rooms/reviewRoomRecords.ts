/** Peer review rooms (HomeworkRoom) for the admin review rooms page. */

import { listAllRecords } from "../_components/adminData";

type DataClient = { models: Record<string, any> };

const ROOM_SELECTION_SET = [
  "id",
  "gradeId",
  "ownerId",
  "sectionID",
  "status",
  "code",
  "invitedUserIds",
  "messages",
  "aiReviewSummary",
  "closedAt",
  "createdAt",
  "updatedAt",
] as const;

export type RoomStatus = "OPEN" | "IN_REVIEW" | "REVIEW_COMPLETE";

export const ROOM_STATUS_LABELS: Record<RoomStatus, string> = {
  OPEN: "Open",
  IN_REVIEW: "In review",
  REVIEW_COMPLETE: "Review complete",
};

export interface ReviewRoomRecord {
  id: string;
  gradeId: string;
  /** Student whose work is being reviewed. */
  ownerId?: string | null;
  sectionID?: string | null;
  status?: RoomStatus | null;
  code?: string | null;
  invitedUserIds?: (string | null)[] | null;
  messageCount: number;
  hasAiSummary: boolean;
  closedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  /** From the reviewed grade. */
  unitID?: string | null;
}

function countMessages(messages: unknown): number {
  let value = messages;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return 0;
    }
  }
  return Array.isArray(value) ? value.length : 0;
}

const GRADE_LOOKUP_CONCURRENCY = 10;

/** Unit IDs of the reviewed grades, fetched a few at a time. */
async function gradeUnits(client: DataClient, gradeIds: string[]): Promise<Map<string, string>> {
  const units = new Map<string, string>();
  const unique = Array.from(new Set(gradeIds.filter(Boolean)));
  for (let i = 0; i < unique.length; i += GRADE_LOOKUP_CONCURRENCY) {
    await Promise.all(
      unique.slice(i, i + GRADE_LOOKUP_CONCURRENCY).map(async (id) => {
        try {
          const { data } = await client.models.Grade.get({ id }, { selectionSet: ["id", "unitID"] });
          if (data?.unitID) units.set(id, data.unitID);
        } catch {
          // Unit shows as unknown.
        }
      }),
    );
  }
  return units;
}

/** Every review room, newest first, without message bodies. */
export async function loadReviewRooms(client: DataClient): Promise<ReviewRoomRecord[]> {
  const rooms = await listAllRecords<any>(client, "HomeworkRoom", ROOM_SELECTION_SET);
  const units = await gradeUnits(
    client,
    rooms.map((r) => r.gradeId),
  );
  const records: ReviewRoomRecord[] = rooms.map((r) => ({
    id: r.id,
    gradeId: r.gradeId,
    ownerId: r.ownerId,
    sectionID: r.sectionID,
    status: r.status,
    code: r.code,
    invitedUserIds: r.invitedUserIds,
    messageCount: countMessages(r.messages),
    hasAiSummary: !!(r.aiReviewSummary && String(r.aiReviewSummary).trim()),
    closedAt: r.closedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    unitID: units.get(r.gradeId) ?? null,
  }));
  const when = (r: ReviewRoomRecord) => r.updatedAt || r.createdAt || "";
  return records.sort((a, b) => when(b).localeCompare(when(a)));
}
