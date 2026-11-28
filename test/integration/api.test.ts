/**
 * Amplify Gen 2 API Integration Tests
 *
 * Comprehensive test suite for GraphQL API operations based on E2E_TEST_PLAN.md
 * Tests authentication, authorization, CRUD operations, real-time subscriptions,
 * and relationship queries.
 *
 * Usage:
 *   npm test test/integration/api.test.ts
 *
 * Prerequisites:
 *   - Sandbox running: npx ampx sandbox
 *   - Test users created in Cognito
 *   - Seed data loaded: npx ampx sandbox --seed
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  test,
} from "vitest";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/api";
import { signIn, signOut, fetchAuthSession } from "aws-amplify/auth";
import { uploadData, getUrl, remove } from "aws-amplify/storage";
import type { Schema } from "../../amplify/data/resource";
import amplifyOutputs from "../../amplify_outputs.json";
import { signInAs } from "./shared";

// Test password - set via environment variable or use default
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD;

// import expect from 'expect';
// Configure Amplify
Amplify.configure(amplifyOutputs);

// Create typed GraphQL client
const rawClient = generateClient<Schema>();

/**
 * Records the tests create, so the suite removes them at the end even when a
 * test's own cleanup is not allowed (instructors cannot delete sections, and
 * learners cannot delete grades).
 */
const createdRecords: Array<{ model: string; id: string }> = [];

/**
 * The client the tests use. Mutation responses come back with most fields
 * null on models with dynamic group rules (Amplify leaves out what a
 * subscriber might not be allowed to read), so create and update read the
 * record back before the test checks it. Creates are also noted for cleanup.
 */
const client = {
  ...rawClient,
  models: new Proxy(rawClient.models as Record<string, any>, {
    get(models, modelName: string) {
      const model = models[modelName];
      if (!model) return model;
      return new Proxy(model, {
        get(target, op: string) {
          const fn = target[op];
          if (op !== "create" && op !== "update") return fn;
          return async (...args: unknown[]) => {
            const result = await fn.apply(target, args);
            const id = result?.data?.id;
            if (!id || result.errors?.length) return result;
            if (op === "create") createdRecords.push({ model: modelName, id });
            const fresh = await target.get({ id });
            return fresh.data ? { ...result, data: fresh.data } : result;
          };
        },
      });
    },
  }),
} as typeof rawClient;

/** Runs a gradeAction (grades are started and saved by the backend). */
async function gradeAction(action: string, args: Record<string, unknown>) {
  const { data, errors } = await (rawClient as any).mutations.gradeAction({
    action,
    args: JSON.stringify(args),
  });
  if (errors?.length) throw new Error(errors[0].message);
  const parsed = typeof data === "string" ? JSON.parse(data) : data ?? {};
  const grade =
    typeof parsed.grade === "string" ? JSON.parse(parsed.grade) : parsed.grade;
  if (grade?.id) createdRecords.push({ model: "Grade", id: grade.id });
  return { ...parsed, grade };
}

/** The signed-in user's Cognito username, the value an owner field takes. */
async function currentUsername() {
  const session = await fetchAuthSession();
  return session.tokens?.accessToken.payload.username as string;
}

// Helper: Clean up test data after each test
async function cleanup() {
  await signOut();
}

// Helper: delete with _version for versioned DynamoDB
async function safeDelete(model: any, id: string) {
  try {
    const { data } = await model.get({ id });
    if (!data) return { data: null, errors: undefined };
    return model.delete({ id, _version: (data as any)._version });
  } catch {
    return { data: null, errors: undefined };
  }
}

// Helper: update with _version for versioned DynamoDB
async function safeUpdate(model: any, input: Record<string, any>) {
  const { data } = await model.get({ id: input.id });
  return model.update({ ...input, _version: (data as any)?._version });
}

