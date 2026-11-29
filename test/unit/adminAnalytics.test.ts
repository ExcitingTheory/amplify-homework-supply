import { describe, expect, it } from "vitest";
import {
  periodTrend,
  rollupByDate,
  splitPeriods,
  utcDateRange,
  type DailyAnalytics,
} from "../../app/[locale]/admin/analytics/analyticsRollup";
import { detectMetricAnomalies } from "../../app/[locale]/admin/analytics/analyticsInsights";
import { buildDemoAnalytics } from "../../amplify/seed/demoAnalytics";

const NOW = new Date("2026-11-29T17:00:00Z");

function day(date: string, overrides: Partial<DailyAnalytics> = {}): DailyAnalytics {
  return {
    date,
    dailyActiveUsers: 10,
    totalPageViews: 100,
    totalSessions: 20,
    avgSessionDurationMs: 60_000,
    totalEngagedTimeMs: 1_000,
    gradesSubmitted: 5,
    avgAccuracy: 80,
    workbooksStarted: 6,
    workbooksCompleted: 5,
    studentChatMessagesSent: 3,
    instructorChatMessagesSent: 1,
    documentsAnalyzed: 1,
    ...overrides,
  };
}

describe("rollupByDate", () => {
  it("merges the aggregator's per-batch rows into one row per day", () => {
    const days = rollupByDate([
      { id: "seed", date: "2026-11-28", dailyActiveUsers: 6, totalSessions: 8, totalPageViews: 53, gradesSubmitted: 6, avgAccuracy: 70, avgSessionDurationMs: 300_000 },
      { id: "batch-1", date: "2026-11-28", dailyActiveUsers: 2, totalSessions: 14, totalPageViews: 16, gradesSubmitted: 0 },
      { id: "batch-2", date: "2026-11-28", dailyActiveUsers: 1, totalSessions: 3, totalPageViews: 3, gradesSubmitted: 2, avgAccuracy: 100 },
      { id: "other-day", date: "2026-11-27", dailyActiveUsers: 24, totalSessions: 38, totalPageViews: 255 },
    ]);

    expect(days.map((d) => d.date)).toEqual(["2026-11-27", "2026-11-28"]);
    const merged = days[1];
    // Distinct counts keep the largest batch; they can't be summed across batches.
    expect(merged.dailyActiveUsers).toBe(6);
    expect(merged.totalSessions).toBe(14);
    // Additive counts are summed.
    expect(merged.totalPageViews).toBe(72);
    expect(merged.gradesSubmitted).toBe(8);
    // Accuracy is weighted by grades: (70*6 + 100*2) / 8.
    expect(merged.avgAccuracy).toBe(77.5);
    expect(merged.avgSessionDurationMs).toBe(300_000);
  });

  it("skips rows without a date", () => {
    expect(rollupByDate([{ id: "x", date: "" }])).toEqual([]);
  });
});

describe("periods and trends", () => {
  it("builds UTC date ranges ending today or earlier", () => {
    expect(utcDateRange(3, 0, NOW)).toEqual(["2026-11-27", "2026-11-28", "2026-11-29"]);
    expect(utcDateRange(3, 3, NOW)).toEqual(["2026-11-24", "2026-11-25", "2026-11-26"]);
  });

  it("splits days into the selected range and the one before it", () => {
    const days = utcDateRange(14, 0, NOW).map((date) => day(date));
    const { current, previous } = splitPeriods(days, 7, NOW);
    expect(current.map((d) => d.date)).toEqual(utcDateRange(7, 0, NOW));
    expect(previous.map((d) => d.date)).toEqual(utcDateRange(7, 7, NOW));
  });

  it("compares the daily average with the previous period", () => {
    const previous = [day("a", { dailyActiveUsers: 10 }), day("b", { dailyActiveUsers: 10 })];
    const current = [day("c", { dailyActiveUsers: 12 }), day("d", { dailyActiveUsers: 12 })];
    expect(periodTrend(current, previous, (d) => d.dailyActiveUsers)).toEqual({ direction: "up", changePct: 20 });
    expect(periodTrend(previous, current, (d) => d.dailyActiveUsers)).toEqual({ direction: "down", changePct: -17 });
    expect(periodTrend(current, current, (d) => d.dailyActiveUsers)).toEqual({ direction: "flat", changePct: 0 });
  });

  it("shows no trend without a previous period or when a metric never applies", () => {
    const current = [day("c")];
    expect(periodTrend(current, [], (d) => d.dailyActiveUsers)).toBeUndefined();
    expect(periodTrend(current, current, () => null)).toBeUndefined();
  });
});

