import { RESPONSE_FIELDS } from "./gradeStore";
import type { PeerReviewGrade, PeerReviewReadStore, PeerReviewRoom } from "./peerReviewAccess";

type GraphqlRunner = (args: {
  query: string;
  variables: Record<string, unknown>;
}) => Promise<{ data?: Record<string, unknown> | null; errors?: Array<{ message?: string }> }>;

type ConsistentGet = (
  kind: "room" | "grade",
  id: string,
) => Promise<Record<string, unknown> | null>;

const ROOM_FIELDS = ["id", "gradeId", "ownerId", "sectionID", "status", "invitedUserIds", "_deleted"];
const GRADE_FIELDS = [
  "id", "owner", "unitID", "sectionID", "data", "feedback", "accuracy",
  "percentComplete", "complete", "attempt", "createdAt", "updatedAt",
  "reviewRoomId", "reviewerIds", "_deleted", "verifiedStorageIdentity",
];

function selectFields(record: Record<string, unknown> | null, fields: string[]) {
  if (!record) return null;
  return Object.fromEntries(fields.filter((field) => field in record).map((field) => [field, record[field]]));
}

const LIST_RESPONSES = /* GraphQL */ `
  query PeerReviewListResponses($gradeID: ID!, $nextToken: String) {
    listGradeResponseByGradeIDAndBlockKey(
      gradeID: $gradeID, limit: 1000, nextToken: $nextToken
    ) {
      items { ${RESPONSE_FIELDS} }
      nextToken
    }
  }
`;

export function createPeerReviewReadStore(graphql: GraphqlRunner, get: ConsistentGet): PeerReviewReadStore {
  async function run(query: string, variables: Record<string, unknown>) {
    const result = await graphql({ query, variables });
    if (result.errors?.length) {
      throw new Error(result.errors[0]?.message || "Peer review data request failed");
    }
    if (!result.data) throw new Error("Peer review data request returned no data");
    return result.data;
  }

  return {
    async getRoom(id) {
      return selectFields(await get("room", id), ROOM_FIELDS) as PeerReviewRoom | null;
    },
    async getGrade(id) {
      return selectFields(await get("grade", id), GRADE_FIELDS) as PeerReviewGrade | null;
    },
    async listResponses(gradeID) {
      const items: unknown[] = [];
      let nextToken: string | null = null;
      for (let page = 0; page < 20; page++) {
        const data = await run(LIST_RESPONSES, { gradeID, nextToken });
        const result = data.listGradeResponseByGradeIDAndBlockKey as
          | { items?: unknown[] | null; nextToken?: string | null }
          | null
          | undefined;
        if (!result || !Array.isArray(result.items)) {
          throw new Error("Peer review responses are unavailable");
        }
        items.push(...result.items.filter((item) => item != null));
        nextToken = result.nextToken ?? null;
        if (!nextToken) return items;
      }
      throw new Error("Peer review response limit exceeded");
    },
  };
}