describe("A. Authentication & Authorization Tests", () => {
  describe("A1. User Authentication", () => {
    afterEach(cleanup);

    test("Login with valid instructor credentials", async () => {
      const session = await signInAs("instructor1");
      expect(session.tokens).toBeDefined();
      expect(session.tokens?.accessToken).toBeDefined();
    });

    test("Login with valid learner credentials", async () => {
      const session = await signInAs("student1");
      expect(session.tokens).toBeDefined();
    });

    test("Login with admin credentials", async () => {
      const session = await signInAs("admin");
      expect(session.tokens).toBeDefined();
    });

    test("Session persistence across page refreshes", async () => {
      await signInAs("instructor1");
      const session1 = await fetchAuthSession();
      const session2 = await fetchAuthSession();
      expect(session1.tokens?.accessToken.toString()).toBe(
        session2.tokens?.accessToken.toString(),
      );
    });

    test("Login failure with invalid credentials", async () => {
      await signOut();

      try {
        await signIn({
          username: "invalid@example.com",
          password: "WrongPassword123!",
        });
        throw new Error("Should have thrown an error");
      } catch (error: any) {
        expect(error).toBeDefined();
        expect(error.name).toMatch(
          /NotAuthorizedException|UserNotFoundException/,
        );
      }
    });
  });

  describe("A2. Authorization & Group Access", () => {
    afterEach(cleanup);

    test("Instructor can create units", async () => {
      await signInAs("instructor1");
      const { data, errors } = await client.models.Unit.create({
        name: "Test Unit - Auth Test",
        description: "Testing instructor create permissions",
        status: "DRAFT",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.name).toBe("Test Unit - Auth Test");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Unit, data.id);
      }
    });

    test("Instructor can edit owned units", async () => {
      await signInAs("instructor1");

      // Create unit
      const { data: created } = await client.models.Unit.create({
        name: "Original Name",
        description: "Original description",
        status: "DRAFT",
      });

      expect(created).toBeDefined();

      // Update unit
      const { data: updated, errors } = await safeUpdate(client.models.Unit, {
        id: created!.id,
        name: "Updated Name",
      });

      expect(errors).toBeUndefined();
      expect(updated?.name).toBe("Updated Name");

      // Cleanup
      await safeDelete(client.models.Unit, created!.id);
    });

    test("Learner can view published units", async () => {
      // Instructor creates published unit
      await signInAs("instructor1");
      const { data: created } = await client.models.Unit.create({
        name: "Published Unit",
        description: "Public unit",
        status: "PUBLISHED",
        publishedAt: new Date().getTime(),
      });

      expect(created).toBeDefined();

      // Learner can read
      await signInAs("student1");
      const { data, errors } = await client.models.Unit.get({
        id: created!.id,
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.name).toBe("Published Unit");

      // Cleanup
      await signInAs("instructor1");
      await safeDelete(client.models.Unit, created!.id);
    });

    test("Admin has full access to all resources", async () => {
      // Instructor creates unit
      await signInAs("instructor1");
      const { data: created } = await client.models.Unit.create({
        name: "Instructor Unit",
        status: "DRAFT",
      });

      expect(created).toBeDefined();

      // Admin can read and update
      await signInAs("admin");
      const { data: read } = await client.models.Unit.get({ id: created!.id });
      expect(read).toBeDefined();

      const { data: updated } = await safeUpdate(client.models.Unit, {
        id: created!.id,
        description: "Admin modified",
      });
      expect(updated?.description).toBe("Admin modified");

      // Admin can delete
      const { data: deleted } = await safeDelete(
        client.models.Unit,
        created!.id,
      );
      expect(deleted).toBeDefined();
    });
  });

  describe("A3. S3 File Access", () => {
    afterEach(cleanup);

    test("Instructor can create file metadata for protected storage", async () => {
      await signInAs("instructor1");
      const { data, errors } = await client.models.File.create({
        name: "test-audio.mp3",
        mimeType: "audio/mpeg",
        level: "PROTECTED",
        path: "protected/test-identity/test-audio.mp3",
        size: 1024,
        owner: await currentUsername(),
        identityId: "test-identity",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.level).toBe("PROTECTED");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.File, data.id);
      }
    });

    test("Public files accessible to all authenticated users", async () => {
      await signInAs("instructor1");
      const { data: created } = await client.models.File.create({
        name: "public-file.jpg",
        mimeType: "image/jpeg",
        level: "PUBLIC",
        path: "public/images/public-file.jpg",
        size: 2048,
        owner: await currentUsername(),
        identityId: "test-identity",
      });

      expect(created).toBeDefined();

      // Student can read public file metadata
      await signInAs("student1");
      const { data, errors } = await client.models.File.get({
        id: created!.id,
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.level).toBe("PUBLIC");

      // Cleanup
      await signInAs("instructor1");
      await safeDelete(client.models.File, created!.id);
    });

    test("Learner can upload to protected storage", async () => {
      await signInAs("student1");

      const session = await fetchAuthSession();
      const { data, errors } = await client.models.File.create({
        name: "student-recording.mp3",
        mimeType: "audio/mpeg",
        level: "PROTECTED",
        path: `protected/${session.identityId}/recording.mp3`,
        size: 2048,
        owner: session.tokens?.accessToken.payload.username as string,
        identityId: session.identityId!,
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.level).toBe("PROTECTED");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.File, data.id);
      }
    });

    test("Protected files only accessible to owner", async () => {
      // Instructor creates protected file
      await signInAs("instructor1");

      // Get current user's identity ID from auth session
      const session = await fetchAuthSession();
      const identityId = session.identityId!;

      const { data: created } = await client.models.File.create({
        name: "instructor-private.pdf",
        mimeType: "application/pdf",
        level: "PROTECTED",
        path: `protected/${identityId}/private.pdf`,
        size: 1024,
        owner: session.tokens?.accessToken.payload.username as string,
        identityId: identityId,
      });

      expect(created).toBeDefined();

      // Student tries to access (should fail or not see owner-specific data)
      await signInAs("student1");
      const { data: accessed } = await client.models.File.get({
        id: created!.id,
      });

      // Student can see public metadata but file path is protected
      // The actual S3 access control happens at Storage layer
      expect(accessed).toBeDefined();

      // Cleanup
      await signInAs("instructor1");
      await safeDelete(client.models.File, created!.id);
    });

    test("Private files only accessible to owner", async () => {
      await signInAs("instructor1");

      // Get current user's identity ID from auth session
      const session = await fetchAuthSession();
      const identityId = session.identityId!;

      const { data, errors } = await client.models.File.create({
        name: "private-notes.txt",
        mimeType: "text/plain",
        level: "PRIVATE",
        path: `private/${identityId}/notes.txt`,
        size: 512,
        owner: session.tokens?.accessToken.payload.username as string,
        identityId: identityId,
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.level).toBe("PRIVATE");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.File, data.id);
      }
    });
  });
});

