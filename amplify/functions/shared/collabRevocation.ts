import { encodeControlFrame } from "../../../src/yjs/mqttCodec";
import {
  evaluateCollabAccess,
  type CollabAccessRepository,
} from "./collabAccess";
import type {
  CollabConnectionRecord,
  CollabConnectionsStore,
} from "./collabConnections";
import { collabInboxTopic } from "./collabStorage";
import { parseCollabDocKey, type CollabAccessMode } from "./collabTicket";

export interface RevokeCollabAccessInput {
  /** Re-check every connection for these users (all docs). */
  subs?: string[];
  /** Re-check every connection to these documents (`type:id`). */
  docKeys?: string[];
  /** Revoke all rooms for these users even if membership still authorizes them. */
  forceSubs?: string[];
}

export interface CollabRevocationDependencies {
  connections: Pick<CollabConnectionsStore, "listBySub" | "listByDocKey">;
  repository: CollabAccessRepository;
  groupsForSub(sub: string): Promise<string[]>;
  publish(topic: string, payload: Uint8Array): Promise<void>;
  /** IoT DeleteConnection(clientId, cleanSession: true, preventWillMessage: true). */
  deleteConnection(clientId: string): Promise<void>;
  environment: string;
}

export interface CollabRevocationResult {
  checked: number;
  revoked: Array<{ clientId: string; docKeys: string[] }>;
}

function isRevoked(
  connectedMode: CollabAccessMode,
  liveMode: CollabAccessMode | null,
): boolean {
  return liveMode === null || (connectedMode === "rw" && liveMode === "r");
}

/**
 * Re-evaluates the live access matrix for every affected MQTT connection. Each
 * room that is no longer authorized (or was downgraded to read-only) gets a
 * `revoked` control message on the client's inbox, then the connection is
 * force-closed so the reconnect is authorized from scratch.
 */
export async function revokeCollabAccess(
  input: RevokeCollabAccessInput,
  dependencies: CollabRevocationDependencies,
): Promise<CollabRevocationResult> {
  const subs = [...new Set(input.subs ?? [])].filter(Boolean);
  const docKeys = [...new Set(input.docKeys ?? [])].filter(Boolean);
  const forceSubs = new Set([...new Set(input.forceSubs ?? [])].filter(Boolean));
  if ([...forceSubs].some((sub) => !subs.includes(sub))) {
    throw new Error("forceSubs must be included in subs");
  }
  for (const docKey of docKeys) parseCollabDocKey(docKey);

  const records = new Map<string, CollabConnectionRecord>();
  const lists = await Promise.all([
    ...subs.map((sub) => dependencies.connections.listBySub(sub)),
    ...docKeys.map((docKey) => dependencies.connections.listByDocKey(docKey)),
  ]);
  for (const record of lists.flat()) {
    records.set(`${record.clientId}\n${record.docKey}`, record);
  }

  const groupsBySub = new Map<string, Promise<string[]>>();
  const modes = new Map<string, Promise<CollabAccessMode | null>>();
  const liveMode = (record: CollabConnectionRecord) => {
    const cacheKey = `${record.sub}\n${record.docKey}`;
    let mode = modes.get(cacheKey);
    if (!mode) {
      let groups = groupsBySub.get(record.sub);
      if (!groups) {
        groups = dependencies.groupsForSub(record.sub);
        groupsBySub.set(record.sub, groups);
      }
      mode = groups.then((liveGroups) =>
        evaluateCollabAccess(
          dependencies.repository,
          { sub: record.sub, liveGroups },
          parseCollabDocKey(record.docKey),
        ),
      );
      modes.set(cacheKey, mode);
    }
    return mode;
  };

  const revokedByClient = new Map<string, string[]>();
  await Promise.all(
    [...records.values()].map(async (record) => {
      if (
        forceSubs.has(record.sub) ||
        isRevoked(record.mode, await liveMode(record))
      ) {
        revokedByClient.set(record.clientId, [
          ...(revokedByClient.get(record.clientId) ?? []),
          record.docKey,
        ]);
      }
    }),
  );

  const revoked: CollabRevocationResult["revoked"] = [];
  const revocationErrors: Error[] = [];
  await Promise.all(
    [...revokedByClient].map(async ([clientId, clientDocKeys]) => {
      const inbox = collabInboxTopic(dependencies.environment, clientId);
      for (const docKey of clientDocKeys.sort()) {
        try {
          await dependencies.publish(
            inbox,
            encodeControlFrame({ kind: "revoked", docKey }),
          );
        } catch (error) {
          revocationErrors.push(
            new Error(`Failed to publish revocation for ${clientId}/${docKey}`, {
              cause: error,
            }),
          );
        }
      }
      try {
        await dependencies.deleteConnection(clientId);
        revoked.push({ clientId, docKeys: clientDocKeys });
      } catch (error) {
        revocationErrors.push(
          new Error(`Failed to disconnect revoked MQTT client ${clientId}`, {
            cause: error,
          }),
        );
      }
    }),
  );

  if (revocationErrors.length > 0) {
    throw new AggregateError(revocationErrors, "Collaboration access revocation failed");
  }
  return { checked: records.size, revoked };
}

