import { describe, expect, it, vi } from "vitest";
import type { CollabAccessRepository, CollabIdentity } from "./collabAccess";
import { UNIT_DRAFT_URL_TTL_SECONDS, getUnitDraftUrl } from "./unitDraftAccess";

const OWNER_IDENTITY = "us-west-2:4b3f0c1e-1111-2222-3333-444455556666";

const unit = {
  id: "unit-1",
  owner: "teacher-sub::teacher@example.com",
  identityId: OWNER_IDENTITY,
  readableGroups: ["section-1-instructors", "section-1-learners"],
  writableGroups: ["section-1-instructors"],
};

function repository(
  overrides: Partial<CollabAccessRepository> = {},
): CollabAccessRepository {
  return {
    getUnit: async () => unit,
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

function setup(groups: string[], overrides: Partial<CollabAccessRepository> = {}) {
  const presign = vi.fn(async (key: string, ttl: number) => `https://signed/${key}?ttl=${ttl}`);
  return {
    presign,
    dependencies: {
      repository: repository(overrides),
      groupsForSub: async () => groups,
      presign,
    },
  };
}

const caller: CollabIdentity = { sub: "someone", username: "someone@example.com", liveGroups: [] };

describe("getUnitDraftUrl", () => {
  it("signs the owner's private draft for the unit's instructor groups", async () => {
    const { dependencies, presign } = setup(["section-1-instructors"]);

    await expect(
      getUnitDraftUrl({ unitId: "unit-1" }, caller, dependencies),
    ).resolves.toBe(
      `https://signed/private/${OWNER_IDENTITY}/units/unit-1/draft.json?ttl=${UNIT_DRAFT_URL_TTL_SECONDS}`,
    );
    expect(presign).toHaveBeenCalledTimes(1);
  });

  it("signs it for a co-author the owner granted and for admins", async () => {
    const coAuthor = setup([], {
      listCollaboratorsForUnit: async () => [
        { collaboratorId: caller.sub, permission: "READ", owner: unit.owner },
      ],
    });
    await expect(
      getUnitDraftUrl({ unitId: "unit-1" }, caller, coAuthor.dependencies),
    ).resolves.toContain("/draft.json");

    const admin = setup(["Admins"]);
    await expect(
      getUnitDraftUrl({ unitId: "unit-1" }, caller, admin.dependencies),
    ).resolves.toContain("/draft.json");
  });

  it("gives learners nothing, though the unit is assigned to them", async () => {
    const { dependencies, presign } = setup(["Learners", "section-1-learners"]);

    await expect(
      getUnitDraftUrl({ unitId: "unit-1" }, caller, dependencies),
    ).resolves.toBeNull();
    expect(presign).not.toHaveBeenCalled();
  });

  it("gives nothing for a deleted unit or one without an owner identity", async () => {
    const deleted = setup(["Admins"], {
      getUnit: async () => ({ ...unit, deletedAt: "2026-01-01T00:00:00Z" }),
    });
    await expect(
      getUnitDraftUrl({ unitId: "unit-1" }, caller, deleted.dependencies),
    ).resolves.toBeNull();

    for (const identityId of [undefined, "", "../other/units/x", "us-west-2:a/b"]) {
      const odd = setup(["Admins"], { getUnit: async () => ({ ...unit, identityId }) });
      await expect(
        getUnitDraftUrl({ unitId: "unit-1" }, caller, odd.dependencies),
      ).resolves.toBeNull();
      expect(odd.presign).not.toHaveBeenCalled();
    }
  });

  it("rejects unit ids that could reach another key", async () => {
    const { dependencies } = setup(["Admins"]);
    await expect(
      getUnitDraftUrl({ unitId: "unit-1/../../x" }, caller, dependencies),
    ).rejects.toThrow();
    await expect(
      getUnitDraftUrl({ unitId: "a:b" }, caller, dependencies),
    ).rejects.toThrow();
  });
});
