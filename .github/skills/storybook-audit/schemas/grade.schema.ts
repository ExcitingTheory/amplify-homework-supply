/**
 * @fileoverview Zod schemas for Grade/Assignment mock data
 * 
 * Validates Grade.data structure for workbook submissions.
 * 
 * @module schemas/grade
 */

import { z } from 'zod';

/**
 * Individual block grade data
 * Keyed by block ID in Grade.data JSON object
 */
export const blockGradeSchema = z.object({
  complete: z.boolean(),
  accuracy: z.number().min(0).max(100),
  userAnswer: z.any().optional(), // Can be string, array, object depending on block type
  feedback: z.string().optional(),
  attempts: z.number().min(0).optional(),
  lastAttemptAt: z.string().datetime().optional(),
});

/**
 * Grade.data structure (parsed from JSON string)
 * Object keyed by block IDs
 * 
 * @example
 * {
 *   "block-id-1": { complete: true, accuracy: 85, userAnswer: "..." },
 *   "block-id-2": { complete: false, accuracy: 0 }
 * }
 */
export const gradeDataSchema = z.record(z.string(), blockGradeSchema);

/**
 * Grade model fields used by the Storybook fixtures.
 */
export const gradeSchema = z.object({
  id: z.string(),
  unitID: z.string(),
  owner: z.string().nullable().optional(),
  identityId: z.string().nullable().optional(),
  instructor: z.string().nullable().optional(),
  unitVersion: z.number().int().nullable().optional(),
  data: z.string().nullable().optional(),
  feedback: z.string().nullable().optional(),
  files: z.array(z.string().nullable()).nullable().optional(),
  percentComplete: z.number().min(0).max(100).nullable().optional(),
  accuracy: z.number().min(0).max(100).nullable().optional(),
  complete: z.boolean().nullable().optional(),
  timerStarted: z.boolean().nullable().optional(),
  outsideSectionDateRange: z.boolean().nullable().optional(),
  engagedTimeMs: z.number().int().nullable().optional(),
  reviewRoomId: z.string().nullable().optional(),
  aiReviewSummary: z.string().nullable().optional(),
  nailedItCount: z.number().int().nullable().optional(),
  peerReviewGroup: z.string().nullable().optional(),
  practiceSessionID: z.string().nullable().optional(),
  attempt: z.number().int().nullable().optional(),
  reviewedAt: z.string().datetime().nullable().optional(),
  reviewedBy: z.string().nullable().optional(),
  sectionID: z.string().nullable().optional(),
  instructorGroup: z.string().nullable().optional(),
  moderation: z.object({
    status: z.string().nullable().optional(),
    flags: z.string().nullable().optional(),
    checkedAt: z.string().datetime().nullable().optional(),
  }).strict().nullable().optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
  _version: z.number().optional(),
  _deleted: z.boolean().optional(),
  _lastChangedAt: z.number().optional(),
}).strict();

/**
 * Array of grades
 */
export const gradesSchema = z.array(gradeSchema);

/**
 * Assignment model
 */
export const assignmentSchema = z.object({
  id: z.string(),
  sectionID: z.string(),
  unitID: z.string(),
  dueDate: z.string().datetime().optional(),
  availableFrom: z.string().datetime().optional(),
  availableUntil: z.string().datetime().optional(),
  published: z.boolean(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
  _version: z.number().optional(),
  _deleted: z.boolean().optional(),
  _lastChangedAt: z.number().optional(),
});

export type Grade = z.infer<typeof gradeSchema>;
export type GradeData = z.infer<typeof gradeDataSchema>;
export type BlockGrade = z.infer<typeof blockGradeSchema>;
export type Assignment = z.infer<typeof assignmentSchema>;
