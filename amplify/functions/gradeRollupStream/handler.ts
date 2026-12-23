/**
 * Grade Rollup Stream Handler
 *
 * Processes DynamoDB Stream INSERT and MODIFY events from the Grade table and
 * maintains three Lambda-only-writable rollup fields. A grade row is created
 * unfinished when the student starts and completed by a later update, so the
 * event that matters is almost always a MODIFY; each grade counts once, when
 * it first becomes complete and scored (see ../shared/gradeRollup):
 *
 *  - Assignment.gradeSummary  — { perStudentBest, submittedCount, lastComputedAt }
 *    Recomputed from perStudentBest (bounded by roster size), never by
 *    re-reading every Grade attempt for the unit.
 *  - Assignment.classStats    — { avg, min, max, count }, derived from the same
 *    perStudentBest.best values but with no studentId keys — the one slice of
 *    the rollup safe for the assigned student (Learners group) to read directly.
 *  - Section.studentProgress  — { [studentId]: { perUnitBest, averageGrade,
 *    unitsCompleted, lastActive } }
 *    Recomputed from perUnitBest (bounded by units assigned in the section).
 *  - Section.activityFeed     — { activityByDay, recentActivity, recentGradeIds,
 *    lastComputedAt }, bounded to a trailing day/entry window — backs the
 *    instructor dashboard's recent-activity and weekly-participation views
 *    without scanning every Grade row in the section.
 *
 * All fields are plain JSON strings (this codebase's convention for a.json()
 * fields — see Section.gradeOverrides/accommodations for the same pattern).
 *
 * Hardening:
 *  - `_version` is a plain app-convention field, not an AppSync/DataStore
 *    conflict-detection field — nothing stops two concurrent invocations
 *    (different stream shards touching the same Assignment/Section) from
 *    racing. Every write below uses the generated `condition` argument
 *    (`_version: { eq }`) and retries with a fresh re-read on mismatch.
 *  - DynamoDB Streams + Lambda is at-least-once: a redelivered batch must not
 *    double-count. Each Grade row's own `id` is tracked (bounded window) so
 *    replays are no-ops rather than inflating `attempts`.
 *  - Only permanently-unresolvable cases (no Assignment/Section row yet) are
 *    swallowed; everything else is rethrown so Lambda's built-in retry / the
 *    event source's DLQ destination can see it, instead of silently dropping
 *    a transient failure.
 */

import type { DynamoDBStreamHandler } from "aws-lambda";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import {
  MAX_RETRY_ATTEMPTS,
  sleep,
  backoffMs,
  isConditionalCheckFailure,
  versionGuard,
} from "../shared/concurrency";
import {
  resolveGradeAggregationMethod,
  type SectionGradeAggregationConfig,
} from "../shared/gradeAggregation";
import {
  buildGradeSummary,
  computeClassStats,
  mergeActivityFeed,
  mergeStudentBests,
  mergeStudentProgress,
  newlyCompletedGrade,
  parseJsonField,
  pickRollupAssignment,
  type GradeRecord,
} from "../shared/gradeRollup";

const GET_ASSIGNMENT = /* GraphQL */ `
  query GetAssignment($id: ID!) {
    getAssignment(id: $id) {
      id
      gradeSummary
      classStats
      lateStatus
      _version
    }
  }
`;

// Lightweight — only the fields needed to resolve the configured grade-aggregation
// method, cached per sectionID so a batch touching multiple units in the same
// section doesn't re-fetch it once per unit.
const GET_SECTION_GRADE_CONFIG = /* GraphQL */ `
  query GetSectionGradeConfig($id: ID!) {
    getSection(id: $id) {
      id
      gradeAggregationMethod
      gradeAggregationOverrides {
        unitID
        method
      }
    }
  }
`;

const LIST_ASSIGNMENTS_BY_SECTION_AND_UNIT = /* GraphQL */ `
  query ListAssignmentsBySectionAndUnit(
    $sectionID: ID!
    $unitID: ID!
    $nextToken: String
  ) {
    listAssignments(
      filter: { sectionID: { eq: $sectionID }, unitID: { eq: $unitID } }
      limit: 1000
      nextToken: $nextToken
    ) {
      items {
        id
        gradeSummary
        classStats
        lateStatus
        _version
      }
      nextToken
    }
  }
`;

