interface ReviewRoom {
  id?: unknown;
  gradeId?: unknown;
  ownerId?: unknown;
  invitedUserIds?: unknown;
  status?: unknown;
  _deleted?: unknown;
}

interface ReviewGrade {
  id?: unknown;
  owner?: unknown;
  reviewRoomId?: unknown;
  reviewerIds?: unknown;
  _deleted?: unknown;
}

interface ReviewIdentity {
  sub?: unknown;
  username?: unknown;
  claims?: Record<string, unknown>;
}

export function authorizeReviewAI(
  roomId: string,
  room: ReviewRoom | null | undefined,
  grade: ReviewGrade | null | undefined,
  identity: ReviewIdentity | null | undefined,
  ownerOnly: boolean,
): void {
  const sub = identity?.sub;
  const username = identity?.claims?.["cognito:username"] ?? identity?.username;
  if (
    typeof sub !== "string" || !sub ||
    !room || room.id !== roomId || room._deleted ||
    (room.status !== "OPEN" && room.status !== "IN_REVIEW") ||
    !grade || grade.id !== room.gradeId || grade._deleted ||
    grade.reviewRoomId !== roomId
  ) {
    throw new Error("Unauthorized peer review");
  }
  const ownerIds = [sub];
  if (typeof username === "string" && username) ownerIds.push(username, `${sub}::${username}`);
  const isOwner = room.ownerId === sub && typeof grade.owner === "string" && ownerIds.includes(grade.owner);
  const isReviewer = Array.isArray(room.invitedUserIds) && room.invitedUserIds.includes(sub) &&
    Array.isArray(grade.reviewerIds) && grade.reviewerIds.includes(sub);
  if (!isOwner && (ownerOnly || !isReviewer)) {
    throw new Error("Unauthorized peer review");
  }
}
