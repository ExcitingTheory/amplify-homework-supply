import { describe, expect, it } from "vitest";
import { resolveThothSeedMode } from "../../../scripts/thoth/resolveSeedMode";

describe("resolveThothSeedMode", () => {
  it("leaves Thoth out unless a mode is asked for", () => {
    expect(resolveThothSeedMode(undefined, true)).toBe("off");
    expect(resolveThothSeedMode(undefined, false)).toBe("off");
    expect(resolveThothSeedMode("", true)).toBe("off");
  });

  it("accepts explicit modes and rejects unknown values", () => {
    expect(resolveThothSeedMode("live", true)).toBe("live");
    expect(resolveThothSeedMode("snapshot", false)).toBe("snapshot");
    expect(resolveThothSeedMode("off", false)).toBe("off");
    expect(() => resolveThothSeedMode("auto", true)).toThrow(
      'Invalid SEED_THOTH_MODE "auto"; expected live, snapshot, or off',
    );
  });
});
