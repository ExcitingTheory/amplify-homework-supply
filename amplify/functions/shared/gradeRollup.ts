/**
 * Pure rollup logic shared by the gradeRollupStream Lambda (one completed grade
 * at a time) and recomputeGradeAggregation in the section Lambda (rebuild from
 * every stored grade). See gradeRollupStream/handler.ts for what the rollup
 * fields hold and who reads them.
 */
import type { DynamoDBRecord } from "aws-lambda";
import {
  computeAggregatedGrade,
  resolveGradeAggregationMethod,
  type SectionGradeAggregationConfig,
} from "./gradeAggregation";

export interface GradeRecord {
  id: string;
  /** The student's Cognito sub, as the browser knows them. */
  owner: string;
  unitID: string;
  sectionID: string;
  accuracy: number;
  engagedTimeMs: number;
  /** When the grade was finished. Unset for live events, which happened now. */
  completedAt?: string;
}

export interface StudentBest {
  best: number;
  /** Lowest accuracy seen across attempts — needed for the MIN aggregation method. */
  worst: number;
  /** Running sum of every counted attempt's accuracy — exact AVG regardless of attempt count. */
  sum: number;
  attempts: number;
  firstCompletedAt: string;
  /** Sum of engagedTimeMs across every counted attempt — a real time-on-task signal, not a proxy. */
  totalEngagedTimeMs: number;
  /** Bounded window of Grade row ids already counted into `attempts` — makes stream redelivery a no-op instead of double-counting. */
  recentGradeIds: string[];
  /** Bounded window of raw accuracies, aligned with recentGradeIds, used to compute MEDIAN (approximate once attempts exceed the window). */
  recentValues: number[];
  /** "The" grade for this assignment under the section's configured aggregation method (MIN | MAX | AVG | MEDIAN). */
  effective: number;
}

export interface ActivityEntry {
  owner: string;
  unitID: string;
  accuracy: number;
  timestamp: string;
}

export interface ActivityFeed {
  activityByDay?: Record<string, number>;
  recentActivity?: ActivityEntry[];
  recentGradeIds?: string[];
  lastComputedAt?: string;
}

export const RECENT_GRADE_IDS_CAP = 50;
const RECENT_ACTIVITY_CAP = 10;
const ACTIVITY_DAY_WINDOW = 14;

export function parseJsonField(value: unknown): any {
  if (value == null) return null;
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return null;
  }
}

/**
 * Owners are stored as "sub::username", but the API returns only the sub to
 * the browser. The rollups are read there and matched to the roster, so they
 * are keyed by sub.
 */
export function studentKey(owner: string): string {
  return owner.split("::")[0];
}

/** Moves entries keyed by a full stored owner onto the student's sub. */
function rekeyByStudent<T>(map: Record<string, T>): Record<string, T> {
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(map)) {
    const student = studentKey(key);
    if (student === key || !(student in map)) result[student] = value;
  }
  return result;
}

type GradeImage = NonNullable<DynamoDBRecord["dynamodb"]>["NewImage"];

/** The grade in a stream image if it counts: completed, scored and in a section. */
function countedGrade(img: GradeImage): GradeRecord | null {
  if (!img || img.complete?.BOOL !== true) return null;
  const accuracy = img.accuracy?.N != null ? parseFloat(img.accuracy.N) : null;
  const unitID = img.unitID?.S;
  const sectionID = img.sectionID?.S;
  const owner = img.owner?.S;
  const id = img.id?.S;
  if (accuracy == null || !unitID || !sectionID || !owner || !id) return null;
  return {
    id,
    owner: studentKey(owner),
    unitID,
    sectionID,
    accuracy,
    engagedTimeMs: img.engagedTimeMs?.N ? parseFloat(img.engagedTimeMs.N) : 0,
  };
}

/**
 * The grade to count for a stream record, or null. A grade counts once, on the
 * write that makes it complete and scored: later edits to a finished grade
 * (comments, moderation, review status) are not new attempts.
 */
export function newlyCompletedGrade(record: DynamoDBRecord): GradeRecord | null {
  if (record.eventName !== "INSERT" && record.eventName !== "MODIFY") return null;
  const grade = countedGrade(record.dynamodb?.NewImage);
  if (!grade) return null;
  if (record.eventName === "MODIFY" && countedGrade(record.dynamodb?.OldImage)) {
    return null;
  }
  return grade;
}

