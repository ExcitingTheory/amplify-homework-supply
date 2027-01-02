import type { GradeCaller, StoredGrade } from "./gradeWrites";
import type { SectionMember } from "./peerReviewCreation";

interface JoinRoom {
  id: string;
  gradeId: string;
  ownerId: string;
  sectionID?: string | null;
  status?: string | null;
  invitedUserIds?: unknown;
  _version?: number | null;
  _deleted?: boolean | null;
}

export interface PeerReviewJoinStore {
  findRooms(code: string): Promise<JoinRoom[]>;
  getGrade(id: string): Promise<StoredGrade | null>;
  listMembers(sectionId: string): Promise<SectionMember[]>;
  updateGrade(input: Record<string, unknown>, version: number | null | undefined): Promise<StoredGrade>;
  updateRoom(input: Record<string, unknown>, version: number | null | undefined): Promise<void>;
}

function ids(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) {
    throw new Error("Invalid peer review membership");
  }
  return value;
}

export async function joinPeerReview(
  store: PeerReviewJoinStore,
  caller: GradeCaller,
  code: string,
) {
  if (!/^[A-Z0-9]{6,8}$/.test(code)) throw new Error("Invalid review code");
  const rooms = await store.findRooms(code);
  if (rooms.length !== 1 || rooms[0]._deleted) throw new Error("Review room not found");
  const room = rooms[0];
  if (room.status !== "OPEN" && room.status !== "IN_REVIEW") {
    throw new Error("This peer review session has ended");
  }
  const grade = await store.getGrade(room.gradeId);
  if (
    !grade || grade._deleted === true || grade.reviewRoomId !== room.id ||
    !grade.sectionID || grade.sectionID !== room.sectionID
  ) {
    throw new Error("Review room is unavailable");
  }
  if (room.ownerId === caller.userId || (typeof grade.owner === "string" && caller.ownerIds.includes(grade.owner))) {
    throw new Error("You cannot join your own review room");
  }
  const members = await store.listMembers(grade.sectionID);
  if (!members.some((member) => member.sub === caller.userId)) {
    throw new Error("You must be in the same class section to join this review");
  }
  const invited = ids(room.invitedUserIds);
  const reviewers = ids(grade.reviewerIds);
  const hasRoomAccess = invited.includes(caller.userId);
  const hasGradeAccess = reviewers.includes(caller.userId);
  if (hasRoomAccess && hasGradeAccess) {
    return { success: true, roomId: room.id, gradeId: grade.id, alreadyJoined: true };
  }

  let updatedGrade: StoredGrade | undefined;
  if (!hasGradeAccess) {
    updatedGrade = await store.updateGrade({
      id: grade.id,
      reviewerIds: [...reviewers, caller.userId],
    }, grade._version);
  }
  if (!hasRoomAccess) {
    try {
      await store.updateRoom({ id: room.id, invitedUserIds: [...invited, caller.userId] }, room._version);
    } catch (error) {
      if (updatedGrade) {
        try {
          await store.updateGrade({ id: grade.id, reviewerIds: grade.reviewerIds ?? null }, updatedGrade._version);
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], "Review join and grade rollback failed");
        }
      }
      throw error;
    }
  }
  return { success: true, roomId: room.id, gradeId: grade.id, alreadyJoined: false };
}
