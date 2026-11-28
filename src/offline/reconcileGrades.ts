/**
 * Deferred Grading Reconciliation
 *
 * When a student completes work offline then reconnects, the queued answers
 * are graded by the server (gradeSync.ts). This module uploads the cached
 * block display state that goes with them.
 */

import { getCachedGrade, cacheGrade } from "./OfflineDataStore";
import { syncGradeWithConflictResolution } from "./conflictResolution";

// ── Types ─────────────────────────────────────────────────────────────────────

interface BlockData {
  complete?: boolean;
  accuracy?: number;
  userAnswer?: string;
  prompt?: string;
  expectedAnswer?: string;
  gradedOffline?: boolean;
  offlineScore?: number;
  reconciledFromOffline?: boolean;
  [key: string]: unknown;
}

export interface ReconciliationResult {
  gradeId: string;
  blocksReconciled: number;
  blocksChanged: number;
  flaggedForReview: boolean;
}

// ── Implementation ────────────────────────────────────────────────────────────

/**
 * Uploads a grade's locally cached block state after an offline session.
 *
 * Answers graded on the device are queued with the raw answer and graded
 * again by the server when the queue syncs (gradeSync.ts); only the server's
 * verdicts are stored. This step only uploads display state, so it re-grades
 * nothing itself and changes no scores.
 *
 * @param client — unused; kept for existing callers
 * @param gradeId — the grade to upload
 * @param cloudGrader — unused; kept for existing callers
 */
export async function reconcileOfflineGrades(
  client: unknown,
  gradeId: string,
  cloudGrader?: unknown,
): Promise<ReconciliationResult> {
  void cloudGrader;
  const localGrade = await getCachedGrade(gradeId);
  if (!localGrade) {
    throw new Error(`Grade ${gradeId} not found in offline store`);
  }
  const gradeData: Record<string, BlockData> = JSON.parse(localGrade.data);
  const offlineBlocks = Object.values(gradeData).filter((block) => block?.gradedOffline);
  const syncResult = await syncGradeWithConflictResolution(
    client as any,
    gradeId,
    gradeData,
    localGrade.version,
  );
  await cacheGrade({ ...localGrade, synced: 1 });
  return {
    gradeId,
    blocksReconciled: offlineBlocks.length,
    blocksChanged: 0,
    flaggedForReview: syncResult.requiresReview,
  };
}
