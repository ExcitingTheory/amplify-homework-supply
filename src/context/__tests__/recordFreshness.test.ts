import { describe, expect, it } from "vitest";
import { isNewerRecord, knownVersion } from "../recordFreshness";

describe("isNewerRecord", () => {
  it("takes a record it has not seen", () => {
    expect(isNewerRecord({ _version: 1, updatedAt: "a" }, undefined)).toBe(true);
  });
  it("lets a higher version through and blocks an older echo", () => {
    expect(isNewerRecord({ _version: 3, updatedAt: "b" }, { version: 2, updatedAt: "b" })).toBe(true);
    expect(isNewerRecord({ _version: 2, updatedAt: "c" }, { version: 3, updatedAt: "b" })).toBe(false);
  });
  it("takes a later save at the same version", () => {
    expect(isNewerRecord({ _version: 2, updatedAt: "2026-12-06T04:01:30Z" }, { version: 2, updatedAt: "2026-12-06T04:00:26Z" })).toBe(true);
    expect(isNewerRecord({ _version: 2, updatedAt: "2026-12-06T04:00:26Z" }, { version: 2, updatedAt: "2026-12-06T04:00:26Z" })).toBe(false);
  });
  it("takes a later save that arrives without a version", () => {
    // Update replies and subscription messages can carry _version as null.
    expect(isNewerRecord({ _version: null, updatedAt: "2026-12-06T04:01:30Z" }, { version: 6, updatedAt: "2026-12-06T04:00:26Z" })).toBe(true);
    expect(isNewerRecord({ _version: null, updatedAt: "2026-12-06T03:59:00Z" }, { version: 6, updatedAt: "2026-12-06T04:00:26Z" })).toBe(false);
  });
  it("keeps the last known version when an update has none", () => {
    expect(knownVersion({ _version: null }, { version: 6 })).toBe(6);
    expect(knownVersion({ _version: 7 }, { version: 6 })).toBe(7);
  });
});
