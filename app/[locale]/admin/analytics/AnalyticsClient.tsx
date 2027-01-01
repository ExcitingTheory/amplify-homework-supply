"use client";
import * as React from "react";
import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Grid from "@mui/material/Grid";
import Typography from "@mui/material/Typography";
import Skeleton from "@mui/material/Skeleton";
import Alert from "@mui/material/Alert";
import AlertTitle from "@mui/material/AlertTitle";
import PeopleIcon from "@mui/icons-material/People";
import VisibilityIcon from "@mui/icons-material/Visibility";
import DevicesIcon from "@mui/icons-material/Devices";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import TimerIcon from "@mui/icons-material/Timer";
import HourglassBottomIcon from "@mui/icons-material/HourglassBottom";
import PlayCircleOutlineIcon from "@mui/icons-material/PlayCircleOutline";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import AssignmentTurnedInIcon from "@mui/icons-material/AssignmentTurnedIn";
import GradeIcon from "@mui/icons-material/Grade";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutline";
import DescriptionIcon from "@mui/icons-material/Description";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import RemoveIcon from "@mui/icons-material/Remove";
import AdminRouteGuard from "../_components/AdminRouteGuard";
import AdminSelect from "../_components/AdminSelect";
import AdminSectionSelect, {
  ALL_SECTIONS_ID,
} from "../_components/AdminSectionSelect";
import { getAmplifyClient } from "@/utils/amplifyClient";
import { TrendChart } from "./TrendChart";
import {
  detectAnomaliesAcrossMetrics,
  type Anomaly,
  type TrendPoint,
} from "./analyticsInsights";
import {
  periodTrend,
  rollupByDate,
  splitPeriods,
  utcDateRange,
  type AnalyticsSummaryRecord,
  type DailyAnalytics,
  type TrendInfo,
} from "./analyticsRollup";

// ============================================================================
// Data
// ============================================================================

/**
 * Loads every AnalyticsSummary row for one scope between two dates through
 * the byScope (scope + date) index, following nextToken until the end so a
 * busy range isn't cut off at the first page.
 */
async function fetchScopeRange(
  scope: "platform" | "section",
  start: string,
  end: string,
  sectionId?: string,
): Promise<AnalyticsSummaryRecord[]> {
  const model = (getAmplifyClient().models as any).AnalyticsSummary;
  const items: AnalyticsSummaryRecord[] = [];
  let nextToken: string | null | undefined;
  do {
    const response = await model.listAnalyticsSummaryByScopeAndDate(
      { scope, date: { between: [start, end] } },
      {
        filter: sectionId ? { sectionId: { eq: sectionId } } : undefined,
        limit: 1000,
        nextToken,
      },
    );
    for (const item of response?.data || []) if (item) items.push(item);
    nextToken = response?.nextToken;
  } while (nextToken);
  return items;
}

// ============================================================================
// Utility
// ============================================================================

function formatDuration(ms: number | null | undefined): string {
  if (!ms) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m ${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function TrendIndicator({
  trend,
  comparedTo,
}: {
  trend: TrendInfo;
  comparedTo?: string;
}) {
  const Icon =
    trend.direction === "up"
      ? ArrowUpwardIcon
      : trend.direction === "down"
        ? ArrowDownwardIcon
        : RemoveIcon;
  const color =
    trend.direction === "up"
      ? "success.main"
      : trend.direction === "down"
        ? "error.main"
        : "text.secondary";
  const label =
    trend.direction === "flat"
      ? `About the same as ${comparedTo ?? "the previous period"}`
      : `${trend.direction === "up" ? "Up" : "Down"} ${Math.abs(trend.changePct)}% from ${comparedTo ?? "the previous period"}`;
  return (
    <Box
      role="img"
      aria-label={label}
      title={label}
      data-testid="analytics-trend"
      data-direction={trend.direction}
      sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, color }}
    >
      <Icon sx={{ fontSize: "0.9rem" }} />
      <Typography variant="caption" sx={{ fontWeight: 700, color: "inherit" }}>
        {Math.abs(trend.changePct)}%
      </Typography>
    </Box>
  );
}

// ============================================================================
// Stat Card Component
// ============================================================================

