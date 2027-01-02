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

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isCallResponse(record: Record<string, unknown>): boolean {
  return (
    record.blockType === "call-response" ||
    (typeof record.audioPath === "string" && record.audioPath.includes("/call-response/"))
  );
}

function peerResponse(response: unknown): unknown {
  if (!isRecord(response) || !isCallResponse(response)) return response;
  const { prompt: _prompt, ...safeResponse } = response;
  return safeResponse;
}

// A call-response record's prompt is the expected answer. Slide blocks are
// separate exercises whose prompts are the questions shown, so they are kept.
function withoutScoringPrompts(value: unknown, inCallResponse = false): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => withoutScoringPrompts(item, inCallResponse));
  }
  if (!isRecord(value)) return value;
  const scoring = inCallResponse || isCallResponse(value);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !(scoring && key === "prompt"))
      .map(([key, child]) => [
        key,
        withoutScoringPrompts(
          child,
          key !== "slide" && (scoring || (key === "responses" && isRecord(value.cues))),
        ),
      ]),
  );
}

/** Legacy answers in Grade.data, in the representation they were stored in. */
function peerGradeData(data: unknown): unknown {
  if (typeof data !== "string") return withoutScoringPrompts(data);
  try {
    return JSON.stringify(peerGradeData(JSON.parse(data)));
  } catch {
    return null;
  }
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
    grade: "data" in gradeView ? { ...gradeView, data: peerGradeData(gradeView.data) } : gradeView,
    responses: (await store.listResponses(grade.id)).map(peerResponse),
  };
}
