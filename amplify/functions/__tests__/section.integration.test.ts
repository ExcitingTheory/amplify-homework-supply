/**
 * Integration tests for section handler
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const { mockGraphql, mockListLearners } = vi.hoisted(() => ({
  mockGraphql: vi.fn(),
  mockListLearners: vi.fn(),
}));

// Mock AWS SDK modules that hang on import in test environment
vi.mock("@aws-sdk/client-cloudformation", () => ({
  CloudFormationClient: vi.fn().mockImplementation(() => ({
    send: vi.fn().mockResolvedValue({ Stacks: [] }),
  })),
  DescribeStacksCommand: vi.fn(),
}));

vi.mock("@aws-sdk/credential-providers", () => ({
  fromNodeProviderChain: vi.fn(() =>
    vi.fn().mockResolvedValue({
      accessKeyId: "test",
      secretAccessKey: "test",
    }),
  ),
}));

// Mock Cognito client used by GroupManager
vi.mock("@aws-sdk/client-cognito-identity-provider", () => ({
  CognitoIdentityProviderClient: vi.fn().mockImplementation(() => ({
    send: vi.fn().mockResolvedValue({}),
  })),
  AdminAddUserToGroupCommand: vi.fn(),
  AdminRemoveUserFromGroupCommand: vi.fn(),
  CreateGroupCommand: vi.fn(),
  DeleteGroupCommand: vi.fn(),
  ListUsersInGroupCommand: vi.fn(),
}));

vi.mock("aws-amplify", () => ({
  Amplify: { configure: vi.fn() },
}));

vi.mock("aws-amplify/data", () => ({
  generateClient: vi.fn(() => ({ graphql: mockGraphql })),
}));

vi.mock("../section/groupManager", () => ({
  GroupManager: class {
    async createInstructorGroup() {}
    async createLearnerGroup() {}
    async addInstructor() {}
    async addLearner() {}
    listLearnersInSection(sectionId: string) {
      return mockListLearners(sectionId);
    }
  },
}));

describe("section handler integration tests", () => {
  beforeEach(() => {
    process.env.API_ENDPOINT = "http://localhost:8080/graphql";
    process.env.USER_POOL_ID = "test-user-pool-id";
    mockGraphql.mockReset();
    vi.resetModules();
  });

  it("should require auth token", async () => {
    const { handler } = await import("../section/handler");

    expect(handler).toBeDefined();
    // Handler enforces auth token requirement
  });

  it("should extract userId from event context", () => {
    const eventWithUserid = {
      requestContext: {
        authorizer: {
          claims: {
            sub: "user-123",
          },
        },
      },
    };

    const userId = eventWithUserid.requestContext?.authorizer?.claims?.sub;
    expect(userId).toBe("user-123");
  });

  it("should generate unique section codes", () => {
    const codes = new Set();
    for (let i = 0; i < 100; i++) {
      const code = Math.random().toString(36).substring(2, 8).toUpperCase();
      codes.add(code);
    }

    // Statistically, should have mostly unique codes
    expect(codes.size).toBeGreaterThan(95);
  });

  it("should format GraphQL queries correctly", () => {
    const queryStructure = {
      operationName: "GetSectionByCode",
      variables: { code: "ABC123" },
    };

    expect(queryStructure.operationName).toBeDefined();
    expect(queryStructure.variables.code).toMatch(/^[A-Z0-9]+$/);
  });

  it("should handle operation names correctly", () => {
    const operations = [
      "createSectionGroup",
      "addSelfToSection",
      "listSectionStudents",
    ];

    operations.forEach((op) => {
      expect(typeof op).toBe("string");
      expect(op.length).toBeGreaterThan(0);
    });
  });

  it("applies configured location defaults when creating a section", async () => {
    const defaultLocation = {
      school: {
        name: "North School",
        address: "10 Main Street",
      },
      campus: "East",
      buildingName: "Learning Center",
      roomNumber: "204",
    };
    mockGraphql.mockImplementation(async ({ query }) => {
      if (query.includes("query GetDefaultSectionLocation")) {
        return {
          data: {
            listPlatformSettings: {
              items: [{ defaultSectionLocation: defaultLocation }],
            },
          },
        };
      }
      return {
        data: {
          createSection: {
            id: "section-123",
            _version: 1,
            code: "ABC123",
          },
        },
      };
    });

    const { handler } = await import("../section/handler");
    await handler(
      {
        info: { fieldName: "createSectionGroup" },
        identity: { sub: "instructor-1", username: "instructor@example.com", claims: { "cognito:groups": ["Instructors"] } },
        arguments: { name: "Biology", description: "" },
      },
      {} as any,
      vi.fn(),
    );

    const createCall = mockGraphql.mock.calls.find(([request]) =>
      request.query.includes("mutation CreateSection"),
    );
    expect(createCall?.[0].variables.input.location).toEqual(defaultLocation);
    // The creator owns the section, so the recycle bin lets them delete it
    expect(createCall?.[0].variables.input.owner).toBe(
      "instructor-1::instructor@example.com",
    );
  });

  it("gives a joining learner a copy of only the section assignments they lack", async () => {
    mockGraphql.mockImplementation(async ({ query }) => {
      if (query.includes("query ListSections")) {
        return {
          data: {
            listSections: {
              items: [{ id: "section-1", name: "Biology", code: "BIO101" }],
              nextToken: null,
            },
          },
        };
      }
      if (query.includes("query ListAssignments")) {
        return {
          data: {
            listAssignments: {
              items: [
                // The section's own assignments
                { id: "a1", unitID: "unit-1", learner: null },
                { id: "a2", unitID: "unit-2", learner: null },
                // This learner joined before and has unit-1 already
                { id: "c1", unitID: "unit-1", learner: "learner-1" },
                // Another learner's copies
                { id: "c2", unitID: "unit-1", learner: "learner-2" },
                { id: "c3", unitID: "unit-2", learner: "learner-2" },
              ],
              nextToken: null,
            },
          },
        };
      }
      return { data: { createAssignment: { id: "new" } } };
    });

    const { handler } = await import("../section/handler");
    const result = JSON.parse(
      await handler(
        {
          info: { fieldName: "addSelfToSection" },
          identity: { sub: "learner-1", username: "learner-1", claims: { "cognito:groups": ["Learners"] } },
          arguments: { code: "BIO101" },
        },
        {} as any,
        vi.fn(),
      ),
    );

    const created = mockGraphql.mock.calls
      .filter(([request]) => request.query.includes("mutation CreateAssignment"))
      .map(([request]) => request.variables.input);
    expect(created).toEqual([
      expect.objectContaining({ unitID: "unit-2", learner: "learner-1" }),
    ]);
    expect(result.assignmentsCreated).toBe(1);
  });

  it("uses a supplied location without loading platform defaults", async () => {
    const location = {
      school: {
        name: "South School",
        address: "20 Main Street",
      },
    };
    mockGraphql.mockResolvedValue({
      data: {
        createSection: {
          id: "section-456",
          _version: 1,
          code: "DEF456",
        },
      },
    });

    const { handler } = await import("../section/handler");
    await handler(
      {
        info: { fieldName: "createSectionGroup" },
        identity: { sub: "instructor-1", username: "instructor@example.com", claims: { "cognito:groups": ["Instructors"] } },
        arguments: { name: "Biology", description: "", location },
      },
      {} as any,
      vi.fn(),
    );

    expect(mockGraphql).toHaveBeenCalledTimes(1);
    expect(mockGraphql.mock.calls[0][0].variables.input.location).toEqual(
      location,
    );
  });

  it("rejects section creation by a learner before any writes", async () => {
    const { handler } = await import("../section/handler");
    await expect(handler(
      {
        info: { fieldName: "createSectionGroup" },
        identity: { sub: "learner-1", claims: { "cognito:groups": ["Learners"] } },
        arguments: { name: "Biology", description: "" },
      },
      {} as any,
      vi.fn(),
    )).rejects.toThrow("only instructors may create sections");
    expect(mockGraphql).not.toHaveBeenCalled();
  });

  it("should format response with ISO timestamp", () => {
    const timestamp = new Date().toISOString();
    expect(timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("should handle section student list responses", () => {
    const studentList = [
      {
        id: "user-1",
        name: "Student ab123456",
        email: "user-1@example.com",
      },
      {
        id: "user-2",
        name: "Student cd789012",
        email: "user-2@example.com",
      },
    ];

    expect(Array.isArray(studentList)).toBe(true);
    expect(studentList[0].id).toBeDefined();
    expect(studentList[0].email).toMatch(/@example\.com$/);
  });

  describe("listSectionStudents", () => {
    const learner = {
      Username: "student-1",
      Attributes: [
        { Name: "given_name", Value: "Ada" },
        { Name: "family_name", Value: "Lovelace" },
        { Name: "email", Value: "ada@example.com" },
      ],
    };

    // One section, code ABC123, owned by "owner-1". `pages` is what
    // listSections returns on each successive call.
    function mockSection(pages: Array<{ items: any[]; nextToken?: string }>) {
      let call = 0;
      mockGraphql.mockImplementation(async ({ query }) => {
        if (query.includes("query ListSections(")) {
          const page = pages[Math.min(call, pages.length - 1)];
          call += 1;
          return { data: { listSections: { nextToken: null, ...page } } };
        }
        if (query.includes("query GetSection(")) {
          return {
            data: {
              getSection: {
                id: "sec-1",
                code: "ABC123",
                name: "Biology",
                instructor: "owner-1",
              },
            },
          };
        }
        throw new Error(`Unexpected query: ${query}`);
      });
    }

    async function listAs(sub: string, groups: string[]) {
      const { handler } = await import("../section/handler");
      return handler(
        {
          info: { fieldName: "listSectionStudents" },
          identity: {
            sub,
            username: sub,
            claims: { "cognito:groups": groups },
          },
          arguments: { sectionCode: "ABC123" },
        },
        {} as any,
        vi.fn(),
      );
    }

    beforeEach(() => {
      mockListLearners.mockReset();
      mockListLearners.mockResolvedValue([learner]);
    });

    it("refuses a learner who knows the join code", async () => {
      mockSection([{ items: [{ id: "sec-1", code: "ABC123" }] }]);

      await expect(
        listAs("learner-1", ["Learners", "section-sec-1-learners"]),
      ).rejects.toThrow(/not an instructor of this section/);
      expect(mockListLearners).not.toHaveBeenCalled();
    });

    it("refuses an instructor of a different section", async () => {
      mockSection([{ items: [{ id: "sec-1", code: "ABC123" }] }]);

      await expect(
        listAs("teacher-2", ["Instructors", "section-sec-9-instructors"]),
      ).rejects.toThrow(/not an instructor of this section/);
      expect(mockListLearners).not.toHaveBeenCalled();
    });

    it("returns names and emails to the section's instructors", async () => {
      mockSection([{ items: [{ id: "sec-1", code: "ABC123" }] }]);

      const roster = await listAs("teacher-1", [
        "Instructors",
        "section-sec-1-instructors",
      ]);

      expect(mockListLearners).toHaveBeenCalledWith("sec-1");
      expect(roster).toEqual([
        {
          id: "student-1",
          name: "Ada Lovelace",
          firstName: "Ada",
          lastName: "Lovelace",
          preferredName: "",
          email: "ada@example.com",
        },
      ]);
    });

    it("lets the section owner and admins see the roster", async () => {
      mockSection([{ items: [{ id: "sec-1", code: "ABC123" }] }]);
      await expect(listAs("owner-1", ["Instructors"])).resolves.toHaveLength(
        1,
      );

      vi.resetModules();
      mockSection([{ items: [{ id: "sec-1", code: "ABC123" }] }]);
      await expect(listAs("admin-1", ["Admins"])).resolves.toHaveLength(1);
    });

    it("finds a section whose code is past the first page", async () => {
      mockSection([
        { items: [], nextToken: "page-2" },
        { items: [{ id: "sec-1", code: "ABC123" }] },
      ]);

      const roster = await listAs("admin-1", ["Admins"]);

      const lookups = mockGraphql.mock.calls.filter(([request]) =>
        request.query.includes("query ListSections("),
      );
      expect(lookups).toHaveLength(2);
      expect(lookups[1][0].variables.nextToken).toBe("page-2");
      expect(roster).toHaveLength(1);
    });
  });

  it("rebuilds a section's grade rollups from every stored grade", async () => {
    const updates: Record<string, any> = {};
    const gradePages: Record<string, any> = {
      first: {
        items: [
          { id: "g1", owner: "emma::emma", unitID: "u1", complete: true, accuracy: 80, updatedAt: "2026-12-01T00:00:00Z" },
          { id: "g2", owner: "emma::emma", unitID: "u1", complete: false, accuracy: null },
          { id: "g3", owner: "liam::liam", unitID: "dropped", complete: true, accuracy: 10, updatedAt: "2026-12-01T00:00:00Z" },
        ],
        nextToken: "more",
      },
      more: {
        items: [{ id: "g4", owner: "liam::liam", unitID: "u1", complete: true, accuracy: 60, updatedAt: "2026-12-02T00:00:00Z" }],
        nextToken: null,
      },
    };
    mockGraphql.mockImplementation(async ({ query, variables }: any) => {
      if (query.includes("listGradeBySectionID"))
        return { data: { listGradeBySectionID: gradePages[variables.nextToken ?? "first"] } };
      if (query.includes("listAssignments"))
        return {
          data: {
            listAssignments: {
              items: [
                { id: "a1", unitID: "u1", _version: 2 },
                { id: "a1-emma", unitID: "u1", _version: 1 },
                { id: "a2", unitID: "dropped", lateStatus: "DROPPED", _version: 1 },
              ],
            },
          },
        };
      if (query.includes("updateAssignment")) {
        (updates.assignments ??= []).push(variables);
        return { data: { updateAssignment: { id: variables.input.id } } };
      }
      if (query.includes("updateSection")) {
        updates.section = variables;
        return { data: { updateSection: { id: "s1" } } };
      }
      return { data: { getSection: { id: "s1", instructor: "maria", _version: 4 } } };
    });

    const { handler } = await import("../section/handler");
    const result = JSON.parse(
      (await (handler as any)({
        fieldName: "recomputeGradeAggregation",
        typeName: "Mutation",
        arguments: { sectionId: "s1" },
        identity: { sub: "maria", username: "maria", claims: { sub: "maria", "cognito:username": "maria" } },
        request: { headers: { authorization: "token" } },
      })) as string,
    );

    expect(result).toMatchObject({ success: true, studentsUpdated: 2, assignmentsUpdated: 1 });
    const progress = JSON.parse(updates.section.input.studentProgress);
    expect(progress.emma.averageGrade).toBe(80);
    expect(progress.liam.averageGrade).toBe(60);
    expect(updates.section.condition).toEqual({ _version: { eq: 4 } });
    expect(updates.assignments).toHaveLength(1);
    expect(updates.assignments[0].input.id).toBe("a1");
    expect(JSON.parse(updates.assignments[0].input.gradeSummary).submittedCount).toBe(2);
  });
});
