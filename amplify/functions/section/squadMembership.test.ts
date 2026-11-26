import { describe, it, expect, beforeEach } from "vitest";
import {
  disbandSquad,
  deleteSquadPost,
  joinSquad,
  leaveSquad,
  listSectionSquads,
  memberIdFor,
  postToSquad,
  removeFromSectionSquads,
  runSquadAction,
  startSquad,
  syncSquadAvatar,
  updateSquadProfile,
  SquadConflictError,
  type SquadCaller,
  type SquadRecord,
  type SquadStore,
} from "./squadMembership";

const NOW = "2026-11-26T12:00:00.000Z";

/** In-memory store that enforces _version like the AppSync condition does. */
function memoryStore(initial: SquadRecord[] = []) {
  const rows = new Map(initial.map((s) => [s.id, structuredClone(s)]));
  let nextId = 1;
  let conflictsToInject = 0;
  const store: SquadStore & { rows: typeof rows; injectConflicts(n: number): void } = {
    rows,
    injectConflicts(n) {
      conflictsToInject = n;
    },
    async getSquad(id) {
      const row = rows.get(id);
      return row ? structuredClone(row) : null;
    },
    async listSquadsBySection(sectionId) {
      return [...rows.values()].filter((s) => s.sectionID === sectionId).map((s) => structuredClone(s));
    },
    async createSquad(input) {
      const row = { id: `new-${nextId++}`, ...input } as SquadRecord;
      rows.set(row.id, row);
      return structuredClone(row);
    },
    async updateSquad(id, expectedVersion, patch) {
      const row = rows.get(id);
      if (!row) throw new Error("missing");
      if (conflictsToInject > 0) {
        conflictsToInject--;
        row._version = (row._version ?? 0) + 1; // someone else wrote first
        throw new SquadConflictError();
      }
      if ((row._version ?? null) !== (expectedVersion ?? null)) throw new SquadConflictError();
      Object.assign(row, patch, { _version: (expectedVersion ?? 0) + 1 });
      return structuredClone(row);
    },
    async deleteSquad(id) {
      rows.delete(id);
    },
    now: () => NOW,
  };
  return store;
}

const learner = (name: string, sections = ["s1"]): SquadCaller => ({
  sub: `${name}-sub`,
  username: `${name}-sub`,
  groups: ["Learners", ...sections.map((s) => `section-${s}-learners`)],
});
const instructor: SquadCaller = {
  sub: "teach-sub",
  username: "teach-sub",
  groups: ["Instructors", "section-s1-instructors"],
};
const admin: SquadCaller = { sub: "adm-sub", username: "adm-sub", groups: ["Admins"] };

const alice = learner("alice");
const bob = learner("bob");
const carol = learner("carol");
const outsider = learner("olive", ["s2"]);

function squad(overrides: Partial<SquadRecord> = {}): SquadRecord {
  return {
    id: "sq1",
    name: "Dragons",
    sectionID: "s1",
    learnerGroup: "section-s1-learners",
    instructorGroup: "section-s1-instructors",
    totalXP: 100,
    members: [{ studentId: "alice-sub", role: "LEADER", joinedAt: "2026-11-01T00:00:00.000Z" }],
    memberIds: [memberIdFor(alice)],
    posts: [],
    _version: 3,
    ...overrides,
  };
}

let store: ReturnType<typeof memoryStore>;
beforeEach(() => {
  store = memoryStore([squad()]);
});

describe("startSquad", () => {
  it("makes the learner the leader and the only member", async () => {
    const result = await startSquad(store, bob, { sectionId: "s1", name: "  Owls " });
    const row = store.rows.get(result.squadId)!;
    expect(row).toMatchObject({
      name: "Owls",
      sectionID: "s1",
      learnerGroup: "section-s1-learners",
      instructorGroup: "section-s1-instructors",
      totalXP: 0,
      members: [{ studentId: "bob-sub", role: "LEADER", joinedAt: NOW }],
      memberIds: ["bob-sub::bob-sub"],
      owner: "bob-sub::bob-sub",
    });
  });

  it("lets an instructor set up an empty squad", async () => {
    const result = await startSquad(store, instructor, { sectionId: "s1" });
    expect(store.rows.get(result.squadId)).toMatchObject({ name: "New Squad", members: [], memberIds: [] });
  });

  it("refuses outsiders and learners already in a squad", async () => {
    await expect(startSquad(store, outsider, { sectionId: "s1" })).rejects.toThrow(/Unauthorized/);
    await expect(startSquad(store, alice, { sectionId: "s1" })).rejects.toThrow(/Already in a squad/);
  });

  it("caps the name length", async () => {
    await expect(startSquad(store, bob, { sectionId: "s1", name: "x".repeat(81) })).rejects.toThrow(/too long/);
  });
});

