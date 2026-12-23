import { describe, it, expect } from "vitest";
import {
  BUILT_IN_TIMING_PATTERNS,
  buildAssignmentDates,
  isNotOpenYet,
  opensAfterDue,
  toLocalInputValue,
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

  it("opens work when it is assigned and keeps the exact deadline", () => {
    const dueDate = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
    const dates = buildAssignmentDates({ dueDate, opensAt: "" });

    expect(dates).toEqual({
      dueDate,
      availableUntil: dueDate,
      allowLateCompletion: true,
    });
    expect(getAssignmentWindowState(dates).state).toBe("open");
    expect(isNotOpenYet(dates)).toBe(false);
  });

  it("keeps work closed until its opening date", () => {
    const opensAt = new Date(Date.now() + 60 * 60 * 1000);
    const dates = buildAssignmentDates({
      dueDate: new Date(Date.now() + 2 * 60 * 60 * 1000),
      opensAt,
    });

    expect(dates.availableFrom).toBe(opensAt.toISOString());
    expect(getAssignmentWindowState(dates).state).toBe("locked");
    expect(isNotOpenYet(dates)).toBe(true);
    expect(isNotOpenYet(dates, new Date(opensAt.getTime() + 1))).toBe(false);
  });

  it("spots work that would open after it is due", () => {
    expect(opensAfterDue("2026-09-02T09:00", "2026-09-01T09:00")).toBe(true);
    expect(opensAfterDue("2026-09-01T08:00", "2026-09-01T09:00")).toBe(false);
    expect(opensAfterDue("", "2026-09-01T09:00")).toBe(false);
  });

  it("writes local time for datetime inputs, which read it back unchanged", () => {
    const date = new Date(2026, 8, 1, 23, 59);
    expect(toLocalInputValue(date)).toBe("2026-09-01T23:59");
    expect(new Date(toLocalInputValue(date)).getTime()).toBe(date.getTime());
    expect(toLocalInputValue("")).toBe("");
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
