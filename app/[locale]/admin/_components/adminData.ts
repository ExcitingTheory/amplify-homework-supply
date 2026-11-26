/**
 * Data loading shared by the admin list pages (drills, assignments, review
 * rooms). Works with either the server client (page.tsx pre-fetch) or the
 * browser client (Refresh), since both expose `models.<Model>.list`.
 */

type DataClient = { models: Record<string, any> };

const PAGE_SIZE = 500;
const MAX_PAGES = 40;

/** Every record of a model, following nextToken (capped at 20,000). */
export async function listAllRecords<T>(
  client: DataClient,
  modelName: string,
  selectionSet: ReadonlyArray<string>,
): Promise<T[]> {
  const items: T[] = [];
  let nextToken: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, nextToken: next } = await client.models[modelName].list({
      limit: PAGE_SIZE,
      selectionSet,
      ...(nextToken ? { nextToken } : {}),
    });
    for (const item of data || []) if (item) items.push(item as T);
    if (!next) break;
    nextToken = next;
  }
  return items;
}

export interface AdminLookups {
  /** Unit ID → name. */
  units: Record<string, string>;
  /** Section ID → name (and code). */
  sections: Record<string, { name: string; code?: string | null }>;
  /**
   * User ID (Cognito sub or username) → display name, from StudentProfile
   * names, then Settings display names (covers instructors).
   */
  students: Record<string, string>;
}

/** Names for the IDs the admin tables show. Each lookup fails soft. */
export async function loadAdminLookups(client: DataClient): Promise<AdminLookups> {
  const [units, sections, profiles, settings] = await Promise.all([
    listAllRecords<{ id: string; name?: string | null }>(client, "Unit", ["id", "name"]).catch(
      () => [],
    ),
    listAllRecords<{ id: string; name?: string | null; code?: string | null }>(
      client,
      "Section",
      ["id", "name", "code"],
    ).catch(() => []),
    listAllRecords<{ studentId: string; studentName?: string | null }>(
      client,
      "StudentProfile",
      ["studentId", "studentName"],
    ).catch(() => []),
    listAllRecords<{ owner?: string | null; displayName?: string | null }>(
      client,
      "Settings",
      ["owner", "displayName"],
    ).catch(() => []),
  ]);

  const lookups: AdminLookups = { units: {}, sections: {}, students: {} };
  for (const u of units) if (u.id) lookups.units[u.id] = u.name || "";
  for (const s of sections) {
    if (s.id) lookups.sections[s.id] = { name: s.name || "", code: s.code };
  }
  for (const p of profiles) {
    if (p.studentId && p.studentName && !lookups.students[p.studentId]) {
      lookups.students[p.studentId] = p.studentName;
    }
  }
  for (const s of settings) {
    const name = s.displayName?.trim();
    if (!s.owner || !name) continue;
    for (const part of s.owner.split("::")) {
      if (part && !lookups.students[part]) lookups.students[part] = name;
    }
  }
  return lookups;
}

export const EMPTY_LOOKUPS: AdminLookups = { units: {}, sections: {}, students: {} };

/** A display name for an owner or user ID (sub::username, sub or username). */
export function studentLabel(
  lookups: AdminLookups,
  owner: string | null | undefined,
): string {
  if (!owner) return "";
  for (const part of owner.split("::")) {
    if (lookups.students[part]) return lookups.students[part];
  }
  const parts = owner.split("::");
  return parts[parts.length - 1] || owner;
}

export function sectionLabel(
  lookups: AdminLookups,
  sectionId: string | null | undefined,
): string {
  if (!sectionId) return "";
  const section = lookups.sections[sectionId];
  if (!section) return sectionId;
  return section.code ? `${section.name} (${section.code})` : section.name || sectionId;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "–";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Serialize for passing from a server component to a client component. */
export function toPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
