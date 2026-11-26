/**
 * engineAwardXP runs with backend credentials: it sets the XP log's owner to
 * the student (IAM writes don't fill it in) and lets an override only lower
 * the award (the browser sends late-work penalties that way).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../../../app/actions/chat", () => ({ chatCompletion: vi.fn() }));

import { engineAwardXP, XP_AMOUNTS } from "../../../app/actions/gamification-engine";

function client() {
  return {
    models: {
      StudentXPLog: {
        list: vi.fn(async () => ({ data: [] })),
        create: vi.fn(async (input: any) => ({ data: { id: "log-1", ...input } })),
      },
    },
  };
}

const base = XP_AMOUNTS.HOMEWORK_SUBMITTED;

describe("engineAwardXP with backend credentials", () => {
  it("writes the log owned by the student", async () => {
    const c = client();
    await engineAwardXP(c, { studentId: "stu", reason: "HOMEWORK_SUBMITTED", referenceId: "g1" });
    expect(c.models.StudentXPLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "stu::stu", studentId: "stu", xpAmount: base }),
    );
  });

  it("ignores an override that would raise the award", async () => {
    const c = client();
    const result = await engineAwardXP(c, {
      studentId: "stu",
      reason: "HOMEWORK_SUBMITTED",
      referenceId: "g1",
      overrideAmount: 10_000,
    });
    expect(result.xpAmount).toBe(base);
  });

  it("honors an override that lowers it, and zero awards nothing", async () => {
    const lower = await engineAwardXP(client(), {
      studentId: "stu",
      reason: "HOMEWORK_SUBMITTED",
      referenceId: "g1",
      overrideAmount: 20,
    });
    expect(lower.xpAmount).toBe(20);

    const c = client();
    const none = await engineAwardXP(c, {
      studentId: "stu",
      reason: "HOMEWORK_SUBMITTED",
      referenceId: "g2",
      overrideAmount: 0,
    });
    expect(none.xpAmount).toBe(0);
    expect(c.models.StudentXPLog.create).not.toHaveBeenCalled();
  });

  it("still rejects unknown reasons", async () => {
    await expect(engineAwardXP(client(), { studentId: "stu", reason: "MADE_UP" })).rejects.toThrow(/Invalid XP reason/);
  });
});
