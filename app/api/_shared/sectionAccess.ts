import { getServerClient } from "@/utils/amplifyServerClient";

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
