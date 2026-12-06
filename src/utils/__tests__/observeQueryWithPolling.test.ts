import { describe, it, expect, vi, afterEach } from "vitest";
import {
  isSubscriptionFilterLimitError,
  observeQueryWithPolling,
} from "../observeQueryWithPolling";

/** A model whose observeQuery hands its observer to the test. */
function fakeModel(pages: Array<{ data: any[]; nextToken?: string | null }>) {
  let observer: any;
  const unsubscribe = vi.fn();
  const list = vi.fn(async () => pages.shift() ?? { data: [] });
  return {
    model: {
      observeQuery: vi.fn(() => ({
        subscribe: (o: any) => {
          observer = o;
          return { unsubscribe };
        },
      })),
      list,
    },
    emit: (items: any[]) => observer.next({ items }),
    fail: (err: unknown) => observer.error(err),
    list,
    unsubscribe,
  };
}

const LIMIT_ERROR = {
  errors: [{ message: "Subscription filter value exceeds maximum value limit" }],
};

afterEach(() => {
  vi.useRealTimers();
});

describe("isSubscriptionFilterLimitError", () => {
  it("spots the AppSync limit error in any of its shapes", () => {
    expect(isSubscriptionFilterLimitError(LIMIT_ERROR)).toBe(true);
    // Grade for a learner in 5 groups, as observeQuery reports it.
    expect(isSubscriptionFilterLimitError({
      type: "onUpdate",
      error: {
        errors: [{
          message: 'Connection failed: {"errors":[{"message":"Filters combination exceed maximum limit 10 for subscription.","errorCode":400}]}',
        }],
      },
    })).toBe(true);
    expect(isSubscriptionFilterLimitError(new Error("exceeds maximum value limit"))).toBe(true);
    expect(isSubscriptionFilterLimitError({ message: "Unauthorized" })).toBe(false);
    expect(isSubscriptionFilterLimitError(undefined)).toBe(false);
  });
});

describe("observeQueryWithPolling", () => {
  it("passes live snapshots through", () => {
    const f = fakeModel([]);
    const next = vi.fn();
    observeQueryWithPolling(f.model, { filter: { sectionID: { eq: "s1" } } }, { next });

    f.emit([{ id: "a" }]);
    expect(next).toHaveBeenCalledWith([{ id: "a" }], { isSynced: undefined });
    expect(f.model.observeQuery).toHaveBeenCalledWith({ filter: { sectionID: { eq: "s1" } } });
    expect(f.list).not.toHaveBeenCalled();
  });

  it("polls every page with the same filter after the group-limit error", async () => {
    vi.useFakeTimers();
    const f = fakeModel([
      { data: [{ id: "a" }], nextToken: "t1" },
      { data: [{ id: "b" }], nextToken: null },
      { data: [{ id: "a" }, { id: "b" }, { id: "c" }] },
    ]);
    const next = vi.fn();
    const error = vi.fn();
    const args = { filter: { sectionID: { eq: "s1" } } };
    observeQueryWithPolling(f.model, args, { next, error }, { pollMs: 1000 });

    f.fail(LIMIT_ERROR);
    await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1));
    expect(next).toHaveBeenLastCalledWith([{ id: "a" }, { id: "b" }], { isSynced: true });
    expect(f.list).toHaveBeenNthCalledWith(1, args);
    expect(f.list).toHaveBeenNthCalledWith(2, { ...args, nextToken: "t1" });

    await vi.advanceTimersByTimeAsync(1000);
    expect(next).toHaveBeenLastCalledWith([{ id: "a" }, { id: "b" }, { id: "c" }], { isSynced: true });
    expect(error).not.toHaveBeenCalled();
  });

  it("forwards other errors without polling", () => {
    const f = fakeModel([]);
    const error = vi.fn();
    observeQueryWithPolling(f.model, undefined, { next: vi.fn(), error });

    f.fail({ message: "Unauthorized" });
    expect(error).toHaveBeenCalledWith({ message: "Unauthorized" });
    expect(f.list).not.toHaveBeenCalled();
  });

  it("stops polling on unsubscribe", async () => {
    vi.useFakeTimers();
    const f = fakeModel([{ data: [] }, { data: [] }, { data: [] }]);
    const handle = observeQueryWithPolling(f.model, undefined, { next: vi.fn() }, { pollMs: 1000 });

    f.fail(LIMIT_ERROR);
    await vi.waitFor(() => expect(f.list).toHaveBeenCalledTimes(1));
    handle.unsubscribe();
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.list).toHaveBeenCalledTimes(1);
    expect(f.unsubscribe).toHaveBeenCalled();
  });
});
