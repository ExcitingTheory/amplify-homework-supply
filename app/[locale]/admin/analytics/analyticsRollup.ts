/**
 * Pure helpers that turn raw AnalyticsSummary rows into one row per day and
 * compare a date range with the period before it.
 *
 * The aggregator Lambda writes a new AnalyticsSummary row for every Kinesis
 * batch, so a single day can hold many rows (and seeded backends add one more
 * per day). Everything on the analytics page reads the rolled-up days.
 */

export interface AnalyticsSummaryRecord {
  id: string;
  date: string;
  scope?: string | null;
  sectionId?: string | null;
  dailyActiveUsers?: number | null;
  totalPageViews?: number | null;
  totalSessions?: number | null;
  avgSessionDurationMs?: number | null;
  totalEngagedTimeMs?: number | null;
  avgEngagedTimeMs?: number | null;
  gradesSubmitted?: number | null;
  avgAccuracy?: number | null;
  workbooksStarted?: number | null;
  workbooksCompleted?: number | null;
  studentChatMessagesSent?: number | null;
  instructorChatMessagesSent?: number | null;
  documentsAnalyzed?: number | null;
}

export interface DailyAnalytics {
  date: string;
  dailyActiveUsers: number;
  totalPageViews: number;
  totalSessions: number;
  avgSessionDurationMs: number | null;
  totalEngagedTimeMs: number;
  gradesSubmitted: number;
  avgAccuracy: number | null;
  workbooksStarted: number;
  workbooksCompleted: number;
  studentChatMessagesSent: number;
  instructorChatMessagesSent: number;
  documentsAnalyzed: number;
}

export interface TrendInfo {
  direction: "up" | "down" | "flat";
  changePct: number;
}

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Collapses rows to one per date, sorted by date.
 *
 * Additive counts (page views, grades, engaged time, messages...) are summed.
 * Distinct counts (active users, sessions) can't be summed across batch rows
 * without counting someone once per batch they were active in, so a day keeps
 * its largest row value, which is a lower bound. Averages are weighted: session
 * length by sessions, accuracy by grades.
 */
export function rollupByDate(records: AnalyticsSummaryRecord[]): DailyAnalytics[] {
  const byDate = new Map<string, AnalyticsSummaryRecord[]>();
  for (const record of records) {
    if (!record?.date) continue;
    const list = byDate.get(record.date);
    if (list) list.push(record);
    else byDate.set(record.date, [record]);
  }

  const days: DailyAnalytics[] = [];
  for (const [date, rows] of byDate) {
    let sessionWeight = 0;
    let sessionDurationSum = 0;
    let accuracyWeight = 0;
    let accuracySum = 0;
    const day: DailyAnalytics = {
      date,
      dailyActiveUsers: 0,
      totalPageViews: 0,
      totalSessions: 0,
      avgSessionDurationMs: null,
      totalEngagedTimeMs: 0,
      gradesSubmitted: 0,
      avgAccuracy: null,
      workbooksStarted: 0,
      workbooksCompleted: 0,
      studentChatMessagesSent: 0,
      instructorChatMessagesSent: 0,
      documentsAnalyzed: 0,
    };
    for (const row of rows) {
      day.dailyActiveUsers = Math.max(day.dailyActiveUsers, n(row.dailyActiveUsers));
      day.totalSessions = Math.max(day.totalSessions, n(row.totalSessions));
      day.totalPageViews += n(row.totalPageViews);
      day.totalEngagedTimeMs += n(row.totalEngagedTimeMs);
      day.gradesSubmitted += n(row.gradesSubmitted);
      day.workbooksStarted += n(row.workbooksStarted);
      day.workbooksCompleted += n(row.workbooksCompleted);
      day.studentChatMessagesSent += n(row.studentChatMessagesSent);
      day.instructorChatMessagesSent += n(row.instructorChatMessagesSent);
      day.documentsAnalyzed += n(row.documentsAnalyzed);
      if (row.avgSessionDurationMs != null) {
        const weight = Math.max(1, n(row.totalSessions));
        sessionWeight += weight;
        sessionDurationSum += row.avgSessionDurationMs * weight;
      }
      if (row.avgAccuracy != null) {
        const weight = Math.max(1, n(row.gradesSubmitted));
        accuracyWeight += weight;
        accuracySum += row.avgAccuracy * weight;
      }
    }
    if (sessionWeight) day.avgSessionDurationMs = Math.round(sessionDurationSum / sessionWeight);
    if (accuracyWeight) day.avgAccuracy = Math.round((accuracySum / accuracyWeight) * 10) / 10;
    days.push(day);
  }

  return days.sort((a, b) => a.date.localeCompare(b.date));
}

/** YYYY-MM-DD (UTC) for each of `days` days ending `endOffsetDays` before today, oldest first. */
export function utcDateRange(days: number, endOffsetDays = 0, now: Date = new Date()): string[] {
  const dates: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - endOffsetDays - i),
    );
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

/** Splits rolled-up days into the selected range and the equal-length range before it. */
export function splitPeriods(
  days: DailyAnalytics[],
  rangeDays: number,
  now: Date = new Date(),
): { current: DailyAnalytics[]; previous: DailyAnalytics[] } {
  const current = utcDateRange(rangeDays, 0, now);
  const previous = utcDateRange(rangeDays, rangeDays, now);
  const inRange = (dates: string[]) => {
    const first = dates[0];
    const last = dates[dates.length - 1];
    return days.filter((d) => d.date >= first && d.date <= last);
  };
  return { current: inRange(current), previous: inRange(previous) };
}

/**
 * Compares the daily average of a metric in the selected range with the
 * previous range of the same length. Comparing like with like keeps the
 * weekday mix identical, so weekends don't read as a drop. Days where the
 * metric doesn't apply (extract returns null) are skipped.
 */
export function periodTrend(
  current: DailyAnalytics[],
  previous: DailyAnalytics[],
  extract: (d: DailyAnalytics) => number | null,
): TrendInfo | undefined {
  const average = (list: DailyAnalytics[]) => {
    const values = list.map(extract).filter((v): v is number => v != null && Number.isFinite(v));
    return values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
  };
  const now = average(current);
  const before = average(previous);
  if (now == null || before == null) return undefined;
  if (now === 0 && before === 0) return undefined;
  const changePct = before === 0 ? 100 : Math.round(((now - before) / before) * 100);
  // Small fluctuations (< 3%) read as flat rather than noisy up/down churn.
  const direction = Math.abs(changePct) < 3 ? "flat" : changePct > 0 ? "up" : "down";
  return { direction, changePct };
}