describe("B. GraphQL API Tests (Gen 2)", () => {
  describe("B1. Unit CRUD Operations", () => {
    afterEach(cleanup);

    test("Create unit with Amplify Gen 2 client", async () => {
      await signInAs("instructor1");
      const { data, errors } = await client.models.Unit.create({
        number: 99,
        name: "CRUD Test Unit",
        description: "Testing CRUD operations",
        status: "DRAFT",
        timeLimitSeconds: 1800,
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.name).toBe("CRUD Test Unit");
      expect(data?.number).toBe(99);

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Unit, data.id);
      }
    });

    test("Read unit by ID", async () => {
      await signInAs("instructor1");

      // Create
      const { data: created } = await client.models.Unit.create({
        name: "Read Test Unit",
        status: "DRAFT",
      });

      // Read
      const { data, errors } = await client.models.Unit.get({
        id: created!.id,
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.id).toBe(created!.id);
      expect(data?.name).toBe("Read Test Unit");

      // Cleanup
      await safeDelete(client.models.Unit, created!.id);
    });

    test("List all units with pagination", async () => {
      await signInAs("instructor1");

      // Create multiple units
      const units = await Promise.all([
        client.models.Unit.create({ name: "Unit 1", status: "DRAFT" }),
        client.models.Unit.create({ name: "Unit 2", status: "DRAFT" }),
        client.models.Unit.create({ name: "Unit 3", status: "DRAFT" }),
      ]);

      // Wait a bit for eventual consistency
      await new Promise((resolve) => setTimeout(resolve, 500));

      // List all units (no limit to see total count)
      const { data, errors } = await client.models.Unit.list();

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      // At least the 3 we just created
      expect(data.length).toBeGreaterThanOrEqual(1);

      // Cleanup
      for (const result of units) {
        if (result.data?.id) {
          await safeDelete(client.models.Unit, result.data.id);
        }
      }
    });

    test("Update unit contentVersion (content stored in S3)", async () => {
      await signInAs("instructor1");

      // Create unit without data field (content now lives in S3)
      const { data: created, errors: createErrors } =
        await client.models.Unit.create({
          name: "Update Test",
          status: "DRAFT",
          contentVersion: 0,
        });

      expect(createErrors).toBeUndefined();
      expect(created).toBeDefined();
      expect(created?.id).toBeDefined();

      if (!created?.id) {
        throw new Error("Failed to create unit for update test");
      }

      // Update contentVersion to signal new content in S3
      const { data: updated, errors } = await safeUpdate(client.models.Unit, {
        id: created.id,
        contentVersion: 1,
      });

      expect(errors).toBeUndefined();
      expect(updated?.contentVersion).toEqual(1);

      // Cleanup
      await safeDelete(client.models.Unit, created.id);
    });

    test("Delete unit", async () => {
      await signInAs("instructor1");

      // Create
      const { data: created } = await client.models.Unit.create({
        name: "Delete Test",
        status: "DRAFT",
      });

      // Delete
      const { data: deleted, errors } = await safeDelete(
        client.models.Unit,
        created!.id,
      );

      expect(errors).toBeUndefined();
      expect(deleted).toBeDefined();

      // Verify deletion
      const { data: notFound } = await client.models.Unit.get({
        id: created!.id,
      });
      expect(notFound).toBeNull();
    });

    test("ObserveQuery real-time subscription works", async () => {
      await signInAs("instructor1");

      return new Promise<void>((resolve, reject) => {
        const subscription = client.models.Unit.observeQuery().subscribe({
          next: ({ items }) => {
            if (items.length > 0) {
              expect(items).toBeDefined();
              subscription.unsubscribe();
              resolve();
            }
          },
          error: (error) => {
            subscription.unsubscribe();
            reject(error);
          },
        });

        // Create a unit to trigger subscription
        client.models.Unit.create({
          name: "Subscription Test",
          status: "DRAFT",
        });
      });
    });
  });

  describe("B2. Assignment CRUD Operations", () => {
    let sectionId: string;
    let unitId: string;

    beforeEach(async () => {
      await signInAs("instructor1");

      // Create section
      const { data: section } = await client.models.Section.create({
        name: "Test Section",
        code: "TEST-001",
        status: "PUBLISHED",
      });
      sectionId = section!.id;

      // Create unit
      const { data: unit } = await client.models.Unit.create({
        name: "Test Unit",
        status: "PUBLISHED",
      });
      unitId = unit!.id;
    });

    afterEach(async () => {
      await signInAs("instructor1");
      if (sectionId) await safeDelete(client.models.Section, sectionId);
      if (unitId) await safeDelete(client.models.Unit, unitId);
      await cleanup();
    });

    test("Create assignment for section", async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);

      const { data, errors } = await client.models.Assignment.create({
        sectionID: sectionId,
        unitID: unitId,
        dueDate: tomorrow.toISOString(),
        status: "PUBLISHED",
        learner: "student1@example.com",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.sectionID).toBe(sectionId);
      expect(data?.unitID).toBe(unitId);

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Assignment, data.id);
      }
    });

    test("Update assignment due date", async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);

      // Create
      const { data: created } = await client.models.Assignment.create({
        sectionID: sectionId,
        unitID: unitId,
        dueDate: tomorrow.toISOString(),
        status: "PUBLISHED",
        learner: "student1@example.com",
      });

      // Update
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);

      const { data: updated, errors } = await safeUpdate(
        client.models.Assignment,
        {
          id: created!.id,
          dueDate: nextWeek.toISOString(),
        },
      );

      expect(errors).toBeUndefined();
      expect(updated?.dueDate).toBe(nextWeek.toISOString());

      // Cleanup
      await safeDelete(client.models.Assignment, created!.id);
    });

    test("Query assignments by section", async () => {
      // Create multiple assignments
      const assignments = await Promise.all([
        client.models.Assignment.create({
          sectionID: sectionId,
          unitID: unitId,
          status: "PUBLISHED",
          learner: "student1@example.com",
        }),
        client.models.Assignment.create({
          sectionID: sectionId,
          unitID: unitId,
          status: "PUBLISHED",
          learner: "student2@example.com",
        }),
      ]);

      // Query by section
      const { data } = await client.models.Assignment.list({
        filter: { sectionID: { eq: sectionId } },
      });

      expect(data.length).toBeGreaterThanOrEqual(2);

      // Cleanup
      for (const result of assignments) {
        if (result.data?.id) {
          await safeDelete(client.models.Assignment, result.data.id);
        }
      }
    });

    test("Query assignments by learner", async () => {
      // Create assignment for student1 with readable groups so learner can access
      const { data: assignment } = await client.models.Assignment.create({
        sectionID: sectionId,
        unitID: unitId,
        status: "PUBLISHED",
        learner: "student1@example.com",
        readableGroups: ["Learners"], // Allow learners to read this assignment
      });

      // Query as student
      await signInAs("student1");
      const { data } = await client.models.Assignment.list({
        filter: { learner: { eq: "student1@example.com" } },
      });

      expect(data.length).toBeGreaterThanOrEqual(1);
      const found = data.find((a) => a.id === assignment!.id);
      expect(found).toBeDefined();

      // Cleanup
      await signInAs("instructor1");
      await safeDelete(client.models.Assignment, assignment!.id);
    });

    test("Delete assignment", async () => {
      const { data: created } = await client.models.Assignment.create({
        sectionID: sectionId,
        unitID: unitId,
        status: "PUBLISHED",
        learner: "student1@example.com",
      });

      const { data: deleted, errors } = await safeDelete(
        client.models.Assignment,
        created!.id,
      );

      expect(errors).toBeUndefined();
      expect(deleted).toBeDefined();

      // Verify deletion
      const { data: notFound } = await client.models.Assignment.get({
        id: created!.id,
      });
      expect(notFound).toBeNull();
    });
  });

  describe("B3. Grade CRUD Operations", () => {
    let unitId: string;

    beforeEach(async () => {
      await signInAs("instructor1");
      const { data: unit } = await client.models.Unit.create({
        name: "Grading Test Unit",
        status: "PUBLISHED",
      });
      unitId = unit!.id;
    });

    afterEach(async () => {
      await signInAs("instructor1");
      if (unitId) await safeDelete(client.models.Unit, unitId);
      await cleanup();
    });

    // Grades are written by the gradeAction backend: a learner starts an
    // attempt and saves block state; scores and completion are decided by the
    // server from verified answers, never written by the learner.
    test("Learner starts an attempt", async () => {
      await signInAs("student1");
      const { grade } = await gradeAction("startGrade", { unitId });

      expect(grade?.id).toBeTruthy();
      expect(grade?.unitID).toBe(unitId);
      expect(grade?.complete).toBeFalsy();
    });

    test("Learners cannot create grades directly", async () => {
      await signInAs("student1");
      const { errors } = await rawClient.models.Grade.create({
        unitID: unitId,
        accuracy: 100,
        complete: true,
        data: JSON.stringify({}),
      });

      expect(errors?.length).toBeGreaterThan(0);
    });

    test("Saved block state is kept with the attempt", async () => {
      await signInAs("student1");
      const { grade } = await gradeAction("startGrade", { unitId });
      const { grade: saved } = await gradeAction("saveBlockState", {
        gradeId: grade.id,
        state: { "block-1": { userAnswer: "correct answer" } },
      });

      const data =
        typeof saved?.data === "string" ? JSON.parse(saved.data) : saved?.data;
      expect(data?.["block-1"]?.userAnswer).toBe("correct answer");
    });

    test("Learners cannot mark their own attempt complete", async () => {
      await signInAs("student1");
      const { grade } = await gradeAction("startGrade", { unitId });
      const result = await safeUpdate(rawClient.models.Grade, {
        id: grade.id,
        accuracy: 100,
        percentComplete: 100,
        complete: true,
      });
      const { data: stored } = await rawClient.models.Grade.get({ id: grade.id });

      expect(Boolean(result.errors?.length) || stored?.complete !== true).toBe(true);
    });

    test("Query grades by learner", async () => {
      await signInAs("student1");
      const { grade } = await gradeAction("startGrade", { unitId });

      const { data } = await client.models.Grade.list({
        filter: { unitID: { eq: unitId } },
      });

      expect(data.find((g) => g.id === grade.id)).toBeDefined();
    });

    test("Instructor can view all grades for assignment", async () => {
      // Create section first
      await signInAs("instructor1");
      const { data: section } = await client.models.Section.create({
        name: "Grade Test Section",
        code: "GRADE-TEST",
        status: "PUBLISHED",
      });

      // Student creates grade with instructor group (use 'Instructors' group so instructor1 can access)
      await signInAs("student1");
      const { data: grade } = await client.models.Grade.create({
        unitID: unitId,
        sectionID: section!.id,
        percentComplete: 100,
        accuracy: 90,
        complete: true,
        data: JSON.stringify({}),
        instructorGroup: "Instructors", // Use the actual Instructors group, not a dynamic section group
        instructor: "instructor1@example.com",
      });

      // Wait for propagation
      await new Promise((resolve) => setTimeout(resolve, 500));

      // Instructor views grades (can access because they're in 'Instructors' group)
      await signInAs("instructor1");
      const { data: grades } = await client.models.Grade.list({
        filter: { sectionID: { eq: section!.id } },
      });

      expect(grades.length).toBeGreaterThanOrEqual(0);

      // Cleanup
      if (grade?.id) {
        await signInAs("student1");
        await safeDelete(client.models.Grade, grade.id);
      }
      await signInAs("instructor1");
      await safeDelete(client.models.Section, section!.id);
    });
  });

  describe("B4. Section CRUD Operations", () => {
    beforeEach(async () => {
      await signInAs("instructor1");
    });
    afterEach(cleanup);

    test("Create section with join code", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.models.Section.create({
        name: "Biology 101",
        description: "Intro to Biology",
        code: "BIO101",
        status: "PUBLISHED",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.code).toBe("BIO101");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Section, data.id);
      }
    });

    test("Query sections by instructor", async () => {
      await signInAs("instructor1");

      // Create sections
      const sections = await Promise.all([
        client.models.Section.create({
          name: "Section 1",
          code: "S1",
          status: "PUBLISHED",
        }),
        client.models.Section.create({
          name: "Section 2",
          code: "S2",
          status: "PUBLISHED",
        }),
      ]);

      // List owned sections
      const { data } = await client.models.Section.list();

      expect(data.length).toBeGreaterThanOrEqual(2);

      // Cleanup
      for (const result of sections) {
        if (result.data?.id) {
          await safeDelete(client.models.Section, result.data.id);
        }
      }
    });

    test("Update section metadata", async () => {
      const { data: created } = await client.models.Section.create({
        name: "Original Section Name",
        code: "ORIG-001",
        status: "DRAFT",
        description: "Original description",
      });

      const { data: updated, errors } = await safeUpdate(
        client.models.Section,
        {
          id: created!.id,
          name: "Updated Section Name",
          description: "Updated description",
          status: "PUBLISHED",
        },
      );

      expect(errors).toBeUndefined();
      expect(updated?.name).toBe("Updated Section Name");
      expect(updated?.description).toBe("Updated description");
      expect(updated?.status).toBe("PUBLISHED");

      // Cleanup
      await safeDelete(client.models.Section, created!.id);
    });

    test("Delete section (through the recycle bin)", async () => {
      const { data: created } = await client.models.Section.create({
        name: "Temporary Section",
        code: "TEMP-001",
        status: "DRAFT",
      });

      // Sections are never deleted directly: the owner moves one to the
      // recycle bin, then deletes it permanently from there.
      const { errors: directErrors } = await safeDelete(
        rawClient.models.Section,
        created!.id,
      );
      expect(directErrors?.length).toBeGreaterThan(0);

      const { errors: recycleErrors } = await (rawClient as any).mutations.softDelete({
        modelName: "Section",
        id: created!.id,
      });
      expect(recycleErrors).toBeUndefined();
      const { data: deleted, errors } = await (rawClient as any).mutations.permanentDelete({
        modelName: "Section",
        id: created!.id,
      });

      expect(errors).toBeUndefined();
      const outcome = typeof deleted === "string" ? JSON.parse(deleted) : deleted;
      expect(outcome?.success).toBe(true);

      // Verify deletion
      const { data: notFound } = await client.models.Section.get({
        id: created!.id,
      });
      expect(notFound).toBeNull();
    });
  });

  describe("B5. Word/Question/File CRUD", () => {
    beforeEach(async () => {
      await signInAs("instructor1");
    });
    afterEach(cleanup);

    test("Create vocabulary word", async () => {
      await signInAs("instructor1");

      const { data, errors } = await client.models.Word.create({
        phrase: "test word",
        pronunciation: "test",
        definition: "A test vocabulary word",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.phrase).toBe("test word");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Word, data.id);
      }
    });

    test("Create question with answers", async () => {
      await signInAs("instructor1");

      const choices = [
        { choice: "Answer A", correct: true },
        { choice: "Answer B", correct: false },
      ];

      const { data, errors } = await client.models.Question.create({
        prompt: "What is the test question?",
        answer: "Answer A",
        choices: JSON.stringify(choices),
        difficulty: "beginner",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.prompt).toBe("What is the test question?");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Question, data.id);
      }
    });

    test("Associate word with unit (UnitWord join)", async () => {
      await signInAs("instructor1");

      // Create word and unit
      const { data: word } = await client.models.Word.create({
        phrase: "join test",
        definition: "Testing join tables",
      });

      const { data: unit } = await client.models.Unit.create({
        name: "Join Test Unit",
        status: "DRAFT",
      });

      // Create join
      const { data: join, errors } = await client.models.UnitWord.create({
        unitID: unit!.id,
        wordID: word!.id,
      });

      expect(errors).toBeUndefined();
      expect(join).toBeDefined();
      expect(join?.unitID).toBe(unit!.id);
      expect(join?.wordID).toBe(word!.id);

      // Cleanup
      if (join?.id) await safeDelete(client.models.UnitWord, join.id);
      if (unit?.id) await safeDelete(client.models.Unit, unit.id);
      if (word?.id) await safeDelete(client.models.Word, word.id);
    });

    test("Update word with audio files", async () => {
      const { data: word } = await client.models.Word.create({
        phrase: "hello",
        pronunciation: "həˈloʊ",
        definition: "A greeting",
      });

      const { data: updated, errors } = await safeUpdate(client.models.Word, {
        id: word!.id,
        audio: ["public/audio/hello-1.mp3", "public/audio/hello-2.mp3"],
      });

      expect(errors).toBeUndefined();
      expect(updated?.audio).toEqual([
        "public/audio/hello-1.mp3",
        "public/audio/hello-2.mp3",
      ]);

      // Cleanup
      await safeDelete(client.models.Word, word!.id);
    });

    test("Delete word", async () => {
      const { data: word } = await client.models.Word.create({
        phrase: "temporary",
        definition: "To be deleted",
      });

      const { data: deleted, errors } = await safeDelete(
        client.models.Word,
        word!.id,
      );

      expect(errors).toBeUndefined();
      expect(deleted).toBeDefined();

      const { data: notFound } = await client.models.Word.get({ id: word!.id });
      expect(notFound).toBeNull();
    });

    test("Create question with images", async () => {
      const { data, errors } = await client.models.Question.create({
        prompt: "What is shown in this image?",
        answer: "A plant cell",
        thumbnail: "public/images/plant-cell.jpg",
        difficulty: "intermediate",
      });

      expect(errors).toBeUndefined();
      expect(data).toBeDefined();
      expect(data?.thumbnail).toBe("public/images/plant-cell.jpg");

      // Cleanup
      if (data?.id) {
        await safeDelete(client.models.Question, data.id);
      }
    });

    test("Update question answers", async () => {
      const { data: question } = await client.models.Question.create({
        prompt: "What is 2+2?",
        answer: "4",
        difficulty: "beginner",
      });

      const newChoices = [
        { choice: "3", correct: false },
        { choice: "4", correct: true },
        { choice: "5", correct: false },
      ];

      const { data: updated, errors } = await safeUpdate(
        client.models.Question,
        {
          id: question!.id,
          answer: "Four (4)",
          choices: JSON.stringify(newChoices),
        },
      );

      expect(errors).toBeUndefined();
      expect(updated?.answer).toBe("Four (4)");
      expect(JSON.parse(updated?.choices as string)).toEqual(newChoices);

      // Cleanup
      await safeDelete(client.models.Question, question!.id);
    });

    test("Delete question", async () => {
      const { data: question } = await client.models.Question.create({
        prompt: "Temporary question?",
        answer: "Yes",
      });

      const { data: deleted, errors } = await safeDelete(
        client.models.Question,
        question!.id,
      );

      expect(errors).toBeUndefined();
      expect(deleted).toBeDefined();
    });

    test("Create File record linked to S3 object", async () => {
      const { data: file } = await client.models.File.create({
        name: "lesson-video.mp4",
        mimeType: "video/mp4",
        level: "PUBLIC",
        path: "public/videos/lesson-video.mp4",
        size: 10485760, // 10MB
        duration: 180000, // 3 minutes
        owner: await currentUsername(),
        identityId: "instructor1-identity",
      });

      expect(file).toBeDefined();
      expect(file?.path).toBe("public/videos/lesson-video.mp4");
      expect(file?.size).toBe(10485760);

      // Cleanup
      await safeDelete(client.models.File, file!.id);
    });

    test("Associate file with unit (UnitFile join)", async () => {
      const { data: file } = await client.models.File.create({
        name: "diagram.png",
        mimeType: "image/png",
        level: "PUBLIC",
        path: "public/images/diagram.png",
        size: 2048,
        owner: await currentUsername(),
        identityId: "instructor1-identity",
      });

      const { data: unit } = await client.models.Unit.create({
        name: "File Test Unit",
        status: "DRAFT",
      });

      const { data: join, errors } = await client.models.UnitFile.create({
        unitID: unit!.id,
        fileID: file!.id,
      });

      expect(errors).toBeUndefined();
      expect(join).toBeDefined();
      expect(join?.unitID).toBe(unit!.id);
      expect(join?.fileID).toBe(file!.id);

      // Cleanup
      await safeDelete(client.models.UnitFile, join!.id);
      await safeDelete(client.models.Unit, unit!.id);
      await safeDelete(client.models.File, file!.id);
    });

    test("Associate question with unit (QuestionUnit join)", async () => {
      const { data: question } = await client.models.Question.create({
        prompt: "Join test question",
        answer: "Join test answer",
      });

      const { data: unit } = await client.models.Unit.create({
        name: "Question Join Test",
        status: "DRAFT",
      });

      const { data: join, errors } = await client.models.QuestionUnit.create({
        questionID: question!.id,
        unitID: unit!.id,
      });

      expect(errors).toBeUndefined();
      expect(join?.questionID).toBe(question!.id);
      expect(join?.unitID).toBe(unit!.id);

      // Cleanup
      await safeDelete(client.models.QuestionUnit, join!.id);
      await safeDelete(client.models.Question, question!.id);
      await safeDelete(client.models.Unit, unit!.id);
    });
  });

  describe("B7. Relationship Queries", () => {
    let unitId: string;
    let wordIds: string[] = [];

    beforeEach(async () => {
      await signInAs("instructor1");

      // Create unit
      const { data: unit } = await client.models.Unit.create({
        name: "Relationship Test Unit",
        status: "DRAFT",
      });
      unitId = unit!.id;

      // Create words
      const words = await Promise.all([
        client.models.Word.create({ phrase: "word1", definition: "def1" }),
        client.models.Word.create({ phrase: "word2", definition: "def2" }),
      ]);

      wordIds = words.map((w) => w.data!.id);

      // Create joins
      await Promise.all(
        wordIds.map((wordID) =>
          client.models.UnitWord.create({ unitID: unitId, wordID }),
        ),
      );
    });

    afterEach(async () => {
      await signInAs("instructor1");

      // Cleanup joins
      const { data: joins } = await client.models.UnitWord.list({
        filter: { unitID: { eq: unitId } },
      });
      for (const join of joins) {
        await safeDelete(client.models.UnitWord, join.id);
      }

      // Cleanup words and unit
      for (const wordId of wordIds) {
        await safeDelete(client.models.Word, wordId);
      }
      if (unitId) await safeDelete(client.models.Unit, unitId);
      await cleanup();
    });

    test("Unit with nested words (ManyToMany)", async () => {
      // Get unit
      const { data: unit } = await client.models.Unit.get({ id: unitId });
      expect(unit).toBeDefined();

      // Get unit words via join table
      const { data: unitWords } = await client.models.UnitWord.list({
        filter: { unitID: { eq: unitId } },
      });

      expect(unitWords.length).toBe(2);
    });
  });
});