describe("joinSquad and leaveSquad", () => {
  it("adds the learner to members and memberIds", async () => {
    await joinSquad(store, bob, { squadId: "sq1", avatarStyle: "pixel" });
    const row = store.rows.get("sq1")!;
    expect(row.members).toContainEqual({ studentId: "bob-sub", role: "MEMBER", joinedAt: NOW, avatarStyle: "pixel" });
    expect(row.memberIds).toEqual([memberIdFor(alice), memberIdFor(bob)]);
  });

  it("refuses learners from other sections", async () => {
    await expect(joinSquad(store, outsider, { squadId: "sq1" })).rejects.toThrow(/Unauthorized/);
  });

  it("allows one squad per section", async () => {
    store.rows.set("sq2", squad({ id: "sq2", members: [], memberIds: [] }));
    await expect(joinSquad(store, alice, { squadId: "sq2" })).rejects.toThrow(/Already in a squad/);
  });

  it("is a no-op for an existing member", async () => {
    expect(await joinSquad(store, alice, { squadId: "sq1" })).toEqual({ squadId: "sq1", joined: false });
    expect(store.rows.get("sq1")!._version).toBe(3);
  });

  it("retries on a concurrent write", async () => {
    store.injectConflicts(2);
    await joinSquad(store, bob, { squadId: "sq1" });
    expect(store.rows.get("sq1")!.memberIds).toContain(memberIdFor(bob));
  });

  it("hands leadership to the earliest member when the leader leaves", async () => {
    await joinSquad(store, bob, { squadId: "sq1" });
    store.rows.get("sq1")!.members!.push({ studentId: "carol-sub", role: "MEMBER", joinedAt: "2026-12-01T00:00:00.000Z" });
    await leaveSquad(store, alice, { squadId: "sq1" });
    const row = store.rows.get("sq1")!;
    expect(row.members).toEqual([
      expect.objectContaining({ studentId: "bob-sub", role: "LEADER" }),
      expect.objectContaining({ studentId: "carol-sub", role: "MEMBER" }),
    ]);
    expect(row.memberIds).toEqual([memberIdFor(bob)]);
  });

  it("drops memberIds entries that read back without the sub prefix", async () => {
    store.rows.get("sq1")!.memberIds = ["alice-sub"];
    await leaveSquad(store, alice, { squadId: "sq1" });
    expect(store.rows.get("sq1")!.memberIds).toEqual([]);
  });

  it("refuses to leave a squad you are not in", async () => {
    await expect(leaveSquad(store, bob, { squadId: "sq1" })).rejects.toThrow(/Not a member/);
  });
});

describe("posts", () => {
  it("lets members post and stamps the author and time", async () => {
    const { post } = await postToSquad(store, alice, { squadId: "sq1", title: " Hi ", data: "hello" });
    expect(post).toEqual({ authorId: "alice-sub", title: "Hi", data: "hello", createdAt: NOW });
    expect(store.rows.get("sq1")!.posts).toEqual([post]);
  });

  it("refuses non-members, instructors included", async () => {
    await expect(postToSquad(store, bob, { squadId: "sq1", title: "x" })).rejects.toThrow(/Only squad members/);
    await expect(postToSquad(store, instructor, { squadId: "sq1", title: "x" })).rejects.toThrow(/Only squad members/);
  });

  it("lets the author, leader, instructors and admins delete, but not other members", async () => {
    await joinSquad(store, bob, { squadId: "sq1" });
    await joinSquad(store, carol, { squadId: "sq1" }).catch(() => undefined);
    store.rows.get("sq1")!.posts = [
      { authorId: "bob-sub", title: "a", createdAt: "t1" },
      { authorId: "bob-sub", title: "b", createdAt: "t2" },
      { authorId: "bob-sub", title: "c", createdAt: "t3" },
      { authorId: "bob-sub", title: "d", createdAt: "t4" },
    ];
    await expect(
      deleteSquadPost(store, carol, { squadId: "sq1", authorId: "bob-sub", createdAt: "t1" }),
    ).rejects.toThrow(/Unauthorized/);
    for (const [caller, createdAt] of [[bob, "t1"], [alice, "t2"], [instructor, "t3"], [admin, "t4"]] as const) {
      expect(await deleteSquadPost(store, caller, { squadId: "sq1", authorId: "bob-sub", createdAt })).toEqual({
        squadId: "sq1",
        removed: true,
      });
    }
    expect(store.rows.get("sq1")!.posts).toEqual([]);
  });
});

