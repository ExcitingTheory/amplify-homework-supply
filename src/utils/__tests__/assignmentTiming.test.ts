import { describe, it, expect } from "vitest";
import {
  BUILT_IN_TIMING_PATTERNS,
  resolveTimingWindow,
  getAssignmentWindowState,
  shouldFlagLateSubmission,
  isOutsideSectionDateRange,
  shouldFlagOutsideSectionDateSubmission,
} from "../assignmentTiming";

describe("assignmentTiming", () => {
  it("includes the standard built-in timing presets", () => {
    expect(BUILT_IN_TIMING_PATTERNS.map((pattern) => pattern.id)).toEqual([
      "class-start",
      "class-end",
      "end-of-day",
      "end-of-week",
    ]);
  });

  it("resolves the class-start pattern from the meeting schedule", () => {
    const meetingDate = new Date(2026, 8, 8, 12, 0, 0);
    const schedule = [{ dayOfWeek: 2, startTime: "09:00", endTime: "10:30" }];

    const window = resolveTimingWindow(
      BUILT_IN_TIMING_PATTERNS[0],
      meetingDate,
      schedule,
    );

    expect(window.availableFrom.getHours()).toBe(9);
    expect(window.availableFrom.getMinutes()).toBe(0);
    expect(window.availableUntil.getHours()).toBe(23);
    expect(window.availableUntil.getMinutes()).toBe(59);
  });

  it("resolves the class-end pattern to the meeting end time", () => {
    const meetingDate = new Date(2026, 8, 8, 12, 0, 0);
    const schedule = [{ dayOfWeek: 2, startTime: "09:00", endTime: "10:30" }];

    const window = resolveTimingWindow(
      BUILT_IN_TIMING_PATTERNS[1],
      meetingDate,
      schedule,
    );

    expect(window.availableFrom.getHours()).toBe(10);
    expect(window.availableFrom.getMinutes()).toBe(30);
    expect(window.availableUntil.getHours()).toBe(23);
    expect(window.availableUntil.getMinutes()).toBe(59);
  });

  it("uses the chosen time on a day the class does not meet", () => {
    // Saturday; the class meets on Tuesdays only.
    const meetingDate = new Date(2026, 10, 28, 0, 5, 0);
    const schedule = [{ dayOfWeek: 2, startTime: "10:30", endTime: "11:45" }];

    const window = resolveTimingWindow(
      BUILT_IN_TIMING_PATTERNS[0],
      meetingDate,
      schedule,
    );

    expect(window.availableFrom.getTime()).toBe(meetingDate.getTime());
    expect(window.availableUntil.getDate()).toBe(28);
    expect(window.availableUntil.getHours()).toBe(23);
  });

  it("marks an assignment as locked before opening and late after closing", () => {
    const locked = getAssignmentWindowState({
      unlockDate: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      dueDate: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      allowLateCompletion: true,
    });

    const late = getAssignmentWindowState({
      unlockDate: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
      dueDate: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      allowLateCompletion: true,
    });

    expect(locked.state).toBe("locked");
    expect(late.state).toBe("late");
  });

  it("treats dropped late submissions as closed for review and reporting", () => {
    const dropped = getAssignmentWindowState({
      availableFrom: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
      availableUntil: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      allowLateCompletion: true,
      lateStatus: "DROPPED",
    });

    expect(dropped.state).toBe("closed");
    expect(dropped.isLate).toBe(false);
  });

  it("flags a completed submission for instructor review when it arrives after the due window", () => {
    const lateAssignment = {
      availableFrom: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
      availableUntil: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      allowLateCompletion: true,
      lateStatus: null,
    };

    expect(shouldFlagLateSubmission(lateAssignment)).toBe(true);
    expect(
      shouldFlagLateSubmission({ ...lateAssignment, lateStatus: "KEPT" }),
    ).toBe(false);
    expect(
      shouldFlagLateSubmission({
        ...lateAssignment,
        allowLateCompletion: false,
      }),
    ).toBe(false);
  });

  it("uses inclusive section calendar dates in the configured timezone", () => {
    const section = {
      startDate: "2026-09-01",
      endDate: "2026-09-30",
      timezone: "America/Los_Angeles",
    };

    expect(
      isOutsideSectionDateRange(section, new Date("2026-09-01T07:30:00Z")),
    ).toBe(false);
    expect(
      isOutsideSectionDateRange(section, new Date("2026-09-30T07:30:00Z")),
    ).toBe(false);
    expect(
      isOutsideSectionDateRange(section, new Date("2026-10-01T07:30:00Z")),
    ).toBe(true);
    expect(
      isOutsideSectionDateRange(
        { ...section, startDate: "2026-09-02" },
        new Date("2026-09-01T07:30:00Z"),
      ),
    ).toBe(true);
  });

  it("does not flag sections without date boundaries", () => {
    expect(isOutsideSectionDateRange({}, new Date("2026-09-01T00:00:00Z"))).toBe(
      false,
    );
  });

  it("uses the section override before the platform default for outside-date work", () => {
    const section = {
      startDate: "2026-09-01",
      acceptWorkOutsideSectionDates: null,
      timezone: "UTC",
    };
    const submittedAt = new Date("2026-08-31T12:00:00Z");

    expect(shouldFlagOutsideSectionDateSubmission(section, false, submittedAt))
      .toBe(true);
    expect(
      shouldFlagOutsideSectionDateSubmission(
        { ...section, acceptWorkOutsideSectionDates: true },
        false,
        submittedAt,
      ),
    ).toBe(false);
    expect(
      shouldFlagOutsideSectionDateSubmission(
        { ...section, acceptWorkOutsideSectionDates: false },
        true,
        submittedAt,
      ),
    ).toBe(true);
    expect(shouldFlagOutsideSectionDateSubmission(section, true, submittedAt))
      .toBe(false);
  });
});