/** Merge per-student grade records into an existing perStudentBest map, deduping by Grade row id. */
export function mergeStudentBests(
  existingBests: Record<string, StudentBest>,
  studentRecords: Map<string, GradeRecord[]>,
  now: string,
  method: string,
): Record<string, StudentBest> {
  const perStudentBest = rekeyByStudent(existingBests);
  for (const [studentId, gradeRecords] of studentRecords) {
    const existing = perStudentBest[studentId];
    const seen = new Set(existing?.recentGradeIds || []);
    let best = existing?.best;
    let worst = existing?.worst;
    let sum = existing?.sum || 0;
    let attempts = existing?.attempts || 0;
    let firstCompletedAt = existing?.firstCompletedAt;
    let totalEngagedTimeMs = existing?.totalEngagedTimeMs || 0;
    const recentGradeIds = [...(existing?.recentGradeIds || [])];
    const recentValues = [...(existing?.recentValues || [])];

    for (const g of gradeRecords) {
      if (seen.has(g.id)) continue; // Already counted — redelivered batch, not a new attempt.
      seen.add(g.id);
      recentGradeIds.push(g.id);
      recentValues.push(g.accuracy);
      attempts += 1;
      sum += g.accuracy;
      totalEngagedTimeMs += g.engagedTimeMs || 0;
      if (best === undefined || g.accuracy > best) best = g.accuracy;
      if (worst === undefined || g.accuracy < worst) worst = g.accuracy;
      if (!firstCompletedAt) firstCompletedAt = g.completedAt || now;
    }

    const boundedValues = recentValues.slice(-RECENT_GRADE_IDS_CAP);
    perStudentBest[studentId] = {
      best: best ?? 0,
      worst: worst ?? 0,
      sum,
      attempts,
      firstCompletedAt: firstCompletedAt || now,
      totalEngagedTimeMs,
      recentGradeIds: recentGradeIds.slice(-RECENT_GRADE_IDS_CAP),
      recentValues: boundedValues,
      effective: computeAggregatedGrade(method, boundedValues) ?? best ?? 0,
    };
  }
  return perStudentBest;
}

export function buildGradeSummary(
  perStudentBest: Record<string, StudentBest>,
  now: string,
) {
  return {
    perStudentBest,
    submittedCount: Object.keys(perStudentBest).length,
    lastComputedAt: now,
  };
}

/** Anonymous aggregate over perStudentBest.effective values — no studentId keys, safe for Learners to read. */
export function computeClassStats(
  perStudentBest: Record<string, StudentBest>,
): { avg: number; min: number; max: number; count: number } | null {
  const effectives = Object.values(perStudentBest).map((s) => s.effective);
  if (effectives.length === 0) return null;
  return {
    avg: effectives.reduce((sum, v) => sum + v, 0) / effectives.length,
    min: Math.min(...effectives),
    max: Math.max(...effectives),
    count: effectives.length,
  };
}

/** Merge grade records into Section.studentProgress, deduping by Grade row id. */
export function mergeStudentProgress(
  existingProgress: Record<string, any>,
  sectionRecords: GradeRecord[],
  config: SectionGradeAggregationConfig,
  now: string,
): Record<string, any> {
  const studentProgress = rekeyByStudent(existingProgress);
  for (const r of sectionRecords) {
    const student = studentProgress[r.owner] || {
      perUnitStats: {},
      perUnitEffective: {},
      recentGradeIds: [],
    };
    // Back-compat: older rollup payloads only had perUnitBest — upgrade in place.
    if (!student.perUnitStats) student.perUnitStats = {};
    if (!student.perUnitEffective) student.perUnitEffective = {};
    const completedAt = r.completedAt || now;
    if (!(student.recentGradeIds || []).includes(r.id)) {
      student.recentGradeIds = [
        ...(student.recentGradeIds || []),
        r.id,
      ].slice(-RECENT_GRADE_IDS_CAP);
      const stats = student.perUnitStats[r.unitID] || {
        best: r.accuracy,
        worst: r.accuracy,
        sum: 0,
        attempts: 0,
        recentValues: [],
      };
      stats.best = Math.max(stats.best, r.accuracy);
      stats.worst = Math.min(stats.worst, r.accuracy);
      stats.sum += r.accuracy;
      stats.attempts += 1;
      stats.recentValues = [...(stats.recentValues || []), r.accuracy].slice(
        -RECENT_GRADE_IDS_CAP,
      );
      student.perUnitStats[r.unitID] = stats;
      student.perUnitEffective[r.unitID] =
        computeAggregatedGrade(
          resolveGradeAggregationMethod(config, r.unitID),
          stats.recentValues,
        ) ?? stats.best;
      if (!student.lastActive || completedAt > student.lastActive) {
        student.lastActive = completedAt;
      }
    }
    const effectives = Object.values(student.perUnitEffective) as number[];
    student.averageGrade =
      effectives.length > 0
        ? effectives.reduce((sum, v) => sum + v, 0) / effectives.length
        : 0;
    student.unitsCompleted = effectives.length;
    studentProgress[r.owner] = student;
  }
  return studentProgress;
}

