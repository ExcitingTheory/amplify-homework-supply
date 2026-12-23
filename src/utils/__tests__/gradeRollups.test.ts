import { describe, expect, it } from "vitest";
import { rollupMissesGrades } from "../gradeRollups";

describe("rollupMissesGrades", () => {
  const progress = { emma: { perUnitStats: { u1: { best: 90 } } } };

  it("is false when every finished grade is in the rollup", () => {
    expect(rollupMissesGrades(progress, [{ owner: "emma::emma", unitID: "u1" }])).toBe(false);
    expect(rollupMissesGrades(null, [])).toBe(false);
    expect(rollupMissesGrades(null, undefined)).toBe(false);
  });

  it("is true for a missing student, a missing unit or no rollup at all", () => {
    expect(rollupMissesGrades(progress, [{ owner: "liam", unitID: "u1" }])).toBe(true);
    expect(rollupMissesGrades(progress, [{ owner: "emma", unitID: "u2" }])).toBe(true);
    expect(rollupMissesGrades(null, [{ owner: "emma", unitID: "u1" }])).toBe(true);
  });
});
