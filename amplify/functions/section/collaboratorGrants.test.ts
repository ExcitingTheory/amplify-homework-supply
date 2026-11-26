import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  grantCollaboratorAccess,
  revokeCollaboratorAccess,
  type GrantCaller,
  type GrantRecord,
  type GrantStore,
} from "./collaboratorGrants";

const UNIT_OWNER = "owner-sub::owner-sub";

const owner: GrantCaller = { sub: "owner-sub", username: "owner-sub", groups: ["Instructors"] };
const learner: GrantCaller = { sub: "student-1", username: "student-1", groups: ["Learners"] };
const admin: GrantCaller = { sub: "admin-1", username: "admin-1", groups: ["Admins"] };
const editor: GrantCaller = { sub: "teacher-e", username: "teacher-e", groups: ["Instructors"] };

const groupsByUser: Record<string, string[]> = {
  "teacher-b": ["Instructors"],
  "teacher-e": ["Instructors"],
  "student-1": ["Learners"],
};

function makeStore(grants: GrantRecord[] = []) {
  const store: GrantStore & { created: any[]; updated: any[]; deleted: string[] } = {
    created: [],
    updated: [],
    deleted: [],
    getUnitOwner: vi.fn(async (unitId: string) => (unitId === "unit-1" ? UNIT_OWNER : null)),
    listGrantsForUnit: vi.fn(async () => grants),
    getGrant: vi.fn(async (id: string) => grants.find((g) => g.id === id) ?? null),
    createGrant: vi.fn(async (input) => {
      store.created.push(input);
      return { id: "new", ...input };
    }),
    updateGrant: vi.fn(async (input) => {
      store.updated.push(input);
      return { ...(grants.find((g) => g.id === input.id) as GrantRecord), ...input };
    }),
    deleteGrant: vi.fn(async (id: string) => {
      store.deleted.push(id);
    }),
    getUserGroups: vi.fn(async (username: string) => groupsByUser[username] ?? []),
  };
  return store;
}

const grant = (overrides: Partial<GrantRecord>): GrantRecord => ({
  id: "g1",
  unitID: "unit-1",
  collaboratorId: "teacher-e",
  permission: "EDIT",
  owner: UNIT_OWNER,
  ...overrides,
});

const share = { unitId: "unit-1", collaboratorId: "teacher-b", permission: "READ" };

describe("grantCollaboratorAccess", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lets the unit's owner share, writing the grant under the unit's owner", async () => {
    const store = makeStore();
    await grantCollaboratorAccess(store, owner, share);
    expect(store.created).toEqual([
      expect.objectContaining({
        unitID: "unit-1",
        collaboratorId: "teacher-b",
        permission: "READ",
        owner: UNIT_OWNER,
        grantedBy: "owner-sub",
      }),
    ]);
  });

  it("refuses a student granting themselves edit access", async () => {
    const store = makeStore();
    await expect(
      grantCollaboratorAccess(store, learner, {
        unitId: "unit-1",
        collaboratorId: "student-1",
        permission: "EDIT",
      }),
    ).rejects.toThrow(/Unauthorized/);
    expect(store.createGrant).not.toHaveBeenCalled();
  });

  it("lets admins and owner-approved editors share", async () => {
    await grantCollaboratorAccess(makeStore(), admin, share);
    const store = makeStore([grant({})]);
    await grantCollaboratorAccess(store, editor, share);
    expect(store.created).toHaveLength(1);
  });

  it("doesn't count an edit grant the owner didn't make", async () => {
    const store = makeStore([grant({ owner: "teacher-e::teacher-e" })]);
    await expect(grantCollaboratorAccess(store, editor, share)).rejects.toThrow(/Unauthorized/);
  });

  it("only shares with instructors, and not with yourself or the owner", async () => {
    await expect(
      grantCollaboratorAccess(makeStore(), owner, { ...share, collaboratorId: "student-1" }),
    ).rejects.toThrow(/Instructors group/);
    await expect(
      grantCollaboratorAccess(makeStore(), owner, { ...share, collaboratorId: "owner-sub" }),
    ).rejects.toThrow(/yourself/);
    await expect(
      grantCollaboratorAccess(makeStore(), admin, { ...share, collaboratorId: "owner-sub" }),
    ).rejects.toThrow(/unit owner/);
    await expect(
      grantCollaboratorAccess(makeStore(), owner, { ...share, permission: "OWNER" }),
    ).rejects.toThrow(/READ or EDIT/);
  });

  it("re-issues an old grant under the unit's owner", async () => {
    const store = makeStore([
      grant({ id: "old", collaboratorId: "teacher-b", permission: "READ", owner: "someone::else" }),
    ]);
    await grantCollaboratorAccess(store, owner, share);
    expect(store.updated).toEqual([
      expect.objectContaining({ id: "old", permission: "READ", owner: UNIT_OWNER }),
    ]);
    expect(store.created).toEqual([]);
  });

  it("says so when the collaborator already has that access", async () => {
    const store = makeStore([grant({ collaboratorId: "teacher-b", permission: "READ" })]);
    await expect(grantCollaboratorAccess(store, owner, share)).rejects.toThrow(/already/);
  });

  it("rejects an unknown unit", async () => {
    await expect(
      grantCollaboratorAccess(makeStore(), owner, { ...share, unitId: "missing" }),
    ).rejects.toThrow(/Unit not found/);
  });
});

describe("revokeCollaboratorAccess", () => {
  it("lets the owner, an admin or the collaborator remove a grant", async () => {
    for (const caller of [owner, admin, editor]) {
      const store = makeStore([grant({})]);
      await expect(
        revokeCollaboratorAccess(store, caller, { collaboratorAccessId: "g1" }),
      ).resolves.toEqual({ id: "g1" });
      expect(store.deleted).toEqual(["g1"]);
    }
  });

  it("refuses anyone else", async () => {
    const store = makeStore([grant({})]);
    await expect(
      revokeCollaboratorAccess(store, learner, { collaboratorAccessId: "g1" }),
    ).rejects.toThrow(/Unauthorized/);
    expect(store.deleted).toEqual([]);
  });
});