export type CollabStreamTableKind =
  | "unit"
  | "collaboratorAccess"
  | "word"
  | "question"
  | "file"
  | "unitWord"
  | "questionUnit"
  | "unitFile"
  | "grade"
  | "practiceSession"
  | "homeworkRoom"
  | "squad";

type Image = Record<string, unknown> | undefined;

const SOFT_DELETE_FIELDS = ["_deleted", "deletedAt"];
const ACCESS_FIELDS: Record<CollabStreamTableKind, string[]> = {
  unit: ["owner", "readableGroups", "writableGroups"],
  collaboratorAccess: ["unitID", "collaboratorId", "permission"],
  word: ["owner"],
  question: ["owner"],
  file: ["owner"],
  unitWord: ["unitID", "wordID"],
  questionUnit: ["unitID", "questionID"],
  unitFile: ["unitID", "fileID"],
  grade: ["owner", "instructorGroup", "reviewRoomId", "reviewerIds"],
  practiceSession: ["owner", "participantIds", "unitID"],
  homeworkRoom: ["owner", "ownerId", "gradeId", "invitedUserIds", "status"],
  squad: ["owner", "members"],
};

function changed(kind: CollabStreamTableKind, oldImage: Image, newImage: Image): boolean {
  if (!newImage) return true;
  return [...ACCESS_FIELDS[kind], ...SOFT_DELETE_FIELDS].some(
    (field) => JSON.stringify(oldImage?.[field]) !== JSON.stringify(newImage[field]),
  );
}

function stringField(image: Image, field: string): string | null {
  const value = image?.[field];
  return typeof value === "string" && value ? value : null;
}

export interface CollabStreamChange {
  kind: CollabStreamTableKind;
  eventName: "INSERT" | "MODIFY" | "REMOVE";
  oldImage?: Record<string, unknown>;
  newImage?: Record<string, unknown>;
}

/**
 * Maps one access-bearing table change to the documents whose connections must
 * be re-checked. Inserts never remove access, so they map to nothing.
 */
export async function docKeysForCollabStreamChange(
  change: CollabStreamChange,
  listLinkedDocKeysForUnit: (unitId: string) => Promise<string[]>,
): Promise<string[]> {
  const { kind, eventName, oldImage, newImage } = change;
  if (eventName === "INSERT" || !oldImage || !changed(kind, oldImage, newImage)) {
    return [];
  }
  const id = stringField(oldImage, "id");
  const withUnit = async (unitId: string | null) =>
    unitId ? [`unit:${unitId}`, ...(await listLinkedDocKeysForUnit(unitId))] : [];

  switch (kind) {
    case "unit":
      return withUnit(id);
    case "collaboratorAccess":
      return withUnit(stringField(oldImage, "unitID"));
    case "word":
    case "question":
    case "file":
      return id ? [`${kind}:${id}`] : [];
    case "unitWord": {
      const wordId = stringField(oldImage, "wordID");
      return wordId ? [`word:${wordId}`] : [];
    }
    case "questionUnit": {
      const questionId = stringField(oldImage, "questionID");
      return questionId ? [`question:${questionId}`] : [];
    }
    case "unitFile": {
      const fileId = stringField(oldImage, "fileID");
      return fileId ? [`file:${fileId}`] : [];
    }
    case "grade": {
      const roomIds = new Set([
        stringField(oldImage, "reviewRoomId"),
        stringField(newImage, "reviewRoomId"),
      ]);
      return [
        ...(id ? [`workbook:${id}`] : []),
        ...[...roomIds].filter((roomId): roomId is string => !!roomId).map((roomId) => `review:${roomId}`),
      ];
    }
    case "practiceSession":
      return id ? [`practice:${id}`] : [];
    case "homeworkRoom":
      return id ? [`review:${id}`] : [];
    case "squad":
      return id ? [`chat:squad.${id}`] : [];
  }
}
