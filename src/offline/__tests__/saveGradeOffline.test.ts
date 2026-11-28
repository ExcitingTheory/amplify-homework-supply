import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveGradeOfflineAware } from "../saveGradeOffline";
import { cacheGrade } from "../OfflineDataStore";
import { enqueue } from "../SyncQueue";

vi.mock("../OfflineDataStore", () => ({
  cacheGrade: vi.fn(),
  getCachedGrade: vi.fn(),
}));

vi.mock("../SyncQueue", () => ({
  enqueue: vi.fn(),
}));

describe("saveGradeOfflineAware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
  });

  it("caches the provisional grade and queues only its block state", async () => {
    await saveGradeOfflineAware(
      {
        gradeId: "grade-1",
        unitId: "unit-1",
        sectionId: "section-1",
        data: { block: { tabIndex: 1, complete: true, accuracy: 1 } },
        complete: true,
        outsideSectionDateRange: true,
      },
      vi.fn(),
    );

    expect(cacheGrade).toHaveBeenCalledWith(
      expect.objectContaining({ outsideSectionDateRange: true }),
    );
    // The backend decides completion, accuracy and the date-range flag, so
    // the queue carries only what gradeAction saveBlockState takes.
    const queuedOperation = vi.mocked(enqueue).mock.calls[0][0];
    expect(queuedOperation.model).toBe("GradeAction");
    expect(JSON.parse(queuedOperation.payload)).toEqual({
      action: "saveBlockState",
      args: {
        gradeId: "grade-1",
        state: { block: { tabIndex: 1, complete: true, accuracy: 1 } },
      },
    });
  });
});
