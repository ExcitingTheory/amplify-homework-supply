import { describe, expect, it } from "vitest";
import { orderQuestionBank } from "../questionBankOrder";

const q = (id: string, createdAt?: string | null) => ({ id, createdAt });

describe("orderQuestionBank", () => {
  it("lists the lesson's questions first, then the newest", () => {
    const bank = [
      q("old-other", "2026-01-01T00:00:00Z"),
      q("lesson-old", "2026-02-01T00:00:00Z"),
      q("new-other", "2026-11-01T00:00:00Z"),
      q("lesson-new", "2026-10-01T00:00:00Z"),
    ];
    expect(orderQuestionBank(bank, ["lesson-old", "lesson-new"]).map((x) => x.id)).toEqual([
      "lesson-new",
      "lesson-old",
      "new-other",
      "old-other",
    ]);
  });

  it("puts questions without a date last and keeps their order", () => {
    const bank = [q("a"), q("b", null), q("c", "2026-03-01T00:00:00Z"), q("d", "not a date")];
    expect(orderQuestionBank(bank).map((x) => x.id)).toEqual(["c", "a", "b", "d"]);
  });

  it("does not change the input array", () => {
    const bank = [q("a", "2026-01-01T00:00:00Z"), q("b", "2026-02-01T00:00:00Z")];
    orderQuestionBank(bank);
    expect(bank.map((x) => x.id)).toEqual(["a", "b"]);
  });
});
