/**
 * Squad membership: the only way students change a squad.
 *
 * A squad is readable by its members (Squad.memberIds, an owner list), its
 * section's instructors (instructorGroup) and Admins. No student can write a
 * squad directly, so everything a student does to one goes through these
 * functions, which run in the section Lambda with IAM access:
 *
 * - startSquad: a learner in the section starts a squad and leads it
 * - joinSquad / leaveSquad: one squad per student per section
 * - postToSquad / deleteSquadPost: members post; the author, the leader, the
 *   section's instructors and Admins can delete
 * - updateSquadProfile / disbandSquad: the leader, instructors and Admins
 * - listSectionSquads: a directory (name, crest, members' avatars) of the
 *   squads in the caller's sections, for choosing one to join. No posts,
 *   no team XP.
 * - syncSquadAvatar: copies the caller's avatar onto their member entry
 *
 * Team XP is added by the gamification engine with backend credentials, not
 * through here.
 * - removeFromSectionSquads: used when an instructor removes a student
 */

export interface SquadMemberEntry {
  studentId: string;
  role?: string | null;
  joinedAt?: string | null;
  avatarStyle?: string | null;
  avatarOverrides?: unknown;
  avatarSeed?: string | null;
}

export interface SquadPostEntry {
  authorId: string;
  title: string;
  data?: string | null;
  createdAt?: string | null;
}

export interface SquadRecord {
  id: string;
  name: string;
  sectionID: string;
  learnerGroup?: string | null;
  instructorGroup?: string | null;
  memberIds?: Array<string | null> | null;
  totalXP?: number | null;
  description?: string | null;
  crestSvg?: string | null;
  members?: Array<SquadMemberEntry | null> | null;
  posts?: Array<SquadPostEntry | null> | null;
  _version?: number | null;
  _deleted?: boolean | null;
}

export interface SquadCaller {
  sub: string;
  username: string;
  groups: string[];
}

export class SquadConflictError extends Error {
  constructor() {
    super("Squad changed while it was being updated");
    this.name = "SquadConflictError";
  }
}

export interface SquadStore {
  getSquad(id: string): Promise<SquadRecord | null>;
  listSquadsBySection(sectionId: string): Promise<SquadRecord[]>;
  createSquad(input: Record<string, unknown>): Promise<SquadRecord>;
  /** Throws SquadConflictError when the squad's _version is no longer expectedVersion. */
  updateSquad(
    id: string,
    expectedVersion: number | null | undefined,
    patch: Record<string, unknown>,
  ): Promise<SquadRecord>;
  deleteSquad(id: string, expectedVersion: number | null | undefined): Promise<void>;
  now(): string;
}

export const SQUAD_LIMITS = {
  name: 80,
  description: 20_000,
  crestSvg: 100_000,
  postTitle: 200,
  postData: 20_000,
  avatarOverrides: 5_000,
} as const;

const MAX_ATTEMPTS = 4;

// ---------------------------------------------------------------------------
// Identity helpers
// ---------------------------------------------------------------------------

/** The value stored in memberIds for a caller (Amplify's owner format). */
export function memberIdFor(caller: Pick<SquadCaller, "sub" | "username">): string {
  return `${caller.sub}::${caller.username}`;
}

/**
 * memberIds entries may read back as just the username: Amplify's owner field
 * resolver strips the "sub::" prefix on every read, IAM included.
 */
function entryMatches(entry: string | null | undefined, ids: string[]): boolean {
  if (!entry) return false;
  if (ids.includes(entry)) return true;
  const parts = entry.split("::");
  return parts.some((part) => ids.includes(part));
}

function callerIds(caller: Pick<SquadCaller, "sub" | "username">): string[] {
  return [caller.username, caller.sub].filter(Boolean);
}

function members(squad: SquadRecord): SquadMemberEntry[] {
  return (squad.members ?? []).filter((m): m is SquadMemberEntry => !!m?.studentId);
}

function posts(squad: SquadRecord): SquadPostEntry[] {
  return (squad.posts ?? []).filter((p): p is SquadPostEntry => !!p?.authorId);
}

function memberIds(squad: SquadRecord): string[] {
  return (squad.memberIds ?? []).filter((m): m is string => !!m);
}

