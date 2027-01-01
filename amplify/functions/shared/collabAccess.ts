import type {
  CollabAccessMode,
  CollabDocumentRef,
} from "./collabTicket";
import { isGrantFromUnitOwner } from "../../../src/utils/collaboratorGrants.js";

interface AccessRecord {
  [key: string]: unknown;
  owner?: unknown;
  _deleted?: unknown;
  deletedAt?: unknown;
}

export interface CollabIdentity {
  sub: string;
  username?: string;
  liveGroups: readonly string[];
}

export interface CollabUnitRecord extends AccessRecord {
  readableGroups?: unknown;
  writableGroups?: unknown;
}

export interface CollabCollaboratorRecord extends Record<string, unknown> {
  collaboratorId?: unknown;
  permission?: unknown;
  owner?: unknown;
  _deleted?: unknown;
  deletedAt?: unknown;
}

export interface CollabPracticeSessionRecord extends AccessRecord {
  unitID?: unknown;
  participantIds?: unknown;
}

export interface CollabGradeRecord extends AccessRecord {
  instructorGroup?: unknown;
  reviewRoomId?: unknown;
  reviewerIds?: unknown;
}

export interface CollabHomeworkRoomRecord extends AccessRecord {
  gradeId?: unknown;
  ownerId?: unknown;
  invitedUserIds?: unknown;
  status?: unknown;
}

export interface CollabSquadRecord extends AccessRecord {
  members?: unknown;
}

export interface CollabParsedContentRecord extends AccessRecord {
  documentID?: unknown;
}

export interface CollabAccessRepository {
  getUnit(id: string): Promise<CollabUnitRecord | null>;
  listCollaboratorsForUnit(
    unitId: string,
  ): Promise<CollabCollaboratorRecord[]>;
  getWord(id: string): Promise<AccessRecord | null>;
  getQuestion(id: string): Promise<AccessRecord | null>;
  getFile(id: string): Promise<AccessRecord | null>;
  getDocument(id: string): Promise<AccessRecord | null>;
  getParsedContent(id: string): Promise<CollabParsedContentRecord | null>;
  listUnitIdsForWord(wordId: string): Promise<string[]>;
  listUnitIdsForQuestion(questionId: string): Promise<string[]>;
  listUnitIdsForFile(fileId: string): Promise<string[]>;
  getGrade(id: string): Promise<CollabGradeRecord | null>;
  getPracticeSession(id: string): Promise<CollabPracticeSessionRecord | null>;
  getHomeworkRoom(id: string): Promise<CollabHomeworkRoomRecord | null>;
  getSquad(id: string): Promise<CollabSquadRecord | null>;
}

function ownerIdentifiers(identity: CollabIdentity): Set<string> {
  const identifiers = [identity.sub, identity.username].filter(
    (value): value is string => Boolean(value),
  );
  if (identity.username) {
    identifiers.push(`${identity.sub}::${identity.username}`);
  }
  return new Set(identifiers);
}

function isOwner(
  record: AccessRecord,
  identifiers: ReadonlySet<string>,
  subject: string,
): boolean {
  return (
    typeof record.owner === "string" &&
    (identifiers.has(record.owner) || record.owner.startsWith(`${subject}::`))
  );
}

function isDeleted(record: AccessRecord): boolean {
  return (
    record._deleted === true ||
    (typeof record.deletedAt === "string" && record.deletedAt.length > 0)
  );
}

function stringArray(value: unknown, label: string): string[] {
  if (value == null) {
    return [];
  }

  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch (error) {
      throw new Error(`${label} must contain a valid JSON string array`, {
        cause: error,
      });
    }
  }
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
    throw new Error(`${label} must be a string array`);
  }
  return parsed;
}

function hasLiveGroup(
  liveGroups: readonly string[],
  configuredGroups: unknown,
): boolean {
  const configured = stringArray(configuredGroups, "Configured groups");
  return configured.some((group) => liveGroups.includes(group));
}

/**
 * Learner groups ("Learners" and the section-{id}-learners groups). A unit
 * lists them in readableGroups so learners can open the published unit, not
 * its live document: that is the working draft, and the words, questions and
 * files reached through it, which stay with the people who write it.
 */
function isLearnerGroup(group: string): boolean {
  return group === "Learners" || group.endsWith("-learners");
}