describe("squad profile and deletion", () => {
  it("lets the leader and instructors edit, not plain members", async () => {
    await joinSquad(store, bob, { squadId: "sq1" });
    await expect(updateSquadProfile(store, bob, { squadId: "sq1", name: "Mine" })).rejects.toThrow(/Unauthorized/);
    await updateSquadProfile(store, alice, { squadId: "sq1", name: "Wyverns", description: "d" });
    await updateSquadProfile(store, instructor, { squadId: "sq1", crestSvg: "<svg/>" });
    expect(store.rows.get("sq1")).toMatchObject({ name: "Wyverns", description: "d", crestSvg: "<svg/>" });
  });

  it("lets the leader delete, not a member or outsider", async () => {
    await joinSquad(store, bob, { squadId: "sq1" });
    await expect(disbandSquad(store, bob, { squadId: "sq1" })).rejects.toThrow(/Unauthorized/);
    await expect(disbandSquad(store, outsider, { squadId: "sq1" })).rejects.toThrow(/Unauthorized/);
    await disbandSquad(store, alice, { squadId: "sq1" });
    expect(store.rows.has("sq1")).toBe(false);
  });
});

describe("listSectionSquads", () => {
  beforeEach(() => {
    store.rows.get("sq1")!.posts = [{ authorId: "alice-sub", title: "secret", createdAt: "t1" }];
    store.rows.set("sq3", squad({ id: "sq3", sectionID: "s2", learnerGroup: "section-s2-learners" }));
  });

  it("lists squads in the caller's sections without posts or team XP", async () => {
    const entries = await listSectionSquads(store, bob, {});
    expect(entries).toEqual([
      {
        id: "sq1",
        name: "Dragons",
        sectionID: "s1",
        description: null,
        crestSvg: null,
        memberCount: 1,
        members: [{ studentId: "alice-sub", role: "LEADER", avatarStyle: null, avatarOverrides: null, avatarSeed: null }],
        isMember: false,
      },
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/secret|totalXP|memberIds/);
  });

  it("refuses a section the caller is not in", async () => {
    await expect(listSectionSquads(store, bob, { sectionId: "s2" })).rejects.toThrow(/Unauthorized/);
  });
});

describe("syncSquadAvatar", () => {
  it("updates only the caller's own member entry", async () => {
    await joinSquad(store, bob, { squadId: "sq1" });
    await syncSquadAvatar(store, bob, { avatarSeed: "seed-b", avatarOverrides: '{"hair":"long"}' });
    const row = store.rows.get("sq1")!;
    expect(row.members).toEqual([
      expect.objectContaining({ studentId: "alice-sub" }),
      expect.objectContaining({ studentId: "bob-sub", avatarSeed: "seed-b", avatarOverrides: '{"hair":"long"}' }),
    ]);
    expect(row.members![0]).not.toHaveProperty("avatarSeed");
  });

  it("rejects overrides that are not JSON", async () => {
    await expect(syncSquadAvatar(store, alice, { avatarOverrides: "{nope" })).rejects.toThrow(/JSON/);
  });
});

describe("removeFromSectionSquads", () => {
  it("takes a removed student out of their squad in that section", async () => {
    await joinSquad(store, bob, { squadId: "sq1" });
    expect(await removeFromSectionSquads(store, "s1", { username: "bob-sub" })).toEqual({ removedFrom: ["sq1"] });
    const row = store.rows.get("sq1")!;
    expect(row.members!.map((m) => m!.studentId)).toEqual(["alice-sub"]);
    expect(row.memberIds).toEqual([memberIdFor(alice)]);
  });
});

describe("runSquadAction", () => {
  it("runs the named action with JSON-string or object args", async () => {
    await runSquadAction(store, bob, { action: "joinSquad", args: JSON.stringify({ squadId: "sq1" }) });
    await runSquadAction(store, bob, { action: "postToSquad", args: { squadId: "sq1", title: "hey" } });
    expect(store.rows.get("sq1")!.posts).toEqual([expect.objectContaining({ authorId: "bob-sub", title: "hey" })]);
  });

  it("refuses unknown actions, inherited names and bad args", async () => {
    await expect(runSquadAction(store, bob, { action: "removeFromSectionSquads" })).rejects.toThrow(/Unknown squad action/);
    // Team XP is added by the gamification engine, not by students.
    await expect(runSquadAction(store, alice, { action: "addSquadXP", args: { sectionId: "s1", xpAmount: 5 } })).rejects.toThrow(/Unknown squad action/);
    await expect(runSquadAction(store, bob, { action: "toString" })).rejects.toThrow(/Unknown squad action/);
    await expect(runSquadAction(store, bob, { action: "joinSquad", args: "{bad" })).rejects.toThrow(/JSON/);
    await expect(runSquadAction(store, bob, { action: "joinSquad", args: "[1]" })).rejects.toThrow(/JSON object/);
  });
});
