/**
 * Pure helpers for the Admin Analytics dashboard: trend series shaping and
 * statistical anomaly detection (z-score of each day's distance from its
 * trend and weekday pattern).
 */

export interface TrendPoint {
  date: string;
  value: number;
}

export interface MetricSeries {
  key: string;
  label: string;
  points: TrendPoint[];
}

export interface Anomaly {
  metricKey: string;
  metricLabel: string;
  date: string;
  value: number;
  mean: number;
  stdDev: number;
  direction: "above" | "below";
  severity: "warning" | "error";
}

const Z_SCORE_WARNING = 2;
const Z_SCORE_ERROR = 3;
// A day also has to be at least this far from its expected value (as a share
// of it) to count: day-to-day rounding on small counts is statistically
// "significant" in a long range without being worth anyone's attention.
const MIN_RELATIVE_DEVIATION = 0.15;
// Fewer points than this makes mean/stdDev too noisy to flag outliers reliably.
const MIN_POINTS_FOR_DETECTION = 5;

function meanOf(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function stdDevOf(values: number[], mean: number): number {
  const variance =
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

// Below this many points a weekday can't be told apart from noise, so the
// day-of-week adjustment only applies to longer ranges (3+ of each weekday).
const MIN_POINTS_FOR_WEEKDAY_ADJUSTMENT = 21;

/** Least-squares line through values against their index. */
function linearFit(values: number[]): (index: number) => number {
  const count = values.length;
  const meanX = (count - 1) / 2;
  const meanY = meanOf(values);
  let covariance = 0;
  let varianceX = 0;
  for (let i = 0; i < count; i++) {
    covariance += (i - meanX) * (values[i] - meanY);
    varianceX += (i - meanX) ** 2;
  }
  const slope = varianceX ? covariance / varianceX : 0;
  return (index) => meanY + slope * (index - meanX);
}

/**
 * Flags days that sit far from what the series' own pattern predicts, so a
 * steadily growing (or shrinking) metric and a normal quiet weekend aren't
 * reported as unusual.
 *
 * The expected value for each day comes from a trend line (fitted on a log
 * scale when every value is positive, since usage grows by percentages)
 * plus, for ranges of three weeks or more, that weekday's typical offset
 * from the line. A day is flagged when its distance from the expectation is
 * more than Z_SCORE_WARNING standard deviations of those distances. `mean`
 * on an anomaly is the expected value for that day. Returns [] when there
 * isn't enough data or the series matches its pattern exactly. Days less
 * than MIN_RELATIVE_DEVIATION away from their expected value are never flagged.
 */
export function detectMetricAnomalies(
  metricKey: string,
  metricLabel: string,
  points: TrendPoint[],
): Anomaly[] {
  if (points.length < MIN_POINTS_FOR_DETECTION) return [];
  const values = points.map((p) => p.value);
  const logScale = values.every((v) => v > 0);
  const scaled = logScale ? values.map(Math.log) : values;
  const line = linearFit(scaled);
  const residuals = scaled.map((v, i) => v - line(i));

  const weekdayOffset = new Array<number>(7).fill(0);
  let fittedWeekdays = 0;
  if (points.length >= MIN_POINTS_FOR_WEEKDAY_ADJUSTMENT) {
    const sums = new Array<number>(7).fill(0);
    const counts = new Array<number>(7).fill(0);
    points.forEach((p, i) => {
      const weekday = new Date(`${p.date}T00:00:00Z`).getUTCDay();
      if (Number.isNaN(weekday)) return;
      sums[weekday] += residuals[i];
      counts[weekday]++;
    });
    for (let d = 0; d < 7; d++) {
      if (counts[d] > 1) {
        weekdayOffset[d] = sums[d] / counts[d];
        fittedWeekdays++;
      }
    }
  }
  const offsetFor = (p: TrendPoint) => {
    const weekday = new Date(`${p.date}T00:00:00Z`).getUTCDay();
    return Number.isNaN(weekday) ? 0 : weekdayOffset[weekday];
  };

  const deviations = residuals.map((r, i) => r - offsetFor(points[i]));
  // Fitting a weekday pattern soaks up some of the spread, so measure it with
  // the degrees of freedom that are left (line + weekday offsets).
  const fitted = fittedWeekdays ? 1 + fittedWeekdays : 0;
  const stdDev = fitted
    ? Math.sqrt(
        deviations.reduce((sum, d) => sum + d * d, 0) /
          Math.max(1, deviations.length - fitted),
      )
    : stdDevOf(deviations, 0);
  if (stdDev < 1e-9) return [];

  const anomalies: Anomaly[] = [];
  points.forEach((p, i) => {
    const z = deviations[i] / stdDev;
    const absZ = Math.abs(z);
    if (absZ < Z_SCORE_WARNING) return;
    const expectedScaled = line(i) + offsetFor(p);
    const expected = logScale ? Math.exp(expectedScaled) : expectedScaled;
    const relative = Math.abs(p.value - expected) / Math.max(Math.abs(expected), 1);
    if (relative < MIN_RELATIVE_DEVIATION) return;
    anomalies.push({
      metricKey,
      metricLabel,
      date: p.date,
      value: p.value,
      mean: expected,
      stdDev,
      direction: z > 0 ? "above" : "below",
      severity: absZ >= Z_SCORE_ERROR ? "error" : "warning",
    });
  });
  return anomalies;
}

/** Runs anomaly detection across multiple metric series, newest first. */
export function detectAnomaliesAcrossMetrics(
  metricSeries: MetricSeries[],
): Anomaly[] {
  return metricSeries
    .flatMap(({ key, label, points }) =>
      detectMetricAnomalies(key, label, points),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
}
