import { getServerClient } from "@/utils/amplifyServerClient";
import { teachesSection } from "@/utils/sectionAccess";

interface SectionUser {
  userId: string;
  groups: string[];
  ownerIds?: string[];
}

export async function canManageSection(
  user: SectionUser,
  sectionId: string,
): Promise<boolean> {
  if (user.groups.includes("Admins")) return true;
  if (user.groups.includes(`section-${sectionId}-instructors`)) return true;

  const { data: section, errors } = await getServerClient().models.Section.get(
    { id: sectionId },
    { selectionSet: ["id", "owner", "instructor"] },
  );
  if (errors?.length) throw new Error("Unable to verify section access");
  const ownerIds = user.ownerIds ?? [user.userId];
  return !!section && [section.owner, section.instructor].some(
    (owner) => typeof owner === "string" && ownerIds.includes(owner),
  );
}

export type ManagedSection =
  | { id: string }
  | { denied: "missing"; yourSections: string[] }
  | { denied: "forbidden" };

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The user's sections (every section for an admin), across all pages. */
async function listManagedSections(
  user: SectionUser,
): Promise<Array<{ id: string; name: string }>> {
  const client = getServerClient() as any;
  const sections: Array<{ id: string; name: string }> = [];
  let nextToken: string | null | undefined;
  do {
    const page: any = await client.models.Section.list({
      limit: 1000,
      selectionSet: ["id", "name", "owner", "instructor", "deletedAt"],
      ...(nextToken ? { nextToken } : {}),
    });
    if (page.errors?.length) throw new Error("Unable to list sections");
    for (const section of page.data ?? []) {
      if (!section?.id || section.deletedAt) continue;
      if (
        user.groups.includes("Admins") ||
        teachesSection(section, { sub: user.userId, groups: user.groups })
      ) {
        sections.push({ id: section.id, name: section.name ?? "" });
      }
    }
    nextToken = page.nextToken;
  } while (nextToken);
  return sections;
}

/**
 * The section an assistant tool should use. Instructors name their class, and
 * outside a section page there is no current one, so a name is looked up among
 * the sections the user manages. Without a match, their section names come
 * back so the assistant can ask which one.
 */
export async function resolveManagedSection(
  user: SectionUser & { sectionId?: string },
  requested?: string,
): Promise<ManagedSection> {
  const target = requested?.trim() || user.sectionId;
  if (target) {
    // An admin manages every id, so a name has to be recognized as one first.
    const isId = target === user.sectionId || UUID.test(target);
    if (isId || !user.groups.includes("Admins")) {
      if (await canManageSection(user, target)) return { id: target };
      if (isId) return { denied: "forbidden" };
    }
  }
  const sections = await listManagedSections(user);
  if (target) {
    const byId = sections.find((section) => section.id === target);
    if (byId) return { id: byId.id };
    const wanted = target.toLowerCase();
    const named = sections.filter((s) => s.name.trim().toLowerCase() === wanted);
    if (named.length === 1) return { id: named[0].id };
  } else if (sections.length === 1) {
    return { id: sections[0].id };
  }
  return { denied: "missing", yourSections: sections.map((s) => s.name) };
}
