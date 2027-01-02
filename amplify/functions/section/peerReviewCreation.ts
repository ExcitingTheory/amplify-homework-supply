import { randomUUID } from "node:crypto";
import type { GradeCaller, StoredGrade } from "./gradeWrites";

export interface SectionMember {
  sub: string;
  username?: string;
  email?: string;
}

export interface PeerReviewRoomInput extends Record<string, unknown> {
  invitedUserIds: string[];
}

export interface PeerReviewCreationStore {
  getGrade(id: string): Promise<StoredGrade | null>;
  getRoom(id: string): Promise<{ status?: string | null } | null>;
  listMembers(sectionId: string): Promise<SectionMember[]>;
  updateGrade(
    input: Record<string, unknown>,
    expectedVersion: number | null | undefined,
  ): Promise<StoredGrade>;
  createRoom(input: PeerReviewRoomInput): Promise<void>;
}

function matchesMember(member: SectionMember, id: string): boolean {
  return member.sub === id ||
    member.username === id ||
    (!!member.username && `${member.sub}::${member.username}` === id) ||
    member.email?.toLowerCase() === id.toLowerCase();
}

export async function createPeerReview(
  store: PeerReviewCreationStore,
  caller: GradeCaller,
  gradeId: string,
  requestedReviewers: readonly string[],
) {
  if (!gradeId || gradeId.length > 200 || requestedReviewers.length > 100) {
    throw new Error("Invalid peer review request");
  }
  const grade = await store.getGrade(gradeId);
  if (!grade || grade._deleted === true || typeof grade.owner !== "string") {
    throw new Error("Grade not found");
  }
  const gradeOwner = grade.owner;
  const isOwner = caller.ownerIds.includes(gradeOwner);
  const isSectionInstructor = !!grade.sectionID &&
    caller.groups.includes(`section-${grade.sectionID}-instructors`);
  if (!isOwner && !isSectionInstructor && !caller.groups.includes("Admins")) {
    throw new Error("Unauthorized to create a review for this grade");
  }
  if (typeof grade.reviewRoomId === "string" && grade.reviewRoomId) {
    const previousRoom = await store.getRoom(grade.reviewRoomId);
    if (!previousRoom || previousRoom.status !== "REVIEW_COMPLETE") {
      throw new Error("The grade already has an active or unavailable review room");
    }
  }
  if (requestedReviewers.length && !grade.sectionID) {
    throw new Error("Reviewers require a class section");
  }

  const members = grade.sectionID ? await store.listMembers(grade.sectionID) : [];
  const ownerMatches = members.filter((member) =>
    matchesMember(member, gradeOwner.split("::")[0]) ||
    (gradeOwner.includes("::") && matchesMember(member, gradeOwner.split("::")[1])),
  );
  const ownerId = isOwner ? caller.userId : ownerMatches.length === 1 ? ownerMatches[0].sub : null;
  if (!ownerId) throw new Error("The grade owner is not a section learner");

  const reviewerIds = [...new Set(requestedReviewers.map((id) => {
    if (typeof id !== "string" || !id.trim()) throw new Error("Invalid reviewer");
    const matches = members.filter((member) => matchesMember(member, id.trim()));
    if (matches.length !== 1 || matches[0].sub === ownerId) {
      throw new Error("Reviewer must be another learner in the same section");
    }
    return matches[0].sub;
  }))];

  const roomId = randomUUID();
  const code = randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
  const updated = await store.updateGrade({
    id: grade.id,
    reviewRoomId: roomId,
    reviewerIds,
    peerReviewGroup: null,
  }, grade._version);

  try {
    await store.createRoom({
      id: roomId,
      gradeId: grade.id,
      owner: gradeOwner,
      ownerId,
      sectionID: grade.sectionID ?? null,
      status: "OPEN",
      code,
      invitedUserIds: reviewerIds,
    });
  } catch (error) {
    try {
      await store.updateGrade({
        id: grade.id,
        reviewRoomId: grade.reviewRoomId ?? null,
        reviewerIds: grade.reviewerIds ?? null,
        peerReviewGroup: grade.peerReviewGroup ?? null,
      }, updated._version);
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], "Room creation and grade rollback failed");
    }
    throw error;
  }

  return { success: true, roomId, code, invitedCount: reviewerIds.length };
}