function isMemberOf(squad: SquadRecord, ids: string[]): boolean {
  return members(squad).some((m) => ids.includes(m.studentId));
}

export function sectionGroups(sectionId: string) {
  return {
    learnerGroup: `section-${sectionId}-learners`,
    instructorGroup: `section-${sectionId}-instructors`,
  };
}

function isAdmin(caller: SquadCaller): boolean {
  return caller.groups.includes("Admins");
}

function isLearnerIn(caller: SquadCaller, squad: Pick<SquadRecord, "sectionID" | "learnerGroup">): boolean {
  const group = squad.learnerGroup || sectionGroups(squad.sectionID).learnerGroup;
  return caller.groups.includes(group);
}

function isInstructorIn(
  caller: SquadCaller,
  squad: Pick<SquadRecord, "sectionID" | "instructorGroup">,
): boolean {
  const group = squad.instructorGroup || sectionGroups(squad.sectionID).instructorGroup;
  return caller.groups.includes(group);
}

function isLeader(squad: SquadRecord, ids: string[]): boolean {
  return members(squad).some((m) => ids.includes(m.studentId) && m.role === "LEADER");
}

function canManage(caller: SquadCaller, squad: SquadRecord): boolean {
  return isAdmin(caller) || isInstructorIn(caller, squad) || isLeader(squad, callerIds(caller));
}