const UPDATE_ASSIGNMENT = /* GraphQL */ `
  mutation UpdateAssignment(
    $input: UpdateAssignmentInput!
    $condition: ModelAssignmentConditionInput
  ) {
    updateAssignment(input: $input, condition: $condition) {
      id
      _version
    }
  }
`;

const GET_SECTION = /* GraphQL */ `
  query GetSection($id: ID!) {
    getSection(id: $id) {
      id
      studentProgress
      activityFeed
      gradeAggregationMethod
      gradeAggregationOverrides {
        unitID
        method
      }
      _version
    }
  }
`;

const UPDATE_SECTION = /* GraphQL */ `
  mutation UpdateSection(
    $input: UpdateSectionInput!
    $condition: ModelSectionConditionInput
  ) {
    updateSection(input: $input, condition: $condition) {
      id
      _version
    }
  }
`;

// ============================================================================
// Client Setup — IAM, same pattern as leaderboardStream/handler.ts
// ============================================================================

let client: any = null;

function getClient(): any {
  if (!client) {
    Amplify.configure(
      {
        API: {
          GraphQL: {
            endpoint: process.env.API_ENDPOINT!,
            defaultAuthMode: "iam",
            region: process.env.AWS_REGION!,
          },
        },
      },
      {
        Auth: {
          credentialsProvider: {
            getCredentialsAndIdentityId: async () => ({
              credentials: await fromNodeProviderChain()(),
            }),
            clearCredentialsAndIdentityId: () => {},
          },
        },
      },
    );
    client = generateClient({ authMode: "iam" });
  }
  return client;
}

// ============================================================================
// Stream Handler
// ============================================================================