describe("detectMetricAnomalies", () => {
  const series = (values: number[], end = NOW) =>
    values.map((value, i) => ({
      date: new Date(end.getTime() - (values.length - 1 - i) * 86_400_000).toISOString().slice(0, 10),
      value,
    }));

  it("doesn't flag steady growth", () => {
    const growing = Array.from({ length: 90 }, (_, i) => Math.round(20 * Math.exp(0.01 * i)));
    expect(detectMetricAnomalies("dau", "DAU", series(growing))).toEqual([]);
  });

  it("doesn't flag a normal weekly rhythm over a long range", () => {
    const points = series(Array.from({ length: 28 }, () => 0)).map((p) => {
      const weekday = new Date(`${p.date}T00:00:00Z`).getUTCDay();
      return { ...p, value: weekday === 0 || weekday === 6 ? 12 : 30 };
    });
    expect(detectMetricAnomalies("dau", "DAU", points)).toEqual([]);
  });

  it("flags a sharp drop and reports the expected value", () => {
    const values = [40, 42, 41, 43, 10, 44, 45];
    const [anomaly, ...rest] = detectMetricAnomalies("dau", "DAU", series(values));
    expect(rest).toEqual([]);
    expect(anomaly.value).toBe(10);
    expect(anomaly.direction).toBe("below");
    expect(anomaly.mean).toBeGreaterThan(30);
  });

  it("ignores statistically odd but tiny wobbles", () => {
    const values = [80, 80.1, 80, 80.1, 81, 80, 80.1];
    expect(detectMetricAnomalies("acc", "Accuracy", series(values))).toEqual([]);
  });
});

describe("buildDemoAnalytics", () => {
  const rows = buildDemoAnalytics(["section-a", "section-b"], NOW);
  const platform = rollupByDate(rows.filter((r) => r.scope === "platform").map((r, i) => ({ ...r, id: String(i) })));

  it("covers 180 days back to 365 days ahead for the platform and each section", () => {
    expect(rows).toHaveLength((180 + 365 + 1) * 3);
    expect(platform[0].date).toBe("2026-06-02");
    expect(platform[platform.length - 1].date).toBe("2027-11-29");
    expect(rows.filter((r) => r.sectionId === "section-a")).toHaveLength(546);
  });

  it("is deterministic for a run date", () => {
    expect(buildDemoAnalytics(["section-a", "section-b"], NOW)).toEqual(rows);
  });

  it("is up on the previous period for every range, today and in the months ahead", () => {
    for (const offset of [0, 30, 120, 240]) {
      const asOf = new Date(NOW.getTime() + offset * 86_400_000);
      for (const range of [7, 14, 30, 90]) {
        const { current, previous } = splitPeriods(platform, range, asOf);
        for (const extract of [
          (d: DailyAnalytics) => d.dailyActiveUsers,
          (d: DailyAnalytics) => d.totalPageViews,
          (d: DailyAnalytics) => d.gradesSubmitted,
        ]) {
          expect(periodTrend(current, previous, extract)?.direction).toBe("up");
        }
      }
    }
  });

  it("doesn't trip the anomaly alert on the default 7-day view", () => {
    const { current } = splitPeriods(platform, 7, NOW);
    for (const extract of [
      (d: DailyAnalytics) => d.dailyActiveUsers,
      (d: DailyAnalytics) => d.totalSessions,
      (d: DailyAnalytics) => d.gradesSubmitted,
      (d: DailyAnalytics) => d.avgAccuracy ?? 0,
    ]) {
      const points = current.map((d) => ({ date: d.date, value: extract(d) }));
      expect(detectMetricAnomalies("m", "m", points)).toEqual([]);
    }
  });
});