/** Section IDs from the caller's section-{id}-learners / -instructors groups. */
export function callerSectionIds(caller: SquadCaller): string[] {
  const ids = new Set<string>();
  for (const group of caller.groups) {
    const match = /^section-(.+)-(learners|instructors)$/.exec(group);
    if (match) ids.add(match[1]);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${field} must be text`);
  if (value.length > max) throw new Error(`${field} is too long (max ${max} characters)`);
  return value;
}

function requiredName(value: unknown, fallback?: string): string {
  const name = (optionalText(value, "name", SQUAD_LIMITS.name) ?? fallback ?? "").trim();
  if (!name) throw new Error("name is required");
  return name;
}

function avatarFields(args: {
  avatarStyle?: unknown;
  avatarSeed?: unknown;
  avatarOverrides?: unknown;
}): Partial<SquadMemberEntry> {
  const fields: Partial<SquadMemberEntry> = {};
  const style = optionalText(args.avatarStyle, "avatarStyle", 100);
  const seed = optionalText(args.avatarSeed, "avatarSeed", 200);
  const overrides = optionalText(args.avatarOverrides, "avatarOverrides", SQUAD_LIMITS.avatarOverrides);
  if (style !== undefined) fields.avatarStyle = style;
  if (seed !== undefined) fields.avatarSeed = seed;
  if (overrides !== undefined) {
    try {
      JSON.parse(overrides);
    } catch {
      throw new Error("avatarOverrides must be JSON");
    }
    fields.avatarOverrides = overrides;
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Read-modify-write with retry
// ---------------------------------------------------------------------------

async function requireSquad(store: SquadStore, squadId: unknown): Promise<SquadRecord> {
  if (typeof squadId !== "string" || !squadId) throw new Error("squadId is required");
  const squad = await store.getSquad(squadId);
  if (!squad || squad._deleted) throw new Error("Squad not found");
  return squad;
}

/**
 * Re-reads the squad and applies `change` until the write lands. `change`
 * returns the fields to write, or null when there is nothing to do; it may
 * throw to refuse.
 */
async function changeSquad(
  store: SquadStore,
  squadId: string,
  change: (squad: SquadRecord) => Record<string, unknown> | null,
): Promise<SquadRecord> {
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const squad = await requireSquad(store, squadId);
    const patch = change(squad);
    if (!patch) return squad;
    try {
      return await store.updateSquad(squad.id, squad._version, patch);
    } catch (err) {
      if (!(err instanceof SquadConflictError)) throw err;
      lastError = err;
    }
  }
  throw lastError ?? new SquadConflictError();
}

function withoutMember(squad: SquadRecord, ids: string[]) {
  const remaining = members(squad)
    .filter((m) => !ids.includes(m.studentId))
    .map((m) => ({ ...m }));
  const leaving = members(squad).find((m) => ids.includes(m.studentId));
  if (leaving?.role === "LEADER" && remaining.length > 0 && !remaining.some((m) => m.role === "LEADER")) {
    // Hand the squad to whoever joined first.
    const next = [...remaining].sort((a, b) =>
      (a.joinedAt || "").localeCompare(b.joinedAt || ""),
    )[0];
    next.role = "LEADER";
  }
  return {
    members: remaining,
    memberIds: memberIds(squad).filter((entry) => !entryMatches(entry, ids)),
  };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

async function squadInSectionFor(
  store: SquadStore,
  sectionId: string,
  ids: string[],
  exceptId?: string,
): Promise<SquadRecord | undefined> {
  const squads = await store.listSquadsBySection(sectionId);
  return squads.find((s) => !s._deleted && s.id !== exceptId && isMemberOf(s, ids));
}

export async function startSquad(
  store: SquadStore,
  caller: SquadCaller,
  args: { sectionId?: unknown; name?: unknown; description?: unknown; crestSvg?: unknown },
) {
  if (typeof args.sectionId !== "string" || !args.sectionId) {
    throw new Error("sectionId is required");
  }
  const sectionId = args.sectionId;
  const groups = sectionGroups(sectionId);
  const target = { sectionID: sectionId, ...groups };
  const learner = isLearnerIn(caller, target);
  if (!learner && !isInstructorIn(caller, target) && !isAdmin(caller)) {
    throw new Error("Unauthorized: not a member of this section");
  }

  const name = requiredName(args.name, "New Squad");
  const description = optionalText(args.description, "description", SQUAD_LIMITS.description);
  const crestSvg = optionalText(args.crestSvg, "crestSvg", SQUAD_LIMITS.crestSvg);

  // Learners lead the squad they start; instructors and Admins just set it up.
  let squadMembers: SquadMemberEntry[] = [];
  let squadMemberIds: string[] = [];
  if (learner) {
    const ids = callerIds(caller);
    if (await squadInSectionFor(store, sectionId, ids)) {
      throw new Error("Already in a squad in this section");
    }
    squadMembers = [{ studentId: caller.username, role: "LEADER", joinedAt: store.now() }];
    squadMemberIds = [memberIdFor(caller)];
  }

  const squad = await store.createSquad({
    name,
    sectionID: sectionId,
    ...groups,
    ...(description !== undefined ? { description } : {}),
    ...(crestSvg !== undefined ? { crestSvg } : {}),
    totalXP: 0,
    members: squadMembers,
    memberIds: squadMemberIds,
    posts: [],
    owner: memberIdFor(caller),
    _version: 1,
  });
  return { squadId: squad.id, sectionId };
}

export async function joinSquad(
  store: SquadStore,
  caller: SquadCaller,
  args: { squadId?: unknown; avatarStyle?: unknown; avatarSeed?: unknown; avatarOverrides?: unknown },
) {
  const ids = callerIds(caller);
  const avatar = avatarFields(args);
  const squad = await requireSquad(store, args.squadId);
  if (!isLearnerIn(caller, squad)) {
    throw new Error("Unauthorized: not a learner in this squad's section");
  }
  if (isMemberOf(squad, ids)) return { squadId: squad.id, joined: false };
  if (await squadInSectionFor(store, squad.sectionID, ids, squad.id)) {
    throw new Error("Already in a squad in this section");
  }

  await changeSquad(store, squad.id, (current) => {
    if (isMemberOf(current, ids)) return null;
    return {
      members: [
        ...members(current),
        { studentId: caller.username, role: "MEMBER", joinedAt: store.now(), ...avatar },
      ],
      memberIds: [
        ...memberIds(current).filter((entry) => !entryMatches(entry, ids)),
        memberIdFor(caller),
      ],
    };
  });
  return { squadId: squad.id, joined: true };
}

export async function leaveSquad(
  store: SquadStore,
  caller: SquadCaller,
  args: { squadId?: unknown },
) {
  const ids = callerIds(caller);
  const squad = await requireSquad(store, args.squadId);
  if (!isMemberOf(squad, ids)) throw new Error("Not a member of this squad");
  await changeSquad(store, squad.id, (current) =>
    isMemberOf(current, ids) ? withoutMember(current, ids) : null,
  );
  return { squadId: squad.id, left: true };
}

export async function postToSquad(
  store: SquadStore,
  caller: SquadCaller,
  args: { squadId?: unknown; title?: unknown; data?: unknown },
) {
  const ids = callerIds(caller);
  const title = (optionalText(args.title, "title", SQUAD_LIMITS.postTitle) ?? "").trim();
  if (!title) throw new Error("title is required");
  const data = optionalText(args.data, "data", SQUAD_LIMITS.postData);
  const post: SquadPostEntry = {
    authorId: caller.username,
    title,
    data: data ?? null,
    createdAt: store.now(),
  };
  const squad = await requireSquad(store, args.squadId);
  if (!isMemberOf(squad, ids)) throw new Error("Only squad members can post");
  await changeSquad(store, squad.id, (current) => {
    if (!isMemberOf(current, ids)) throw new Error("Only squad members can post");
    return { posts: [...posts(current), post] };
  });
  return { squadId: squad.id, post };
}

export async function deleteSquadPost(
  store: SquadStore,
  caller: SquadCaller,
  args: { squadId?: unknown; authorId?: unknown; createdAt?: unknown },
) {
  if (typeof args.authorId !== "string" || typeof args.createdAt !== "string") {
    throw new Error("authorId and createdAt are required");
  }
  const { authorId, createdAt } = args;
  const ids = callerIds(caller);
  const squad = await requireSquad(store, args.squadId);
  const allowed = ids.includes(authorId) || canManage(caller, squad);
  if (!allowed) throw new Error("Unauthorized: cannot delete this post");

  let removed = false;
  await changeSquad(store, squad.id, (current) => {
    const all = posts(current);
    const index = all.findIndex((p) => p.authorId === authorId && p.createdAt === createdAt);
    if (index === -1) return null;
    removed = true;
    return { posts: all.filter((_, i) => i !== index) };
  });
  return { squadId: squad.id, removed };
}

export async function updateSquadProfile(
  store: SquadStore,
  caller: SquadCaller,
  args: { squadId?: unknown; name?: unknown; description?: unknown; crestSvg?: unknown },
) {
  const squad = await requireSquad(store, args.squadId);
  if (!canManage(caller, squad)) {
    throw new Error("Unauthorized: only the squad leader or an instructor can edit the squad");
  }
  const patch: Record<string, unknown> = {};
  if (args.name !== undefined && args.name !== null) patch.name = requiredName(args.name);
  const description = optionalText(args.description, "description", SQUAD_LIMITS.description);
  if (description !== undefined) patch.description = description;
  const crestSvg = optionalText(args.crestSvg, "crestSvg", SQUAD_LIMITS.crestSvg);
  if (crestSvg !== undefined) patch.crestSvg = crestSvg;
  if (Object.keys(patch).length === 0) return { squadId: squad.id, updated: false };

  await changeSquad(store, squad.id, () => patch);
  return { squadId: squad.id, updated: true };
}

export async function disbandSquad(
  store: SquadStore,
  caller: SquadCaller,
  args: { squadId?: unknown },
) {
  const squad = await requireSquad(store, args.squadId);
  if (!canManage(caller, squad)) {
    throw new Error("Unauthorized: only the squad leader or an instructor can delete the squad");
  }
  await store.deleteSquad(squad.id, squad._version);
  return { squadId: squad.id, deleted: true };
}

export interface SquadDirectoryEntry {
  id: string;
  name: string;
  sectionID: string;
  description: string | null;
  crestSvg: string | null;
  memberCount: number;
  members: Array<Pick<SquadMemberEntry, "studentId" | "role" | "avatarStyle" | "avatarOverrides" | "avatarSeed">>;
  isMember: boolean;
}

export async function listSectionSquads(
  store: SquadStore,
  caller: SquadCaller,
  args: { sectionId?: unknown },
): Promise<SquadDirectoryEntry[]> {
  let sectionIds: string[];
  if (typeof args.sectionId === "string" && args.sectionId) {
    const target = { sectionID: args.sectionId, ...sectionGroups(args.sectionId) };
    if (!isLearnerIn(caller, target) && !isInstructorIn(caller, target) && !isAdmin(caller)) {
      throw new Error("Unauthorized: not a member of this section");
    }
    sectionIds = [args.sectionId];
  } else {
    sectionIds = callerSectionIds(caller);
  }

  const ids = callerIds(caller);
  const entries: SquadDirectoryEntry[] = [];
  for (const sectionId of sectionIds) {
    for (const squad of await store.listSquadsBySection(sectionId)) {
      if (squad._deleted) continue;
      const squadMembers = members(squad);
      entries.push({
        id: squad.id,
        name: squad.name,
        sectionID: squad.sectionID,
        description: squad.description ?? null,
        crestSvg: squad.crestSvg ?? null,
        memberCount: squadMembers.length,
        members: squadMembers.map((m) => ({
          studentId: m.studentId,
          role: m.role ?? null,
          avatarStyle: m.avatarStyle ?? null,
          avatarOverrides: m.avatarOverrides ?? null,
          avatarSeed: m.avatarSeed ?? null,
        })),
        isMember: isMemberOf(squad, ids),
      });
    }
  }
  return entries;
}

export async function syncSquadAvatar(
  store: SquadStore,
  caller: SquadCaller,
  args: { avatarStyle?: unknown; avatarSeed?: unknown; avatarOverrides?: unknown },
) {
  const ids = callerIds(caller);
  const avatar = avatarFields(args);
  if (Object.keys(avatar).length === 0) return { updated: [] as string[] };

  const updated: string[] = [];
  for (const sectionId of callerSectionIds(caller)) {
    for (const squad of await store.listSquadsBySection(sectionId)) {
      if (squad._deleted || !isMemberOf(squad, ids)) continue;
      await changeSquad(store, squad.id, (current) => {
        if (!isMemberOf(current, ids)) return null;
        return {
          members: members(current).map((m) => (ids.includes(m.studentId) ? { ...m, ...avatar } : m)),
        };
      });
      updated.push(squad.id);
    }
  }
  return { updated };
}

/** Takes a student out of every squad in a section (instructor removed them). */
export async function removeFromSectionSquads(
  store: SquadStore,
  sectionId: string,
  student: { username: string; sub?: string },
) {
  const ids = [student.username, student.sub].filter((v): v is string => !!v);
  const removedFrom: string[] = [];
  for (const squad of await store.listSquadsBySection(sectionId)) {
    if (squad._deleted) continue;
    const inSquad = isMemberOf(squad, ids) || memberIds(squad).some((e) => entryMatches(e, ids));
    if (!inSquad) continue;
    await changeSquad(store, squad.id, (current) =>
      isMemberOf(current, ids) || memberIds(current).some((e) => entryMatches(e, ids))
        ? withoutMember(current, ids)
        : null,
    );
    removedFrom.push(squad.id);
  }
  return { removedFrom };
}

// ---------------------------------------------------------------------------
// One entry point (the squadAction mutation)
// ---------------------------------------------------------------------------

/**
 * The actions squadAction accepts. A single GraphQL operation carries all of
 * them because every Lambda-backed operation adds 6 CloudFormation resources
 * and the data stack is near the 500-resource limit.
 */
export const SQUAD_ACTIONS = {
  startSquad,
  joinSquad,
  leaveSquad,
  postToSquad,
  deleteSquadPost,
  updateSquadProfile,
  disbandSquad,
  syncSquadAvatar,
} as const;

export type SquadActionName = keyof typeof SQUAD_ACTIONS;

/** `args` arrives as an AWSJSON value: a JSON string or an already-parsed object. */
export function parseSquadActionArgs(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null || raw === "") return {};
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error("args must be JSON");
    }
  }
  if (typeof value !== "object" || Array.isArray(value) || value === null) {
    throw new Error("args must be a JSON object");
  }
  return value as Record<string, unknown>;
}

export async function runSquadAction(
  store: SquadStore,
  caller: SquadCaller,
  input: { action?: unknown; args?: unknown },
) {
  const action = input.action;
  if (typeof action !== "string" || !Object.prototype.hasOwnProperty.call(SQUAD_ACTIONS, action)) {
    throw new Error(`Unknown squad action: ${String(action)}`);
  }
  const run = SQUAD_ACTIONS[action as SquadActionName] as (
    store: SquadStore,
    caller: SquadCaller,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  return run(store, caller, parseSquadActionArgs(input.args));
}