export const handler: DynamoDBStreamHandler = async (event) => {
  const gqlClient = getClient();

  const records: GradeRecord[] = [];
  for (const rec of event.Records) {
    const grade = newlyCompletedGrade(rec);
    if (grade) records.push(grade);
  }
  if (records.length === 0) return;

  // Group per (section, unit) assignment, then per student, keeping every grade
  // record (not just the best) so attempt-counting can dedupe by Grade row id.
  const byAssignment = new Map<string, Map<string, GradeRecord[]>>();
  const sectionsTouched = new Set<string>();
  for (const r of records) {
    const key = `${r.sectionID}|${r.unitID}`;
    const studentRecords =
      byAssignment.get(key) || new Map<string, GradeRecord[]>();
    const list = studentRecords.get(r.owner) || [];
    list.push(r);
    studentRecords.set(r.owner, list);
    byAssignment.set(key, studentRecords);
    sectionsTouched.add(r.sectionID);
  }

  // --- 1. Assignment.gradeSummary — per unit, bounded by roster size, not attempts ---
  // Cache each distinct section's grade-aggregation config for this batch so a
  // batch touching multiple units in the same section fetches it only once.
  const sectionGradeConfigCache = new Map<
    string,
    SectionGradeAggregationConfig
  >();
  // Assignments flagged lateStatus DROPPED by the instructor — their grades are
  // excluded from both this pass and the Section.studentProgress pass below.
  const droppedAssignmentKeys = new Set<string>();
  async function getSectionGradeConfig(
    sectionID: string,
  ): Promise<SectionGradeAggregationConfig> {
    const cached = sectionGradeConfigCache.get(sectionID);
    if (cached) return cached;
    const { data } = await gqlClient.graphql({
      query: GET_SECTION_GRADE_CONFIG,
      variables: { id: sectionID },
    });
    const config: SectionGradeAggregationConfig = data?.getSection || {};
    sectionGradeConfigCache.set(sectionID, config);
    return config;
  }

  for (const [key, studentRecords] of byAssignment) {
    const [sectionID, unitID] = key.split("|");
    try {
      const sectionGradeConfig = await getSectionGradeConfig(sectionID);
      const method = resolveGradeAggregationMethod(sectionGradeConfig, unitID);
      // The filter applies after each page is read, so an early page can be
      // empty while the assignment sits on a later one.
      const rows: any[] = [];
      let nextToken: string | null = null;
      do {
        const { data: listData }: any = await gqlClient.graphql({
          query: LIST_ASSIGNMENTS_BY_SECTION_AND_UNIT,
          variables: { sectionID, unitID, nextToken },
        });
        rows.push(...(listData?.listAssignments?.items || []));
        nextToken = listData?.listAssignments?.nextToken ?? null;
      } while (nextToken);
      const found = pickRollupAssignment(rows);
      if (!found) continue; // No Assignment row for this (section, unit) yet — permanent for this event, not retryable.

      const assignmentId = found.id;
      let current = found;
      if (current.lateStatus === "DROPPED") {
        droppedAssignmentKeys.add(key);
        continue; // Dropped late work — excluded from grade averages/curves/completion.
      }
      for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt++) {
        if (attempt > 0) {
          const { data } = await gqlClient.graphql({
            query: GET_ASSIGNMENT,
            variables: { id: assignmentId },
          });
          current = data?.getAssignment;
          if (!current) break; // Assignment was deleted concurrently — nothing left to roll up into.
        }

        const now = new Date().toISOString();
        const summary = parseJsonField(current.gradeSummary) || {};
        const perStudentBest = mergeStudentBests(
          summary.perStudentBest || {},
          studentRecords,
          now,
          method,
        );
        const { nextVersion, condition } = versionGuard(current._version);

        try {
          await gqlClient.graphql({
            query: UPDATE_ASSIGNMENT,
            variables: {
              input: {
                id: assignmentId,
                gradeSummary: JSON.stringify(
                  buildGradeSummary(perStudentBest, now),
                ),
                classStats: JSON.stringify(computeClassStats(perStudentBest)),
                _version: nextVersion,
              },
              condition,
            },
          });
          break; // Success.
        } catch (err) {
          if (
            isConditionalCheckFailure(err) &&
            attempt < MAX_RETRY_ATTEMPTS - 1
          ) {
            await sleep(backoffMs(attempt));
            continue; // Re-read and retry with fresh data.
          }
          throw err; // Exhausted retries or a non-conflict error — surface it.
        }
      }
    } catch (err) {
      console.error("[gradeRollupStream] Assignment rollup failed:", key, err);
      throw err; // Transient/unexpected — let Lambda retry the batch / route to the DLQ.
    }
  }

  // --- 2. Section.studentProgress — per student, bounded by units assigned in the section ---
  for (const sectionID of sectionsTouched) {
    const sectionRecords = records.filter(
      (r) =>
        r.sectionID === sectionID &&
        !droppedAssignmentKeys.has(`${r.sectionID}|${r.unitID}`),
    );
    if (sectionRecords.length === 0) continue; // Every touched assignment in this section was dropped.
    try {
      let current: any;
      for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt++) {
        const { data } = await gqlClient.graphql({
          query: GET_SECTION,
          variables: { id: sectionID },
        });
        current = data?.getSection;
        if (!current) break; // No Section row — permanent for this event.

        const now = new Date().toISOString();
        const studentProgress = mergeStudentProgress(
          parseJsonField(current.studentProgress) || {},
          sectionRecords,
          current,
          now,
        );
        const activityFeed = mergeActivityFeed(
          parseJsonField(current.activityFeed) || {},
          sectionRecords,
          now,
        );
        const { nextVersion, condition } = versionGuard(current._version);

        try {
          await gqlClient.graphql({
            query: UPDATE_SECTION,
            variables: {
              input: {
                id: sectionID,
                studentProgress: JSON.stringify(studentProgress),
                activityFeed: JSON.stringify(activityFeed),
                _version: nextVersion,
              },
              condition,
            },
          });
          break; // Success.
        } catch (err) {
          if (
            isConditionalCheckFailure(err) &&
            attempt < MAX_RETRY_ATTEMPTS - 1
          ) {
            await sleep(backoffMs(attempt));
            continue; // Re-read and retry with fresh data.
          }
          throw err;
        }
      }
    } catch (err) {
      console.error(
        "[gradeRollupStream] Section rollup failed:",
        sectionID,
        err,
      );
      throw err;
    }
  }
};