async function unitAccess(
  repository: CollabAccessRepository,
  identity: CollabIdentity,
  unitId: string,
  identifiers: ReadonlySet<string>,
): Promise<CollabAccessMode | null> {
  const unit = await repository.getUnit(unitId);
  if (!unit || isDeleted(unit)) {
    return null;
  }
  if (
    identity.liveGroups.includes("Admins") ||
    isOwner(unit, identifiers, identity.sub) ||
    hasLiveGroup(identity.liveGroups, unit.writableGroups)
  ) {
    return "rw";
  }

  const collaborators = await repository.listCollaboratorsForUnit(unitId);
  let hasReadAccess = hasLiveGroup(
    identity.liveGroups.filter((group) => !isLearnerGroup(group)),
    unit.readableGroups,
  );
  for (const collaborator of collaborators) {
    if (
      collaborator._deleted === true ||
      (typeof collaborator.deletedAt === "string" &&
        collaborator.deletedAt.length > 0) ||
      typeof collaborator.collaboratorId !== "string" ||
      !identifiers.has(collaborator.collaboratorId) ||
      // Only grants the unit's owner made; anyone could once write their own.
      !isGrantFromUnitOwner(collaborator.owner, unit.owner)
    ) {
      continue;
    }
    if (collaborator.permission === "EDIT") {
      return "rw";
    }
    if (collaborator.permission === "READ") {
      hasReadAccess = true;
      continue;
    }
    throw new Error("CollaboratorAccess contains an unsupported permission");
  }
  return hasReadAccess ? "r" : null;
}

async function linkedUnitAccess(
  repository: CollabAccessRepository,
  identity: CollabIdentity,
  unitIds: string[],
  identifiers: ReadonlySet<string>,
): Promise<CollabAccessMode | null> {
  const modes = await Promise.all(
    [...new Set(unitIds)].map((unitId) =>
      unitAccess(repository, identity, unitId, identifiers),
    ),
  );
  if (modes.includes("rw")) {
    return "rw";
  }
  return modes.includes("r") ? "r" : null;
}

function sectionIdFromChat(docId: string): string | null {
  const prefix = "section.";
  if (!docId.startsWith(prefix)) {
    return null;
  }
  const sectionId = docId.slice(prefix.length);
  return sectionId || null;
}

function squadIdFromChat(docId: string): string | null {
  const prefix = "squad.";
  if (!docId.startsWith(prefix)) {
    return null;
  }
  const squadId = docId.slice(prefix.length);
  return squadId || null;
}

function squadMemberIds(value: unknown): string[] {
  if (value == null) {
    return [];
  }
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch (error) {
      throw new Error("Squad members must contain valid JSON", { cause: error });
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Squad members must be an array");
  }
  return parsed.map((member) => {
    if (
      member === null ||
      typeof member !== "object" ||
      typeof member.studentId !== "string"
    ) {
      throw new Error("Squad contains an invalid member");
    }
    return member.studentId;
  });
}