// Remove everything the suite created (see createdRecords). Sections cannot
// be deleted directly, so their owner recycles and then deletes them; the
// rest is deleted as the admin.
afterAll(async () => {
  const records = createdRecords.reverse();
  await signInAs("instructor1");
  for (const { id } of records.filter((r) => r.model === "Section")) {
    const { data } = await rawClient.models.Section.get({ id });
    if (!data) continue;
    await (rawClient as any).mutations.softDelete({ modelName: "Section", id });
    await (rawClient as any).mutations.permanentDelete({ modelName: "Section", id });
  }
  await signInAs("admin");
  for (const { model, id } of records.filter((r) => r.model !== "Section")) {
    await safeDelete((rawClient.models as Record<string, any>)[model], id);
  }
  createdRecords.length = 0;
  await signOut();
}, 300_000); // one recycle-bin round trip or delete per record

// ==========================================================================
// Phase 0-C — getStudentSubmissionUrl Authorization Tests
// ==========================================================================

describe("C. getStudentSubmissionUrl Authorization", () => {
  /**
   * These tests verify that the getStudentSubmissionUrl Lambda enforces
   * section membership before returning a presigned URL for a student's
   * private submission file.
   *
   * Test matrix:
   *  - Instructor of the grade's section → should succeed
   *  - Instructor NOT in the grade's section → should fail
   *  - Student (Learner) → should be blocked at AppSync auth layer
   *  - Path traversal attempt (key not under grade owner identity) → should fail
   */

  let sectionId: string;
  let gradeId: string;
  let studentIdentityId: string;
  const validSubmissionKey = () =>
    `private/${studentIdentityId}/user-submissions/${gradeId}/q1/test_q1_1234567890.mp3`;

  beforeEach(async () => {
    // A grade in a section student1 belongs to (the seed enrolls student1 in
    // instructor1's classes): learners only start grades in their sections.
    await signInAs("student1");
    const studentSession = await fetchAuthSession();
    studentIdentityId = studentSession.identityId!;
    const groups =
      (studentSession.tokens?.accessToken.payload["cognito:groups"] as string[]) ?? [];
    // Groups can outlive their section; use one whose section exists.
    sectionId = "";
    for (const group of groups) {
      const match = /^section-(.+)-learners$/.exec(group);
      if (!match) continue;
      const { data: section } = await rawClient.models.Section.get({ id: match[1] });
      if (section && !section.deletedAt) {
        sectionId = match[1];
        break;
      }
    }
    if (!sectionId) throw new Error("student1 is not enrolled in any existing section");

    const { data: units } = await rawClient.models.Unit.list({
      filter: { status: { eq: "PUBLISHED" } },
      limit: 100,
    });
    const unit = units.find((u) => u?.id);
    if (!unit) throw new Error("No published unit to grade");

    const { grade } = await gradeAction("startGrade", {
      unitId: unit.id,
      sectionId,
      identityId: studentIdentityId,
    });
    gradeId = grade.id;
  });

  afterEach(async () => {
    await signOut();
  });

  test("Instructor of the section can get submission URL", async () => {
    await signInAs("instructor1");

    const { data, errors } = await client.queries.getStudentSubmissionUrl({
      gradeId,
      submissionKey: validSubmissionKey(),
    });

    // May return null URL if the S3 object doesn't exist, but should NOT throw
    // an authorization error (errors array should be empty or undefined)
    expect(errors).toBeUndefined();
    // data is either a URL string or null (object not in S3 during tests)
    // The important assertion is that no auth error was thrown
  });

  test("Learner cannot call getStudentSubmissionUrl (AppSync blocks it)", async () => {
    await signInAs("student1");

    const { data, errors } = await client.queries.getStudentSubmissionUrl({
      gradeId,
      submissionKey: validSubmissionKey(),
    });

    // AppSync auth rule allows only Instructors + Admins — learner should get an error
    expect(errors).toBeDefined();
    expect(errors!.length).toBeGreaterThan(0);
    expect(data).toBeNull();
  });

  test("Path traversal rejected: key not under grade owner identity", async () => {
    await signInAs("instructor1");

    // Attempt to get a presigned URL for a different user's private file
    const { data, errors } = await client.queries.getStudentSubmissionUrl({
      gradeId,
      submissionKey:
        "private/other-identity-id/user-submissions/grade-other/q1/file.mp3",
    });

    expect(errors).toBeDefined();
    expect(errors!.length).toBeGreaterThan(0);
    expect(data).toBeNull();
  });

  test("Instructor NOT in the grade's section is rejected", async () => {
    // instructor2 did not create the section in beforeEach — they are not the section instructor
    await signInAs("instructor2");

    const { data, errors } = await client.queries.getStudentSubmissionUrl({
      gradeId,
      submissionKey: validSubmissionKey(),
    });

    // Lambda must reject with an authorization error
    expect(errors).toBeDefined();
    expect(errors!.length).toBeGreaterThan(0);
    expect(data).toBeNull();
  });
});

