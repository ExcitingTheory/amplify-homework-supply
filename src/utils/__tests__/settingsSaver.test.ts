import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSettingsSaver } from "../settingsSaver";

const setup = () => {
  const pending: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
  const write = vi.fn(
    (_value: string) =>
      new Promise<void>((resolve, reject) => pending.push({ resolve, reject })),
  );
  const adopt = vi.fn();
  const saver = createSettingsSaver<string>(write, adopt);
  saver.receive("A");
  return { saver, write, pending, adopt };
};

const tick = () => vi.advanceTimersByTimeAsync(500);
const written = (write: ReturnType<typeof setup>["write"]) =>
  write.mock.calls.map(([value]) => value);

describe("createSettingsSaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("writes a reversion made before the prior save is echoed", async () => {
    const { saver, write, pending } = setup();
    saver.edit("B");
    await tick();
    pending[0].resolve();
    saver.edit("A");
    await tick();

    expect(written(write)).toEqual(["B", "A"]);
  });

  it("queues edits behind a write that is still in flight", async () => {
    const { saver, write, pending } = setup();
    saver.edit("B");
    await tick();
    saver.edit("A");
    await tick();
    expect(written(write)).toEqual(["B"]);

    pending[0].resolve();
    await tick();
    expect(written(write)).toEqual(["B", "A"]);
  });

  it("does not let stale subscription values replace a newer edit", async () => {
    const { saver, pending } = setup();
    saver.edit("B");
    await tick();
    pending[0].resolve();
    saver.edit("A");
    await tick();
    pending[1].resolve();
    await tick();

    expect(saver.receive("A")).toBe(true);
  });

  it("ignores earlier echoes while a later write is unacknowledged", async () => {
    const { saver, pending } = setup();
    saver.edit("B");
    await tick();
    pending[0].resolve();
    saver.edit("C");
    await tick();
    pending[1].resolve();
    await tick();

    expect(saver.receive("A")).toBe(false);
    expect(saver.receive("B")).toBe(false);
    expect(saver.receive("C")).toBe(true);
  });

  it("adopts a remote change when idle", async () => {
    const { saver, write } = setup();

    expect(saver.receive("C")).toBe(true);
    saver.edit("C");
    await tick();
    expect(write).not.toHaveBeenCalled();
  });

  it("adopts a remote change made during a write once it settles", async () => {
    const { saver, write, pending, adopt } = setup();
    saver.edit("B");
    await tick();
    saver.receive("B");
    expect(saver.receive("C")).toBe(false);
    expect(adopt).not.toHaveBeenCalled();

    pending[0].resolve();
    await tick();
    expect(adopt.mock.calls).toEqual([["C"]]);
    saver.edit("C");
    await tick();
    expect(written(write)).toEqual(["B"]);
  });

  it("drops a remote change that a later echo has outdated", async () => {
    const { saver, pending, adopt } = setup();
    saver.edit("B");
    await tick();
    saver.receive("C");
    saver.receive("B");
    pending[0].resolve();
    await tick();

    expect(adopt).not.toHaveBeenCalled();
  });

  it("keeps an edit made during a write over a remote change", async () => {
    const { saver, write, pending, adopt } = setup();
    saver.edit("B");
    await tick();
    saver.receive("B");
    saver.receive("C");
    saver.edit("D");
    pending[0].resolve();
    await tick();

    expect(adopt).not.toHaveBeenCalled();
    expect(written(write)).toEqual(["B", "D"]);
  });

  it("tells a newer remote reversion from a replay by revision", async () => {
    const write = vi.fn(async () => "2026-01-02");
    const saver = createSettingsSaver<string>(write);
    saver.receive("A", "2026-01-01");
    saver.edit("B");
    await tick();

    expect(saver.receive("A", "2026-01-01")).toBe(false);
    expect(saver.receive("A", "2026-01-03")).toBe(true);
  });

  it.each([
    ["newer", "2026-01-03", [["A"]]],
    ["older", "2026-01-01", []],
  ])(
    "reconciles a %s reversion received during a write",
    async (_, revision, adopted) => {
      let resolve = (_revision: string) => {};
      const adopt = vi.fn();
      const saver = createSettingsSaver<string>(
        () => new Promise<string>((done) => (resolve = done)),
        adopt,
      );
      saver.receive("A", "2026-01-01");
      saver.edit("B");
      await tick();
      saver.receive("A", revision);
      resolve("2026-01-02");
      await tick();

      expect(adopt.mock.calls).toEqual(adopted);
    },
  );

  it("ignores edits made before the first load", async () => {
    const write = vi.fn(async () => {});
    createSettingsSaver<string>(write).edit("default");
    await tick();

    expect(write).not.toHaveBeenCalled();
  });

  it("writes a reversion after a failed save", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { saver, write, pending } = setup();
    saver.edit("B");
    await tick();
    pending[0].reject(new Error("offline"));
    await tick();
    expect(written(write)).toEqual(["B"]);

    saver.edit("A");
    await tick();
    expect(written(write)).toEqual(["B", "A"]);
  });
});
