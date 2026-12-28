import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  section: vi.fn(),
}));
vi.mock("../../app/api/_shared/auth", () => ({ validateAuth: mocks.auth }));
vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: () => ({
    graphql: mocks.update,
    models: {
      Assignment: { get: mocks.get, update: mocks.update },
      Section: { get: mocks.section },
    },
  }),
}));

import { confirmAssignmentDueDate } from "../../app/actions/confirmAssignmentDueDate";

const change = {
  assignmentId: "assignment-1",
  newDueDate: "2026-12-01T00:00:00.000Z",
  version: 3,
};

describe("confirmed assignment due-date changes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({
      authenticated: true,
      userId: "instructor-1",
      groups: ["Instructors", "section-section-1-instructors"],
    });
    mocks.get.mockResolvedValue({
      data: { id: change.assignmentId, sectionID: "section-1", _version: 3 },
    });
    mocks.update.mockResolvedValue({ data: { updateAssignment: { id: change.assignmentId } } });
    mocks.section.mockResolvedValue({ data: null });
  });

  it("writes an authorized, current proposal", async () => {
    await confirmAssignmentDueDate(change);
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      variables: {
        input: { id: change.assignmentId, dueDate: change.newDueDate, availableUntil: change.newDueDate, _version: 4 },
        condition: { _version: { eq: 3 }, sectionID: { eq: "section-1" } },
      },
    }));
  });

  it("rejects a different section before writing", async () => {
    mocks.get.mockResolvedValue({
      data: { id: change.assignmentId, sectionID: "other-section", _version: 3 },
    });
    await expect(confirmAssignmentDueDate(change)).rejects.toThrow("Unauthorized");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects a stale proposal before writing", async () => {
    await expect(
      confirmAssignmentDueDate({ ...change, version: 2 }),
    ).rejects.toThrow("Assignment changed");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("conditionally initializes an unversioned assignment", async () => {
    mocks.get.mockResolvedValue({
      data: { id: change.assignmentId, sectionID: "section-1", _version: null },
    });
    await confirmAssignmentDueDate({ ...change, version: null });
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      variables: {
        input: { id: change.assignmentId, dueDate: change.newDueDate, availableUntil: change.newDueDate, _version: 1 },
        condition: { _version: { attributeExists: false }, sectionID: { eq: "section-1" } },
      },
    }));
  });

  it("reports a conditional write failure instead of claiming success", async () => {
    mocks.update.mockResolvedValue({
      data: { updateAssignment: null },
      errors: [{ message: "Conditional check failed" }],
    });
    await expect(confirmAssignmentDueDate(change)).rejects.toThrow("Unable to update assignment");
  });
});