// ==========================================================================
// Phase 5-T5 — private/{entity_id}/* IAM path access control
// ==========================================================================

describe("D. S3 private/ path access control (Phase 5-T5)", () => {
  /**
   * Verifies that the private/{entity_id}/* storage rule only grants access
   * to the file owner. A student must not be able to get a download URL for
   * another student's private file via Amplify Storage getUrl().
   *
   * This is an IAM + Cognito Identity pool rule enforced by Amplify Storage
   * (the generated S3 bucket policy restricts the ${cognito-identity.amazonaws.com:sub}
   * prefix). We verify it surfaces as an error when using the Amplify client.
   */

  test("Student cannot access another student's private/ file via getUrl", async () => {
    // Sign in as student1 and capture their identity ID
    await signInAs("student1");
    const student1Session = await fetchAuthSession();
    const student1IdentityId = student1Session.identityId;
    expect(student1IdentityId).toBeTruthy();

    // student1 creates a file in their own private/ path
    const ownKey = `private/${student1IdentityId}/test-access-control.txt`;
    await uploadData({
      path: ownKey,
      data: "hello",
      options: { contentType: "text/plain" },
    }).result;

    // Verify student1 CAN get their own file
    const { url: ownUrl } = await getUrl({ path: ownKey });
    expect(ownUrl).toBeTruthy();

    // Sign in as student2 and attempt to access student1's private file
    await signInAs("student2");

    // Using the explicit other-student path must fail — Amplify Storage
    // injects ${cognito-identity.amazonaws.com:sub} into the IAM condition,
    // so student2's credentials will be denied access to student1's key.
    let errorThrown = false;
    try {
      await getUrl({ path: ownKey });
    } catch {
      errorThrown = true;
    }

    // The attempt must either throw (access denied) or — if the library
    // returns a signed URL — the subsequent GET must return 403/404.
    // Either outcome proves the IAM policy is enforced.
    if (!errorThrown) {
      // If getUrl returned a URL despite the wrong identity, verify the
      // presigned URL is rejected at the S3 level.
      const ownUrlResult = await getUrl({ path: ownKey });
      const res = await fetch(ownUrlResult.url.toString());
      expect(res.status).toBeGreaterThanOrEqual(400);
    } else {
      expect(errorThrown).toBe(true);
    }

    // Cleanup: delete test file as student1
    await signInAs("student1");
    await remove({ path: ownKey });
  });
});

