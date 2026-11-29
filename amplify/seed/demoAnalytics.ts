/**
 * Sample AnalyticsSummary rows for seeded sandboxes and the public demo.
 *
 * The series grows about 0.7% a day, so any date range on the admin analytics
 * page is up on the range before it. Days follow a school-week rhythm (quiet
 * weekends) with a little noise. The numbers are deterministic for a given
 * run date: noise is keyed by date, so the same date always gets the same
 * values, and re-running updates rows instead of reshuffling them.
 *
 * Rows run DAYS_AFTER days past the run date so a demo keeps showing current
 * data without a scheduled job. The analytics page never shows dates after
 * today. Re-run the seed (or scripts/seed/demo-analytics.mts) before the
 * series runs out.
 */

export const DEMO_ANALYTICS_DAYS_BEFORE = 180;
export const DEMO_ANALYTICS_DAYS_AFTER = 365;

/** Daily active users on the run date (a weekday at 1.0). */
const BASE_DAILY_ACTIVE_USERS = 28;
/** Compound daily growth: about +6% week on week, +27% month on month. */
const DAILY_GROWTH = 0.008;
/** Relative spread of the day-to-day noise on each metric. */
const NOISE = 0.025;
/** Spread of the per-user ratios (sessions, views, grades...) around their typical value. */
const RATIO_NOISE = 0.01;
/** Activity by UTC weekday, Sunday first. */
const WEEKDAY_FACTOR = [0.88, 1.0, 1.03, 1.02, 0.99, 0.94, 0.86];
/** Share of platform activity in each section, in seed order. */
const SECTION_SHARES = [0.56, 0.38, 0.3, 0.24];

export interface DemoAnalyticsRow {
  date: string;
  scope: "platform" | "section";
  scopeId: string;
  sectionId?: string;
  dailyActiveUsers: number;
  totalPageViews: number;
  totalSessions: number;
  avgSessionDurationMs: number;
  totalEngagedTimeMs: number;
  avgEngagedTimeMs: number;
  gradesSubmitted: number;
  avgAccuracy: number;
  workbooksStarted: number;
  workbooksCompleted: number;
  studentChatMessagesSent: number;
  instructorChatMessagesSent: number;
  documentsAnalyzed: number;
  /** JSON string, as the AnalyticsSummary `topPages` field expects. */
  topPages: string;
}

/** Stable value in [-1, 1] for a key (FNV-1a hash). */
function jitter(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) / 0xffffffff) * 2 - 1;
}

const noisy = (value: number, key: string, spread = NOISE) =>
  value * (1 + spread * jitter(key));

function utcDate(runDate: Date, offsetDays: number): Date {
  return new Date(
    Date.UTC(runDate.getUTCFullYear(), runDate.getUTCMonth(), runDate.getUTCDate() + offsetDays),
  );
}

function buildRow(
  date: Date,
  offsetDays: number,
  scope: "platform" | "section",
  scopeId: string,
  share: number,
): DemoAnalyticsRow {
  const day = date.toISOString().slice(0, 10);
  const key = (metric: string) => `${day}:${scopeId}:${metric}`;
  const level = BASE_DAILY_ACTIVE_USERS * Math.exp(DAILY_GROWTH * offsetDays);
  const weekday = WEEKDAY_FACTOR[date.getUTCDay()];

  // One activity swing per day drives every count, the way a busy day is busy
  // across the board; per-user ratios only wobble a little on top of it.
  const activity = noisy(level * weekday * share, key("activity"));
  const dailyActiveUsers = Math.max(1, Math.round(activity));
  const totalSessions = Math.max(dailyActiveUsers, Math.round(activity * noisy(1.9, key("sessions"), RATIO_NOISE)));
  const totalPageViews = Math.round(totalSessions * noisy(6.2, key("views"), RATIO_NOISE));
  // Sessions get a little longer and accuracy a little better over time.
  const avgSessionDurationMs = Math.round(noisy((7.5 + 0.004 * offsetDays) * 60_000, key("session")));
  const gradesSubmitted = Math.round(activity * noisy(0.72, key("grades"), RATIO_NOISE));
  const avgAccuracy =
    Math.round(Math.min(96, Math.max(60, 81 + 0.03 * offsetDays + 1.2 * jitter(key("accuracy")))) * 10) / 10;
  const workbooksStarted = Math.max(gradesSubmitted, Math.round(gradesSubmitted * noisy(1.25, key("started"), RATIO_NOISE)));
  const completionRate = Math.min(0.95, 0.78 + 0.0004 * offsetDays + 0.02 * jitter(key("completed")));
  const workbooksCompleted = Math.min(workbooksStarted, Math.round(workbooksStarted * completionRate));
  const avgEngagedTimeMs = Math.round(noisy(4.6 * 60_000, key("engaged")));

  return {
    date: day,
    scope,
    scopeId,
    ...(scope === "section" ? { sectionId: scopeId } : {}),
    dailyActiveUsers,
    totalPageViews,
    totalSessions,
    avgSessionDurationMs,
    totalEngagedTimeMs: avgEngagedTimeMs * gradesSubmitted,
    avgEngagedTimeMs,
    gradesSubmitted,
    avgAccuracy,
    workbooksStarted,
    workbooksCompleted,
    studentChatMessagesSent: Math.round(activity * noisy(0.9, key("chat"), RATIO_NOISE)),
    instructorChatMessagesSent: Math.round(activity * noisy(0.18, key("ichat"), RATIO_NOISE)),
    documentsAnalyzed: Math.round(activity * noisy(0.35, key("docs"), RATIO_NOISE)),
    topPages: JSON.stringify(
      scope === "platform"
        ? [
            { path: "/workbook", views: Math.round(totalPageViews * 0.34) },
            { path: "/", views: Math.round(totalPageViews * 0.22) },
            { path: "/skills", views: Math.round(totalPageViews * 0.12) },
            { path: "/section", views: Math.round(totalPageViews * 0.09) },
          ]
        : [
            { path: "/workbook", views: Math.round(totalPageViews * 0.4) },
            { path: `/section/${scopeId}`, views: Math.round(totalPageViews * 0.18) },
          ],
    ),
  };
}

/**
 * Platform rows plus one row per section for every date from DAYS_BEFORE
 * days before `runDate` to DAYS_AFTER days after it, oldest first.
 */
export function buildDemoAnalytics(
  sectionIds: string[],
  runDate: Date = new Date(),
  daysBefore = DEMO_ANALYTICS_DAYS_BEFORE,
  daysAfter = DEMO_ANALYTICS_DAYS_AFTER,
): DemoAnalyticsRow[] {
  const rows: DemoAnalyticsRow[] = [];
  for (let offset = -daysBefore; offset <= daysAfter; offset++) {
    const date = utcDate(runDate, offset);
    rows.push(buildRow(date, offset, "platform", "all", 1));
    sectionIds.forEach((sectionId, index) => {
      const share = SECTION_SHARES[index] ?? SECTION_SHARES[SECTION_SHARES.length - 1];
      rows.push(buildRow(date, offset, "section", sectionId, share));
    });
  }
  return rows;
}
