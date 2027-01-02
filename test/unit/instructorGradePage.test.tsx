import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getGrade: vi.fn(),
  listGrades: vi.fn(),
  getUnit: vi.fn(),
  loadPublished: vi.fn(),
}));

vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: () => ({
    models: {
      Grade: { get: mocks.getGrade, list: mocks.listGrades },
      Unit: { get: mocks.getUnit },
    },
  }),
}));
vi.mock("@/utils/amplifyServerUtils", () => ({
  runWithAmplifyServerContext: async () => ({ tokens: { idToken: {} } }),
}));
vi.mock("@/utils/publishedUnitContent", () => ({
  loadPublishedUnitContent: mocks.loadPublished,
}));
vi.mock("aws-amplify/auth/server", () => ({ fetchAuthSession: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../app/[locale]/instructor/grade/[id]/GradeActions", () => ({
  GradeActions: () => null,
}));

import InstructorGradePage from "../../app/[locale]/instructor/grade/[id]/page";

const target = {
  id: "target",
  unitID: "unit",
  owner: "student",
  createdAt: "2026-01-01",
};
const props = {
  params: Promise.resolve({ id: "target" }),
  searchParams: Promise.resolve({}),
};

describe("instructor grade page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getGrade.mockResolvedValue({ data: target });
    mocks.getUnit.mockResolvedValue({ data: { id: "unit", name: "Unit", data: "Legacy workbook" } });
  });

  it("loads all pages and excludes substring matches for other owners", async () => {
    mocks.listGrades
      .mockResolvedValueOnce({
        data: [{ ...target, id: "other", owner: "other-student" }],
        nextToken: "next",
      })
      .mockResolvedValueOnce({ data: [target], nextToken: null });

    const result = await InstructorGradePage(props);
    expect(mocks.listGrades).toHaveBeenNthCalledWith(1, {
      filter: { unitID: { eq: "unit" }, owner: { contains: "student" } },
      limit: 1000,
      nextToken: undefined,
    });
    expect(mocks.listGrades).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ nextToken: "next" }),
    );
    expect(
      result.props.grades.map((grade: { id: string }) => grade.id),
    ).toEqual(["target"]);
    expect(result.props.unit.data).toBe("Legacy workbook");
    expect(mocks.loadPublished).not.toHaveBeenCalled();
  });

  it("surfaces list errors instead of showing an empty submission", async () => {
    mocks.listGrades.mockResolvedValue({
      errors: [{ message: "List failed" }],
    });

    const result = await InstructorGradePage(props);
    expect(result.props.children.props.children).toBe("List failed");
  });

  it("rejects a target missing from the authorized attempts", async () => {
    mocks.listGrades.mockResolvedValue({ data: [], nextToken: null });

    const result = await InstructorGradePage(props);
    expect(result.props.children.props.children).toBe(
      "The requested grade was not found in the student's attempts",
    );
  });

  it("uses published content for the selected grade", async () => {
    mocks.getUnit.mockResolvedValue({ data: {
      id: "unit", name: "Unit", publishedContentVersion: 1, data: null,
    } });
    mocks.loadPublished.mockResolvedValue("Published workbook");
    mocks.listGrades.mockResolvedValue({ data: [target], nextToken: null });
    const result = await InstructorGradePage(props);
    expect(result.props.unit.data).toBe("Published workbook");
    expect(mocks.loadPublished).toHaveBeenCalledWith("unit");
  });

  it("reports unavailable published content instead of rendering a blank workbook", async () => {
    mocks.getUnit.mockResolvedValue({ data: {
      id: "unit", name: "Unit", publishedContentVersion: 1,
    } });
    mocks.loadPublished.mockResolvedValue(null);
    const result = await InstructorGradePage(props);
    expect(result.props.children.props.children).toBe("Workbook content is unavailable");
  });
});
