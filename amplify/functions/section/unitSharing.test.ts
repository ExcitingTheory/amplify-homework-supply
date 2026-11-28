import { describe, expect, it } from "vitest";
import { getSharedUnit, listCommunityUnits, type UnitSharingStore } from "./unitSharing";

const MARIA = "maria-sub";
const JAMES = "james-sub";

function store(overrides: Partial<UnitSharingStore> = {}): UnitSharingStore {
  const units = [
    { id: "u1", owner: `${MARIA}::${MARIA}`, status: "PUBLISHED", name: "Greetings" },
    { id: "u2", owner: `${JAMES}::${JAMES}`, status: "PUBLISHED", name: "James's own" },
    { id: "u3", owner: `${MARIA}::${MARIA}`, status: "PUBLISHED", deletedAt: "2026-11-27T00:00:00Z" },
    { id: "u4", owner: `${MARIA}::${MARIA}`, status: "DRAFT" },
  ];
  return {
    listPublishedUnits: async () => units.filter((unit) => unit.status === "PUBLISHED"),
    getUnit: async (id) => units.find((unit) => unit.id === id) ?? null,
    listGrantsForUnit: async () => [],
    ...overrides,
  };
}

const james = { userId: JAMES, username: JAMES, groups: ["Instructors"] };

describe("listCommunityUnits", () => {
  it("lists other people's published units and leaves out the caller's and recycled ones", async () => {
    const units = await listCommunityUnits(store(), james);
    expect(units.map((unit) => unit.id)).toEqual(["u1"]);
  });

  it("is for instructors and admins only", async () => {
    await expect(
      listCommunityUnits(store(), { userId: "s", username: "s", groups: ["Learners"] }),
    ).rejects.toThrow(/only instructors/);
  });
});

describe("getSharedUnit", () => {
  it("returns the unit to a co-author holding a grant from its owner", async () => {
    const unit = await getSharedUnit(
      store({
        listGrantsForUnit: async () => [
          { id: "g1", unitID: "u4", collaboratorId: JAMES, permission: "EDIT", owner: `${MARIA}::${MARIA}` },
        ],
      }),
      james,
      { unitId: "u4" },
    );
    expect(unit.id).toBe("u4");
  });

  it("ignores grants the owner did not make", async () => {
    await expect(
      getSharedUnit(
        store({
          listGrantsForUnit: async () => [
            { id: "g1", unitID: "u4", collaboratorId: JAMES, permission: "EDIT", owner: `${JAMES}::${JAMES}` },
          ],
        }),
        james,
        { unitId: "u4" },
      ),
    ).rejects.toThrow(/not shared/);
  });

  it("refuses recycled units and missing ids", async () => {
    await expect(getSharedUnit(store(), james, { unitId: "u3" })).rejects.toThrow(/not found/);
    await expect(getSharedUnit(store(), james, {})).rejects.toThrow(/unitId/);
  });
});