export async function evaluateCollabAccess(
  repository: CollabAccessRepository,
  identity: CollabIdentity,
  document: CollabDocumentRef,
): Promise<CollabAccessMode | null> {
  if (!identity.sub) {
    throw new Error("A Cognito subject is required for collaboration access");
  }

  const identifiers = ownerIdentifiers(identity);
  switch (document.docType) {
    case "unit":
      return unitAccess(repository, identity, document.docId, identifiers);
    case "word": {
      const word = await repository.getWord(document.docId);
      if (!word || isDeleted(word)) {
        return null;
      }
      if (
        identity.liveGroups.includes("Admins") ||
        isOwner(word, identifiers, identity.sub)
      ) {
        return "rw";
      }
      const unitIds = await repository.listUnitIdsForWord(document.docId);
      return linkedUnitAccess(repository, identity, unitIds, identifiers);
    }
    case "question": {
      const question = await repository.getQuestion(document.docId);
      if (!question || isDeleted(question)) {
        return null;
      }
      if (
        identity.liveGroups.includes("Admins") ||
        isOwner(question, identifiers, identity.sub)
      ) {
        return "rw";
      }
      const unitIds = await repository.listUnitIdsForQuestion(document.docId);
      return linkedUnitAccess(repository, identity, unitIds, identifiers);
    }
    case "file": {
      const file = await repository.getFile(document.docId);
      if (!file || isDeleted(file)) {
        return null;
      }
      if (
        identity.liveGroups.includes("Admins") ||
        isOwner(file, identifiers, identity.sub)
      ) {
        return "rw";
      }
      const unitIds = await repository.listUnitIdsForFile(document.docId);
      return linkedUnitAccess(repository, identity, unitIds, identifiers);
    }
    case "document": {
      const record = await repository.getDocument(document.docId);
      if (!record || isDeleted(record)) return null;
      if (
        identity.liveGroups.includes("Admins") ||
        identity.liveGroups.includes("Instructors") ||
        isOwner(record, identifiers, identity.sub)
      ) {
        return "rw";
      }
      return identity.liveGroups.includes("Learners") ? "r" : null;
    }
    case "parsedContent": {
      const record = await repository.getParsedContent(document.docId);
      if (!record || isDeleted(record)) return null;
      if (
        identity.liveGroups.includes("Admins") ||
        isOwner(record, identifiers, identity.sub)
      ) {
        return "rw";
      }
      return identity.liveGroups.includes("Instructors") ? "r" : null;
    }
    case "workbook": {
      const grade = await repository.getGrade(document.docId);
      if (!grade || isDeleted(grade)) {
        return null;
      }
      if (
        identity.liveGroups.includes("Admins") ||
        isOwner(grade, identifiers, identity.sub)
      ) {
        return "rw";
      }
      return typeof grade.instructorGroup === "string" &&
        identity.liveGroups.includes(grade.instructorGroup)
        ? "rw"
        : null;
    }
    case "practice": {
      const session = await repository.getPracticeSession(document.docId);
      if (!session || isDeleted(session)) {
        return null;
      }
      if (
        isOwner(session, identifiers, identity.sub) ||
        stringArray(session.participantIds, "PracticeSession.participantIds").includes(
          identity.sub,
        )
      ) {
        return "rw";
      }
      if (typeof session.unitID !== "string") {
        return null;
      }
      const unit = await repository.getUnit(session.unitID);
      if (!unit || isDeleted(unit)) {
        return null;
      }
      return hasLiveGroup(identity.liveGroups, unit.writableGroups) ? "r" : null;
    }
    case "review": {
      const room = await repository.getHomeworkRoom(document.docId);
      if (!room || isDeleted(room)) {
        return null;
      }
      const isRoomOwner =
        (typeof room.ownerId === "string" &&
          identifiers.has(room.ownerId)) ||
        isOwner(room, identifiers, identity.sub);
      if (!isRoomOwner) {
        if (
          !stringArray(room.invitedUserIds, "HomeworkRoom.invitedUserIds").includes(identity.sub) ||
          typeof room.gradeId !== "string"
        ) return null;
        const grade = await repository.getGrade(room.gradeId);
        if (
          !grade || isDeleted(grade) || grade.reviewRoomId !== document.docId ||
          !stringArray(grade.reviewerIds, "Grade.reviewerIds").includes(identity.sub)
        ) return null;
      }
      if (room.status === "OPEN" || room.status === "IN_REVIEW") {
        return "rw";
      }
      return room.status === "REVIEW_COMPLETE" ? "r" : null;
    }
    case "chat": {
      const sectionId = sectionIdFromChat(document.docId);
      if (sectionId) {
        return identity.liveGroups.some(
          (group) =>
            group === `section-${sectionId}-learners` ||
            group === `section-${sectionId}-instructors`,
        )
          ? "rw"
          : null;
      }
      const squadId = squadIdFromChat(document.docId);
      if (!squadId) {
        return null;
      }
      const squad = await repository.getSquad(squadId);
      if (!squad || isDeleted(squad)) {
        return null;
      }
      return squadMemberIds(squad.members).some((memberId) =>
        identifiers.has(memberId),
      )
        ? "rw"
        : null;
    }
    case "ichat": {
      const sectionId = document.docId.startsWith("section.")
        ? document.docId.slice("section.".length)
        : document.docId;
      return sectionId &&
        identity.liveGroups.includes(`section-${sectionId}-instructors`)
        ? "rw"
        : null;
    }
  }
}