/** Merge grade records into a section-wide activity feed, deduping by Grade row id. */
export function mergeActivityFeed(
  activityFeed: ActivityFeed,
  sectionRecords: GradeRecord[],
  now: string,
): Required<ActivityFeed> {
  const seen = new Set(activityFeed.recentGradeIds || []);
  const activityByDay = { ...(activityFeed.activityByDay || {}) };
  const recentActivity = (activityFeed.recentActivity || []).map((entry) => ({
    ...entry,
    owner: studentKey(entry.owner),
  }));
  const recentGradeIds = [...(activityFeed.recentGradeIds || [])];

  for (const r of sectionRecords) {
    if (seen.has(r.id)) continue; // Already counted — redelivered batch, not a new event.
    seen.add(r.id);
    recentGradeIds.push(r.id);
    const timestamp = r.completedAt || now;
    const day = timestamp.slice(0, 10); // YYYY-MM-DD
    activityByDay[day] = (activityByDay[day] || 0) + 1;
    recentActivity.push({
      owner: r.owner,
      unitID: r.unitID,
      accuracy: r.accuracy,
      timestamp,
    });
  }

  // Prune day buckets outside the trailing window instead of letting the map grow forever.
  const cutoff = new Date(now).getTime() - ACTIVITY_DAY_WINDOW * 86400000;
  const prunedActivityByDay: Record<string, number> = {};
  for (const [date, count] of Object.entries(activityByDay)) {
    if (new Date(date).getTime() >= cutoff) prunedActivityByDay[date] = count;
  }

  return {
    activityByDay: prunedActivityByDay,
    recentActivity: recentActivity.slice(-RECENT_ACTIVITY_CAP),
    recentGradeIds: recentGradeIds.slice(-RECENT_GRADE_IDS_CAP),
    lastComputedAt: now,
  };
}

/** Grade rows from the API as records to count, oldest first. */
export function gradeRecordsFromRows(rows: any[], sectionID: string): GradeRecord[] {
  return rows
    .filter(
      (g) =>
        g?.id &&
        g.owner &&
        g.unitID &&
        g.complete === true &&
        g.accuracy != null &&
        g._deleted !== true,
    )
    .map((g) => ({
      id: g.id,
      owner: studentKey(g.owner),
      unitID: g.unitID,
      sectionID,
      accuracy: Number(g.accuracy),
      engagedTimeMs: Number(g.engagedTimeMs) || 0,
      completedAt: g.updatedAt || g.createdAt || undefined,
    }))
    .sort((a, b) => (a.completedAt || "").localeCompare(b.completedAt || ""));
}

/** Records grouped by student. */
export function groupByStudent(records: GradeRecord[]): Map<string, GradeRecord[]> {
  const grouped = new Map<string, GradeRecord[]>();
  for (const r of records) {
    grouped.set(r.owner, [...(grouped.get(r.owner) || []), r]);
  }
  return grouped;
}

/**
 * The assignment row that holds a unit's rollup. Enrolling a student adds their
 * own row for each assigned unit, so a unit can have many; the summary is kept
 * on one of them: the row that already has it, else the first by id.
 */
export function pickRollupAssignment<
  T extends { id: string; gradeSummary?: unknown },
>(rows: Array<T | null | undefined>): T | null {
  const valid = rows
    .filter((row): row is T => row?.id != null)
    .sort((a, b) => a.id.localeCompare(b.id));
  return valid.find((row) => row.gradeSummary != null) ?? valid[0] ?? null;
}