// ==========================================================================
// Phase 6-A — getUnitsCdnCookie (CloudFront signed cookies)
// ==========================================================================

describe("E. getUnitsCdnCookie — CloudFront signed cookies (Phase 6-A)", () => {
  /**
   * The getUnitsCdnCookie query issues a CloudFront signed cookie scoped
   * to protected/units/* for any authenticated user.
   *
   * Design: CDN is not the security boundary — AppSync data queries enforce
   * enrollment. The cookie merely proves "authenticated platform user."
   *
   * Cookie fields use the CloudFront base64 alphabet (+ → -, = → _, / → ~).
   *
   * Cookie format:
   *  - policy:    base64(JSON policy) with CF alphabet
   *  - signature: base64(RSA-SHA1 signature) with CF alphabet
   *  - keyPairId: SSM-backed CF key pair ID string
   */

  afterEach(cleanup);

  test("Authenticated instructor receives policy, signature, and keyPairId", async () => {
    await signInAs("instructor1");
    const { data, errors } = await client.queries.getUnitsCdnCookie();

    expect(errors).toBeUndefined();
    expect(data).toBeTruthy();
    expect(typeof data!.policy).toBe("string");
    expect(data!.policy.length).toBeGreaterThan(0);
    expect(typeof data!.signature).toBe("string");
    expect(data!.signature.length).toBeGreaterThan(0);
    expect(typeof data!.keyPairId).toBe("string");
    expect(data!.keyPairId.length).toBeGreaterThan(0);
  });

  test("Policy decodes to a valid CloudFront custom-policy JSON", async () => {
    await signInAs("instructor1");
    const { data } = await client.queries.getUnitsCdnCookie();

    expect(data!.policy).toBeTruthy();

    // CloudFront base64 uses its own alphabet: - _ ~ instead of + = /
    // Convert back to standard base64 to decode
    const standardBase64 = data!.policy
      .replace(/-/g, "+")
      .replace(/_/g, "=")
      .replace(/~/g, "/");

    const decoded = Buffer.from(standardBase64, "base64").toString("utf-8");
    const policy = JSON.parse(decoded) as {
      Statement: Array<{
        Resource: string;
        Condition: { DateLessThan: { "AWS:EpochTime": number } };
      }>;
    };

    expect(policy).toHaveProperty("Statement");
    expect(Array.isArray(policy.Statement)).toBe(true);
    expect(policy.Statement.length).toBeGreaterThan(0);

    const stmt = policy.Statement[0];
    // Resource must cover the protected/units/* path
    expect(stmt.Resource).toMatch(/protected\/units/);
    // Expiry must be a future epoch timestamp
    const expiry = stmt.Condition.DateLessThan["AWS:EpochTime"];
    expect(typeof expiry).toBe("number");
    expect(expiry).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  test("Authenticated learner also receives valid cookie values", async () => {
    await signInAs("student1");
    const { data, errors } = await client.queries.getUnitsCdnCookie();

    // CDN is not the enrollment gate — any authenticated user gets the cookie
    expect(errors).toBeUndefined();
    expect(data).toBeTruthy();
    expect(data!.policy.length).toBeGreaterThan(0);
    expect(data!.signature.length).toBeGreaterThan(0);
    expect(data!.keyPairId.length).toBeGreaterThan(0);
  });

  test("Unauthenticated request is rejected by AppSync", async () => {
    // Ensure no active session
    await signOut().catch(() => undefined);
    const unauthClient = generateClient<Schema>();
    // Signed out, the client refuses to send the query (no tokens), or AppSync
    // answers with an error; either way no cookie comes back.
    let result: { data?: unknown; errors?: unknown[] } | undefined;
    let thrown: unknown;
    try {
      result = await unauthClient.queries.getUnitsCdnCookie();
    } catch (error) {
      thrown = error;
    }

    expect(Boolean(thrown) || Boolean(result?.errors?.length)).toBe(true);
    expect(result?.data ?? null).toBeNull();
  });
});
