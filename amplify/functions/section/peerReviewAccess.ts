export interface PeerReviewGrade {
  id: string;
  unitID: string;
  reviewRoomId?: string | null;
  reviewerIds?: unknown;
  _deleted?: boolean | null;
  [key: string]: unknown;
}

export interface PeerReviewRoom {
  id: string;
  gradeId: string;
  invitedUserIds?: unknown;
  status?: string | null;
  _deleted?: boolean | null;
  [key: string]: unknown;
}

export interface PeerReviewReadStore {
  getRoom(id: string): Promise<PeerReviewRoom | null>;
  getGrade(id: string): Promise<PeerReviewGrade | null>;
  listResponses(gradeId: string): Promise<readonly unknown[]>;
}

function peerResponse(response: unknown): unknown {
  if (!response || typeof response !== "object" || Array.isArray(response)) return response;
  const record = response as Record<string, unknown>;
  const isCallResponse =
    record.blockType === "call-response" ||
    (typeof record.audioPath === "string" && record.audioPath.includes("/call-response/"));
  if (!isCallResponse) return response;
  const { prompt: _prompt, ...safeResponse } = record;
  return safeResponse;
}

export async function authorizePeerReview(
  store: PeerReviewReadStore,
  roomId: string,
  userId: string,
) {
  if (!roomId || !userId) throw new Error("Unauthorized peer review");
  const room = await store.getRoom(roomId);
  if (
    !room ||
    room.id !== roomId ||
    room._deleted ||
    !["OPEN", "IN_REVIEW", "REVIEW_COMPLETE"].includes(room.status ?? "") ||
    !Array.isArray(room.invitedUserIds) ||
    !room.invitedUserIds.includes(userId)
  ) {
    throw new Error("Unauthorized peer review");
  }
  const grade = await store.getGrade(room.gradeId);
  if (
    !grade ||
    grade.id !== room.gradeId ||
    grade._deleted ||
    grade.reviewRoomId !== roomId ||
    !Array.isArray(grade.reviewerIds) ||
    !grade.reviewerIds.includes(userId)
  ) {
    throw new Error("Unauthorized peer review");
  }
  return { room, grade };
}

export async function readPeerReview(
  store: PeerReviewReadStore,
  roomId: string,
  userId: string,
) {
  const { room, grade } = await authorizePeerReview(store, roomId, userId);
  const { invitedUserIds: _invitedUserIds, _deleted: _roomDeleted, ...roomView } = room;
  const {
    reviewerIds: _reviewerIds,
    _deleted: _gradeDeleted,
    reviewRoomId: _reviewRoomId,
    identityId: _identityId,
    verifiedStorageIdentity: _verifiedStorageIdentity,
    owner: _owner,
    ...gradeView
  } = grade;
  return {
    room: roomView,
    grade: gradeView,
    responses: (await store.listResponses(grade.id)).map(peerResponse),
  };
}
