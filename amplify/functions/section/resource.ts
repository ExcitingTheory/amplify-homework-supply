import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * Section Lambda function resource
 * 
 * Handles:
 * - Create/update/delete sections (classes)
 * - Assign students to sections
 * - Generate join codes
 * - List students in section
 * - gradeAction: every student write to Grade and GradeResponse
 * 
 * Authorization: ADMINS (full), INSTRUCTORS (own sections), LEARNERS (none)
 * Cognito Operations: manageGroupMembership, listUsersInGroup, listGroupsForUser, getGroup, listGroups, getUser, listUsers
 */
export const sectionHandler = defineFunction({
  timeoutSeconds: 60,
  memoryMB: 256,
  resourceGroupName: 'data', // Place with data resolvers to avoid cross-stack cycles
  environment: {
    // Shared with the Next server, which signs grading verdicts with it
    // (src/utils/gradingSignature.ts).
    GRADING_SIGNING_SECRET: secret('GRADING_SIGNING_SECRET'),
  },
});
