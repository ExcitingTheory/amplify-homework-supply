import { beforeEach, describe, expect, it, vi } from "vitest";

const { Section } = vi.hoisted(() => ({
  Section: { get: vi.fn(), list: vi.fn() },
}));
vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: () => ({ models: { Section } }),
}));

import { resolveManagedSection } from "../../../../app/api/_shared/sectionAccess";

const JAPANESE = "50f6f8dc-0e06-40b7-9ddf-27673dea21ef";
const maria = { userId: "maria", groups: ["Instructors"] };

beforeEach(() => {
  vi.clearAllMocks();
  Section.get.mockImplementation(async ({ id }: { id: string }) => ({
    data: id === JAPANESE ? { id, owner: "maria" } : null,
  }));
  Section.list
    .mockResolvedValueOnce({ data: [{ id: "x", name: "Not mine", owner: "someone" }], nextToken: "2" })
    .mockResolvedValue({
      data: [
        { id: JAPANESE, name: "Japanese 101", owner: "maria::maria" },
        { id: "bio", name: "Biology 101", owner: "maria" },
        { id: "gone", name: "Old class", owner: "maria", deletedAt: "2026-12-01" },
      ],
    });
});

describe("resolveManagedSection", () => {
  it("finds one of the instructor's sections by name", async () => {
    expect(await resolveManagedSection(maria, "japanese 101")).toEqual({ id: JAPANESE });
  });

  it("accepts an id without listing sections", async () => {
    expect(await resolveManagedSection(maria, JAPANESE)).toEqual({ id: JAPANESE });
    expect(Section.list).not.toHaveBeenCalled();
  });

  it("names the instructor's own sections when there is no match", async () => {
    expect(await resolveManagedSection(maria, "Not mine")).toEqual({
      denied: "missing",
      yourSections: ["Japanese 101", "Biology 101"],
    });
  });

  it("refuses another instructor's section id", async () => {
    const other = "11111111-1111-1111-1111-111111111111";
    expect(await resolveManagedSection(maria, other)).toEqual({ denied: "forbidden" });
  });

  it("looks up names for admins, who may open any id", async () => {
    const admin = { userId: "root", groups: ["Admins"] };
    expect(await resolveManagedSection(admin, "Biology 101")).toEqual({ id: "bio" });
  });
});
