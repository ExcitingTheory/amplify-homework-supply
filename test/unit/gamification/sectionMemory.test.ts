import { describe, expect, it } from "vitest";
import {
  buildMemorySummary,
  engineRebuildSectionMemory,
  engineRebuildStudentMemoryProfile,
} from "../../../app/actions/gamification-engine";
import {
  isGlobalMemory,
  isSectionMemory,
  pickGlobalMemory,
  sectionInstructorGroup,
} from "../../../src/utils/studentMemory";

/** Minimal in-memory stand-in for client.models.StudentMemory / Unit. */
function fakeClient(initial: any[], unitNames: Record<string, string> = {}) {
  const records = initial.map((r) => ({ _version: 1, ...r }));
  let nextId = 1;
  const client = {
    records,
    models: {
      StudentMemory: {
        list: async ({ filter }: any) => ({
          data: records.filter((r) => r.studentId === filter.studentId.eq),
        }),
        create: async (input: any) => {
          const rec = { id: `new-${nextId++}`, _version: 1, ...input };
          records.push(rec);
          return { data: rec };
        },
        update: async ({ id, _version, ...rest }: any) => {
          const rec = records.find((r) => r.id === id);
          Object.assign(rec, rest, { _version: (_version ?? 1) + 1 });
          return { data: rec };
        },
      },
      Unit: {
        get: async ({ id }: any) => ({
          data: unitNames[id] ? { id, name: unitNames[id] } : null,
        }),
      },
    },
  };
  return client;
}

const unitMemory = (unitID: string, extra: Record<string, unknown> = {}) => ({
  id: `um-${unitID}`,
  studentId: "s1",
  unitID,
  weakConcepts: [{ concept: "particles", frequency: 2 }],
  strongConcepts: [{ concept: "greetings", frequency: 3 }],
  accuracyBySource: { vocabulary: 90 },
  totalAttempts: 4,
  averageAccuracy: 82,
  lastPracticedAt: "2026-11-20T00:00:00.000Z",
  ...extra,
});

describe("memory record kinds", () => {
  it("tells global, unit and section records apart", () => {
    const global = { id: "g" };
    const unit = { id: "u", unitID: "unit-1" };
    const section = { id: "s", sectionID: "sec-1" };
    expect(isGlobalMemory(global)).toBe(true);
    expect(isGlobalMemory(unit)).toBe(false);
    expect(isGlobalMemory(section)).toBe(false);
    expect(isSectionMemory(section, "sec-1")).toBe(true);
    expect(isSectionMemory(section, "sec-2")).toBe(false);
    expect(pickGlobalMemory([section, unit, global, null])).toBe(global);
    expect(sectionInstructorGroup("sec-1")).toBe("section-sec-1-instructors");
  });
});

describe("buildMemorySummary", () => {
  it("uses the heading it is given", () => {
    const { summaryMarkdown, structuredProfile } = buildMemorySummary(
      [unitMemory("unit-1")],
      "Section Summary",
    );
    expect(summaryMarkdown.startsWith("## Section Summary (auto-generated)")).toBe(true);
    expect(summaryMarkdown).toContain("- particles (×2)");
    expect(structuredProfile.unitsStudied).toBe(1);
  });
});

describe("engineRebuildSectionMemory", () => {
  it("creates a section record the section's instructors can read", async () => {
    const client = fakeClient([unitMemory("unit-1")], { "unit-1": "Greetings" });
    const result = await engineRebuildSectionMemory(client, {
      studentId: "s1",
      sectionID: "sec-1",
      unitID: "unit-1",
    });
    expect(result).toMatchObject({ updated: true, units: 1 });
    const section = client.records.find((r) => r.sectionID === "sec-1");
    expect(section).toMatchObject({
      studentId: "s1",
      instructorGroup: "section-sec-1-instructors",
      lastUpdatedBy: "section-rebuild",
    });
    expect(section.unitID).toBeUndefined();
    expect(section.memoryMarkdown).toContain("## Section Summary");
    expect(section.memoryMarkdown).toContain("- Greetings: 82% average over 4 attempts");
    expect(JSON.parse(section.structuredProfile).unitIds).toEqual(["unit-1"]);
  });

  it("adds units over time and only summarizes this section's units", async () => {
    const client = fakeClient([
      unitMemory("unit-1"),
      unitMemory("unit-2", { averageAccuracy: 60 }),
      unitMemory("unit-other"),
    ]);
    await engineRebuildSectionMemory(client, { studentId: "s1", sectionID: "sec-1", unitID: "unit-1" });
    await engineRebuildSectionMemory(client, { studentId: "s1", sectionID: "sec-1", unitID: "unit-2" });

    const sections = client.records.filter((r) => r.sectionID === "sec-1");
    expect(sections).toHaveLength(1);
    const profile = JSON.parse(sections[0].structuredProfile);
    expect(profile.unitIds).toEqual(["unit-1", "unit-2"]);
    expect(profile.unitsStudied).toBe(2);
    expect(sections[0].memoryMarkdown).not.toContain("unit-other");
    expect(sections[0].version).toBe(2);
  });

  it("skips when the student has no unit memory for the section yet", async () => {
    const client = fakeClient([]);
    const result = await engineRebuildSectionMemory(client, {
      studentId: "s1",
      sectionID: "sec-1",
      unitID: "unit-1",
    });
    expect(result).toMatchObject({ skipped: true });
    expect(client.records).toHaveLength(0);
  });
});

describe("engineRebuildStudentMemoryProfile", () => {
  it("updates the global record, not a section record", async () => {
    const client = fakeClient([
      unitMemory("unit-1"),
      { id: "sec", studentId: "s1", sectionID: "sec-1", memoryMarkdown: "section", version: 1 },
      { id: "glob", studentId: "s1", memoryMarkdown: "old", version: 1 },
    ]);
    await engineRebuildStudentMemoryProfile(client, { studentId: "s1" });
    const byId = Object.fromEntries(client.records.map((r) => [r.id, r]));
    expect(byId.sec.memoryMarkdown).toBe("section");
    expect(byId.glob.memoryMarkdown).toContain("## Cross-Unit Summary");
  });
});
