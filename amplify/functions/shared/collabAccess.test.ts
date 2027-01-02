import { describe, expect, it, vi } from "vitest";
import {
  evaluateCollabAccess,
  type CollabAccessRepository,
  type CollabGradeRecord,
  type CollabIdentity,
} from "./collabAccess";

const identity: CollabIdentity = {
  sub: "student-1",
  username: "student@example.com",
  liveGroups: ["section-class-1-learners"],
};

function repository(
  overrides: Partial<CollabAccessRepository> = {},
): CollabAccessRepository {
  return {
    getUnit: async () => null,
    listCollaboratorsForUnit: async () => [],
    getWord: async () => null,
    getQuestion: async () => null,
    getFile: async () => null,
    getDocument: async () => null,
    getParsedContent: async () => null,
    listUnitIdsForWord: async () => [],
    listUnitIdsForQuestion: async () => [],
    listUnitIdsForFile: async () => [],
    getGrade: async () => null,
    getPracticeSession: async () => null,
    getHomeworkRoom: async () => null,
    getSquad: async () => null,
    ...overrides,
  };
}

describe("evaluateCollabAccess", () => {
  it("ignores collaborator grants the unit's owner didn't make", async () => {
    const unit = {
      owner: "teacher-sub::teacher@example.com",
      readableGroups: [],
      writableGroups: [],
    };
    const selfGranted = repository({
      getUnit: async () => unit,
      listCollaboratorsForUnit: async () => [
        {
          collaboratorId: identity.sub,
          permission: "EDIT",
          owner: `${identity.sub}::${identity.username}`,
        },
        { collaboratorId: identity.sub, permission: "READ" },
      ],
    });

    await expect(
      evaluateCollabAccess(selfGranted, identity, { docType: "unit", docId: "unit-1" }),
    ).resolves.toBeNull();
  });

  it("applies unit ownership, dynamic groups, and collaborator permissions", async () => {
    const access = repository({
      getUnit: async () => ({
        owner: "teacher-sub::teacher@example.com",
        readableGroups: ["section-class-1-learners"],
        writableGroups: ["section-class-1-instructors"],
      }),
      listCollaboratorsForUnit: async () => [
        {
          collaboratorId: identity.sub,
          permission: "EDIT",
          owner: "teacher-sub::teacher@example.com",
        },
      ],
    });

    await expect(
      evaluateCollabAccess(access, identity, {
        docType: "unit",
        docId: "unit-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(
        repository({
          getUnit: async () => ({
            readableGroups: ["section-class-1-instructors"],
          }),
          listCollaboratorsForUnit: async () => [],
        }),
        { ...identity, liveGroups: ["section-class-1-instructors"] },
        { docType: "unit", docId: "unit-1" },
      ),
    ).resolves.toBe("r");
  });

  it("keeps a unit's live document from the learners it is assigned to", async () => {
    const access = repository({
      getUnit: async () => ({
        owner: "teacher-sub::teacher@example.com",
        readableGroups: ["section-class-1-instructors", "section-class-1-learners"],
        writableGroups: ["section-class-1-instructors"],
      }),
      listCollaboratorsForUnit: async () => [],
      getWord: async () => ({ owner: "word-owner" }),
      listUnitIdsForWord: async () => ["unit-1"],
    });

    await expect(
      evaluateCollabAccess(access, identity, { docType: "unit", docId: "unit-1" }),
    ).resolves.toBeNull();
    await expect(
      evaluateCollabAccess(
        access,
        { ...identity, liveGroups: ["Learners", "section-class-1-learners"] },
        { docType: "word", docId: "word-1" },
      ),
    ).resolves.toBeNull();
  });

  it("authorizes words only through their UnitWord links, not a question ID", async () => {
    const listUnitIdsForWord = vi.fn(async () => ["unit-1"]);
    const listUnitIdsForQuestion = vi.fn(async () => ["unit-ignored"]);
    const access = repository({
      getWord: async () => ({ owner: "word-owner" }),
      listUnitIdsForWord,
      listUnitIdsForQuestion,
      getUnit: async () => ({
        readableGroups: ["section-class-1-instructors"],
      }),
      listCollaboratorsForUnit: async () => [],
    });

    await expect(
      evaluateCollabAccess(
        access,
        { ...identity, liveGroups: ["section-class-1-instructors"] },
        { docType: "word", docId: "word-1" },
      ),
    ).resolves.toBe("r");
    expect(listUnitIdsForWord).toHaveBeenCalledWith("word-1");
    expect(listUnitIdsForQuestion).not.toHaveBeenCalled();
  });

  it("resolves questions and files through their own unit join models", async () => {
    const access = repository({
      getQuestion: async () => ({ owner: "question-owner" }),
      getFile: async () => ({ owner: "file-owner" }),
      listUnitIdsForQuestion: async () => ["unit-1"],
      listUnitIdsForFile: async () => ["unit-1"],
      getUnit: async () => ({
        writableGroups: ["section-class-1-instructors"],
      }),
      listCollaboratorsForUnit: async () => [],
    });
    const instructor: CollabIdentity = {
      ...identity,
      liveGroups: ["section-class-1-instructors"],
    };

    await expect(
      evaluateCollabAccess(access, instructor, {
        docType: "question",
        docId: "question-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(access, instructor, {
        docType: "file",
        docId: "file-1",
      }),
    ).resolves.toBe("rw");
  });

  it("limits document and ParsedContent access to their model permissions", async () => {
    const access = repository({
      getDocument: async () => ({ owner: "student-1" }),
      getParsedContent: async () => ({ owner: "different-owner" }),
    });
    const instructor: CollabIdentity = {
      ...identity,
      sub: "instructor-1",
      liveGroups: ["Instructors"],
    };

    await expect(
      evaluateCollabAccess(access, identity, {
        docType: "document",
        docId: "document-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(access, instructor, {
        docType: "document",
        docId: "document-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(access, instructor, {
        docType: "parsedContent",
        docId: "parsed-1",
      }),
    ).resolves.toBe("r");
    await expect(
      evaluateCollabAccess(repository(), identity, {
        docType: "parsedContent",
        docId: "missing",
      }),
    ).resolves.toBeNull();
  });

  it("checks workbook and practice owners, participants, and instructors", async () => {
    const access = repository({
      getGrade: async () => ({
        owner: "other",
        instructorGroup: "section-class-1-instructors",
      }),
      getPracticeSession: async () => ({
        owner: "other",
        participantIds: ["student-1"],
        unitID: "unit-1",
      }),
      getUnit: async () => ({
        writableGroups: ["section-class-1-instructors"],
      }),
    });
    const instructor: CollabIdentity = {
      ...identity,
      liveGroups: ["section-class-1-instructors"],
    };

    await expect(
      evaluateCollabAccess(access, instructor, {
        docType: "workbook",
        docId: "grade-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(access, identity, {
        docType: "practice",
        docId: "session-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(
        repository({
          getPracticeSession: async () => ({
            owner: "other",
            participantIds: [],
            unitID: "unit-1",
          }),
          getUnit: async () => ({
            writableGroups: ["section-class-1-instructors"],
          }),
        }),
        instructor,
        { docType: "practice", docId: "session-1" },
      ),
    ).resolves.toBe("r");
  });

  it("downgrades completed reviews and grants section or squad chat only to members", async () => {
    const roomAccess = repository({
      getHomeworkRoom: async () => ({
        gradeId: "grade-1",
        ownerId: "room-owner",
        invitedUserIds: ["student-1"],
        status: "REVIEW_COMPLETE",
      }),
      getGrade: async () => ({
        reviewRoomId: "room-1",
        reviewerIds: ["student-1"],
      }),
      getSquad: async () => ({
        members: [{ studentId: "student-1", role: "MEMBER" }],
      }),
    });

    await expect(
      evaluateCollabAccess(roomAccess, identity, {
        docType: "review",
        docId: "room-1",
      }),
    ).resolves.toBe("r");
    await expect(
      evaluateCollabAccess(roomAccess, identity, {
        docType: "chat",
        docId: "section.class-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(roomAccess, identity, {
        docType: "chat",
        docId: "squad.squad-1",
      }),
    ).resolves.toBe("rw");
    await expect(
      evaluateCollabAccess(roomAccess, identity, {
        docType: "ichat",
        docId: "class-1",
      }),
    ).resolves.toBeNull();
  });

  it("only grants peer chat access when room and grade both authorize the reviewer", async () => {
    const room = {
      gradeId: "grade-1",
      ownerId: "owner",
      invitedUserIds: ["student-1"],
      status: "OPEN",
    };
    const ref = { docType: "review", docId: "room-1" } as const;
    const withGrade = (grade: CollabGradeRecord | null) => repository({
      getHomeworkRoom: async () => room,
      getGrade: async () => grade,
    });
    await expect(evaluateCollabAccess(withGrade({
      reviewRoomId: "room-1", reviewerIds: ["student-1"],
    }), identity, ref)).resolves.toBe("rw");
    for (const grade of [
      null,
      { reviewRoomId: "other-room", reviewerIds: ["student-1"] },
      { reviewRoomId: "room-1", reviewerIds: [] },
      { reviewRoomId: "room-1", reviewerIds: ["student-1"], _deleted: true },
    ]) {
      await expect(evaluateCollabAccess(withGrade(grade), identity, ref)).resolves.toBeNull();
    }
    await expect(evaluateCollabAccess(repository({
      getHomeworkRoom: async () => ({ ...room, invitedUserIds: [] }),
    }), identity, ref)).resolves.toBeNull();
  });

  it("denies missing and deleted records", async () => {
    await expect(
      evaluateCollabAccess(
        repository({
          getUnit: async () => ({ _deleted: true }),
        }),
        identity,
        { docType: "unit", docId: "deleted" },
      ),
    ).resolves.toBeNull();
    await expect(
      evaluateCollabAccess(repository(), identity, {
        docType: "question",
        docId: "missing",
      }),
    ).resolves.toBeNull();
  });
});