function StatCard({
  title,
  value,
  subtitle,
  loading,
  icon,
  trend,
  comparedTo,
}: {
  title: string;
  value: string | number;
  subtitle?: string;
  loading?: boolean;
  icon?: React.ReactNode;
  trend?: TrendInfo;
  comparedTo?: string;
}) {
  return (
    <Card
      variant="outlined"
      sx={{ height: "100%" }}
      data-testid="analytics-stat-card"
    >
      <CardContent>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 1,
          }}
        >
          <Typography variant="caption" color="text.secondary" gutterBottom>
            {title}
          </Typography>
          {icon && (
            <Box sx={{ color: "text.disabled", display: "flex" }}>{icon}</Box>
          )}
        </Box>
        {loading ? (
          <Skeleton variant="text" width="60%" height={40} />
        ) : (
          <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
            <Typography variant="h4" component="div">
              {value}
            </Typography>
            {trend && <TrendIndicator trend={trend} comparedTo={comparedTo} />}
          </Box>
        )}
        {subtitle && (
          <Typography variant="body2" color="text.secondary">
            {subtitle}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

const DATE_RANGE_OPTIONS = [
  { value: 7, label: "Last 7 days" },
  { value: 14, label: "Last 14 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
];

// ============================================================================
// Main Analytics Dashboard
// ============================================================================

function AnalyticsDashboard() {
  // One rolled-up row per day for the selected range and for the equal-length
  // range before it (used only for the trend arrows).
  const [summaries, setSummaries] = React.useState<DailyAnalytics[]>([]);
  const [previousSummaries, setPreviousSummaries] = React.useState<
    DailyAnalytics[]
  >([]);
  const [loading, setLoading] = React.useState(true);
  const [dateRange, setDateRange] = React.useState(7);
  const [selectedSection, setSelectedSection] =
    React.useState<string>(ALL_SECTIONS_ID);
  const comparedTo = `the previous ${dateRange} days`;

  React.useEffect(() => {
    let cancelled = false;
    async function fetchSummaries() {
      setLoading(true);
      try {
        // The selected range plus the same number of days before it.
        const dates = utcDateRange(dateRange * 2);
        const records =
          selectedSection === ALL_SECTIONS_ID
            ? await fetchScopeRange(
                "platform",
                dates[0],
                dates[dates.length - 1],
              )
            : await fetchScopeRange(
                "section",
                dates[0],
                dates[dates.length - 1],
                selectedSection,
              );
        const { current, previous } = splitPeriods(
          rollupByDate(records),
          dateRange,
        );
        if (!cancelled) {
          setSummaries(current);
          setPreviousSummaries(previous);
        }
      } catch (err) {
        console.warn("[Analytics] Failed to fetch summaries:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchSummaries();
    return () => {
      cancelled = true;
    };
  }, [dateRange, selectedSection]);

  // Aggregate stats across the date range
  const totals = React.useMemo(() => {
    if (summaries.length === 0)
      return {
        dau: 0,
        pageViews: 0,
        sessions: 0,
        avgSession: 0,
        engagedTime: 0,
        avgEngaged: 0,
        grades: 0,
        avgAccuracy: 0,
        started: 0,
        completed: 0,
        chatMessages: 0,
        documents: 0,
      };

    const sum = summaries.reduce(
      (acc, s) => ({
        dau: acc.dau + (s.dailyActiveUsers || 0),
        pageViews: acc.pageViews + (s.totalPageViews || 0),
        sessions: acc.sessions + (s.totalSessions || 0),
        sessionDuration:
          acc.sessionDuration +
          (s.avgSessionDurationMs || 0) * (s.totalSessions || 1),
        engagedTime: acc.engagedTime + (s.totalEngagedTimeMs || 0),
        grades: acc.grades + (s.gradesSubmitted || 0),
        accuracySum:
          acc.accuracySum + (s.avgAccuracy || 0) * (s.gradesSubmitted || 0),
        started: acc.started + (s.workbooksStarted || 0),
        completed: acc.completed + (s.workbooksCompleted || 0),
        chatMessages:
          acc.chatMessages +
          (s.studentChatMessagesSent || 0) +
          (s.instructorChatMessagesSent || 0),
        documents: acc.documents + (s.documentsAnalyzed || 0),
      }),
      {
        dau: 0,
        pageViews: 0,
        sessions: 0,
        sessionDuration: 0,
        engagedTime: 0,
        grades: 0,
        accuracySum: 0,
        started: 0,
        completed: 0,
        chatMessages: 0,
        documents: 0,
      },
    );

    const days = summaries.length || 1;
    return {
      dau: Math.round(sum.dau / days),
      pageViews: sum.pageViews,
      sessions: sum.sessions,
      avgSession: sum.sessions
        ? Math.round(sum.sessionDuration / sum.sessions)
        : 0,
      engagedTime: sum.engagedTime,
      avgEngaged: sum.grades ? Math.round(sum.engagedTime / sum.grades) : 0,
      grades: sum.grades,
      avgAccuracy: sum.grades
        ? Math.round((sum.accuracySum / sum.grades) * 10) / 10
        : 0,
      started: sum.started,
      completed: sum.completed,
      chatMessages: sum.chatMessages,
      documents: sum.documents,
    };
  }, [summaries]);

  // Each stat card's daily average vs the previous period of the same length
  const statTrends = React.useMemo(() => {
    const trend = (extract: (s: DailyAnalytics) => number | null) =>
      periodTrend(summaries, previousSummaries, extract);
    return {
      dau: trend((s) => s.dailyActiveUsers),
      pageViews: trend((s) => s.totalPageViews),
      sessions: trend((s) => s.totalSessions),
      avgSession: trend((s) => s.avgSessionDurationMs),
      engagedTime: trend((s) => s.totalEngagedTimeMs),
      avgEngaged: trend((s) =>
        s.gradesSubmitted ? s.totalEngagedTimeMs / s.gradesSubmitted : null,
      ),
      started: trend((s) => s.workbooksStarted),
      completed: trend((s) => s.workbooksCompleted),
      grades: trend((s) => s.gradesSubmitted),
      avgAccuracy: trend((s) => s.avgAccuracy),
      chatMessages: trend(
        (s) => s.studentChatMessagesSent + s.instructorChatMessagesSent,
      ),
      documents: trend((s) => s.documentsAnalyzed),
    };
  }, [summaries, previousSummaries]);

  // Per-day trend series for the chart cards
  const trendSeries = React.useMemo(() => {
    const toPoints = (extract: (s: DailyAnalytics) => number): TrendPoint[] =>
      summaries.map((s) => ({ date: s.date, value: extract(s) }));
    return {
      dailyActiveUsers: toPoints((s) => s.dailyActiveUsers || 0),
      totalSessions: toPoints((s) => s.totalSessions || 0),
      gradesSubmitted: toPoints((s) => s.gradesSubmitted || 0),
      avgAccuracy: toPoints((s) => s.avgAccuracy || 0),
    };
  }, [summaries]);

  // Statistical anomalies (z-score vs. the range's own mean) across trend metrics
  const anomalies: Anomaly[] = React.useMemo(
    () =>
      detectAnomaliesAcrossMetrics([
        {
          key: "dailyActiveUsers",
          label: "Daily Active Users",
          points: trendSeries.dailyActiveUsers,
        },
        {
          key: "totalSessions",
          label: "Total Sessions",
          points: trendSeries.totalSessions,
        },
        {
          key: "gradesSubmitted",
          label: "Grades Submitted",
          points: trendSeries.gradesSubmitted,
        },
        {
          key: "avgAccuracy",
          label: "Avg Accuracy",
          points: trendSeries.avgAccuracy,
        },
      ]),
    [trendSeries],
  );

  const anomalyDatesByMetric = React.useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const a of anomalies) {
      if (!map[a.metricKey]) map[a.metricKey] = new Set();
      map[a.metricKey].add(a.date);
    }
    return map;
  }, [anomalies]);

  const formatMetricValue = React.useCallback(
    (metricKey: string, value: number) =>
      metricKey === "avgAccuracy"
        ? `${Math.round(value)}%`
        : Math.round(value).toLocaleString(),
    [],
  );

  const countFormatter = React.useCallback(
    (v: number) => Math.round(v).toLocaleString(),
    [],
  );
  const percentFormatter = React.useCallback(
    (v: number) => `${Math.round(v)}%`,
    [],
  );

  return (
    <Box
      data-tour="analytics-page"
      sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1200, mx: "auto", minWidth: 0 }}
    >
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          mb: 3,
          flexWrap: "wrap",
          gap: 2,
        }}
      >
        <Box>
          <Typography variant="h4">Platform Analytics</Typography>
          <Typography variant="body2" color="text.secondary">
            Arrows compare each figure with {comparedTo}.
          </Typography>
        </Box>
        <Box
          sx={{
            display: "flex",
            gap: 2,
            width: { xs: "100%", sm: "auto" },
            flexWrap: "wrap",
            minWidth: 0,
          }}
        >
          <AdminSectionSelect
            value={selectedSection}
            onChange={setSelectedSection}
            minWidth={0}
          />
          <AdminSelect
            label="Date Range"
            value={dateRange}
            options={DATE_RANGE_OPTIONS}
            onChange={setDateRange}
            minWidth={170}
          />
        </Box>
      </Box>

      {!loading && anomalies.length > 0 && (
        <Alert
          severity={
            anomalies.some((a) => a.severity === "error") ? "error" : "warning"
          }
          sx={{ mb: 3 }}
          data-testid="analytics-anomaly-alert"
        >
          <AlertTitle>Unusual activity detected</AlertTitle>
          <Box component="ul" sx={{ m: 0, pl: 2 }}>
            {anomalies.slice(0, 5).map((a) => (
              <li key={`${a.metricKey}-${a.date}`}>
                <Typography variant="body2">
                  {a.metricLabel} was unusually {a.direction} on {a.date}:{" "}
                  {formatMetricValue(a.metricKey, a.value)} (typical ~
                  {formatMetricValue(a.metricKey, a.mean)})
                </Typography>
              </li>
            ))}
          </Box>
          {anomalies.length > 5 && (
            <Typography variant="caption" color="text.secondary">
              +{anomalies.length - 5} more
            </Typography>
          )}
        </Alert>
      )}

      {/* User Activity */}
      <Typography variant="h6" sx={{ mb: 2 }}>
        User Activity
      </Typography>
      <Grid container spacing={2} sx={{ mb: 4 }}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Avg Daily Active Users"
            value={totals.dau}
            loading={loading}
            icon={<PeopleIcon fontSize="small" />}
            trend={statTrends.dau}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Total Page Views"
            value={totals.pageViews.toLocaleString()}
            loading={loading}
            icon={<VisibilityIcon fontSize="small" />}
            trend={statTrends.pageViews}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Total Sessions"
            value={totals.sessions.toLocaleString()}
            loading={loading}
            icon={<DevicesIcon fontSize="small" />}
            trend={statTrends.sessions}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Avg Session Duration"
            value={formatDuration(totals.avgSession)}
            loading={loading}
            icon={<AccessTimeIcon fontSize="small" />}
            trend={statTrends.avgSession}
            comparedTo={comparedTo}
          />
        </Grid>
      </Grid>

      {/* Engagement */}
      <Typography variant="h6" sx={{ mb: 2 }}>
        Engagement
      </Typography>
      <Grid container spacing={2} sx={{ mb: 4 }}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Total Engaged Time"
            value={formatDuration(totals.engagedTime)}
            loading={loading}
            icon={<TimerIcon fontSize="small" />}
            trend={statTrends.engagedTime}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Avg Engaged Time / Grade"
            value={formatDuration(totals.avgEngaged)}
            loading={loading}
            icon={<HourglassBottomIcon fontSize="small" />}
            trend={statTrends.avgEngaged}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Workbooks Started"
            value={totals.started}
            loading={loading}
            icon={<PlayCircleOutlineIcon fontSize="small" />}
            trend={statTrends.started}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Workbooks Completed"
            value={totals.completed}
            subtitle={
              totals.started
                ? `${Math.round((totals.completed / totals.started) * 100)}% completion rate`
                : undefined
            }
            loading={loading}
            icon={<CheckCircleIcon fontSize="small" />}
            trend={statTrends.completed}
            comparedTo={comparedTo}
          />
        </Grid>
      </Grid>

      {/* Academic Performance */}
      <Typography variant="h6" sx={{ mb: 2 }}>
        Academic Performance
      </Typography>
      <Grid container spacing={2} sx={{ mb: 4 }}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Grades Submitted"
            value={totals.grades}
            loading={loading}
            icon={<AssignmentTurnedInIcon fontSize="small" />}
            trend={statTrends.grades}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Avg Accuracy"
            value={totals.avgAccuracy ? `${totals.avgAccuracy}%` : "—"}
            loading={loading}
            icon={<GradeIcon fontSize="small" />}
            trend={statTrends.avgAccuracy}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Chat Messages"
            value={totals.chatMessages}
            loading={loading}
            icon={<ChatBubbleOutlineIcon fontSize="small" />}
            trend={statTrends.chatMessages}
            comparedTo={comparedTo}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <StatCard
            title="Documents Analyzed"
            value={totals.documents}
            loading={loading}
            icon={<DescriptionIcon fontSize="small" />}
            trend={statTrends.documents}
            comparedTo={comparedTo}
          />
        </Grid>
      </Grid>

      {/* Trends */}
      <Typography variant="h6" sx={{ mb: 2 }}>
        Trends
      </Typography>
      <Grid container spacing={2} sx={{ mb: 4 }}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TrendChart
            title="Daily Active Users"
            points={trendSeries.dailyActiveUsers}
            formatValue={countFormatter}
            anomalyDates={anomalyDatesByMetric.dailyActiveUsers}
            loading={loading}
            color="#1976d2"
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TrendChart
            title="Total Sessions"
            points={trendSeries.totalSessions}
            formatValue={countFormatter}
            anomalyDates={anomalyDatesByMetric.totalSessions}
            loading={loading}
            color="#7b1fa2"
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TrendChart
            title="Grades Submitted"
            points={trendSeries.gradesSubmitted}
            formatValue={countFormatter}
            anomalyDates={anomalyDatesByMetric.gradesSubmitted}
            loading={loading}
            color="#2e7d32"
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TrendChart
            title="Avg Accuracy"
            points={trendSeries.avgAccuracy}
            formatValue={percentFormatter}
            anomalyDates={anomalyDatesByMetric.avgAccuracy}
            loading={loading}
            color="#ed6c02"
          />
        </Grid>
      </Grid>

      {/* Daily breakdown table */}
      {!loading && summaries.length > 0 && (
        <>
          <Typography variant="h6" sx={{ mb: 2 }}>
            Daily Breakdown
          </Typography>
          <Card variant="outlined">
            <Box sx={{ overflowX: "auto" }}>
              <table
                data-testid="analytics-daily-table"
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "0.875rem",
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid #e0e0e0",
                      textAlign: "left",
                    }}
                  >
                    <th style={{ padding: "12px 16px" }}>Date</th>
                    <th style={{ padding: "12px 16px" }}>DAU</th>
                    <th style={{ padding: "12px 16px" }}>Page Views</th>
                    <th style={{ padding: "12px 16px" }}>Grades</th>
                    <th style={{ padding: "12px 16px" }}>Avg Accuracy</th>
                    <th style={{ padding: "12px 16px" }}>Engaged Time</th>
                  </tr>
                </thead>
                <tbody>
                  {summaries.map((s) => (
                    <tr
                      key={s.date}
                      style={{ borderBottom: "1px solid #f0f0f0" }}
                    >
                      <td style={{ padding: "8px 16px" }}>{s.date}</td>
                      <td style={{ padding: "8px 16px" }}>
                        {s.dailyActiveUsers}
                      </td>
                      <td style={{ padding: "8px 16px" }}>
                        {s.totalPageViews}
                      </td>
                      <td style={{ padding: "8px 16px" }}>
                        {s.gradesSubmitted}
                      </td>
                      <td style={{ padding: "8px 16px" }}>
                        {s.avgAccuracy != null
                          ? `${Math.round(s.avgAccuracy)}%`
                          : "—"}
                      </td>
                      <td style={{ padding: "8px 16px" }}>
                        {formatDuration(s.totalEngagedTimeMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Box>
          </Card>
        </>
      )}

      {!loading && summaries.length === 0 && (
        <Card variant="outlined">
          <CardContent>
            <Typography color="text.secondary" align="center">
              No analytics data yet. Data populates daily once the platform is
              active.
            </Typography>
          </CardContent>
        </Card>
      )}
    </Box>
  );
}

// ============================================================================
// Page wrapper with auth
// ============================================================================

export default function AnalyticsPage() {
  return (
    <AdminRouteGuard access="staff">
      <AnalyticsDashboard />
    </AdminRouteGuard>
  );
}
