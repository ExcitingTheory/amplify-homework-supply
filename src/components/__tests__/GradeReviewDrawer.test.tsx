import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const gradeGet = vi.fn();
  const gradeList = vi.fn();
  return {
    gradeGet,
    gradeList,
    unitGet: vi.fn(),
    assignmentList: vi.fn(),
    translate: (key: string) => key,
  };
});

vi.mock("next-intl", () => ({ useTranslations: () => mocks.translate }));
vi.mock("aws-amplify/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/utils/amplifyClient", () => {
  const client = {
    models: {
      Grade: { get: mocks.gradeGet, list: mocks.gradeList },
      Unit: { get: mocks.unitGet },
      Assignment: { list: mocks.assignmentList },
    },
  };
  return { getAmplifyClient: () => client };
});
vi.mock("@/components/GradedWorkbookViewer/GradedWorkbookViewer", () => ({
  GradedWorkbookViewer: ({ grades }: { grades: { id: string }[] }) => (
    <div data-testid="attempts">
      {grades.map((grade) => grade.id).join(",")}
    </div>
  ),
}));

import { GradeReviewDrawer } from "../GradeReviewDrawer";

const grade = {
  id: "target",
  owner: "student",
  unitID: "unit",
  reviewedAt: "2026-01-01",
  createdAt: "2026-01-02",
};

function openDrawer() {
  render(
    <GradeReviewDrawer
      open
      onClose={() => {}}
      gradeId="target"
      unitId="unit"
      studentName="Student"
      gradeIds={["target"]}
      currentIndex={0}
      onNavigate={() => {}}
    />,
  );
}

describe("GradeReviewDrawer", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.gradeGet.mockResolvedValue({ data: grade });
    mocks.unitGet.mockResolvedValue({ data: { id: "unit", data: "" } });
    mocks.assignmentList.mockResolvedValue({ data: [] });
  });

  it("loads only the exact student's attempts across pages", async () => {
    mocks.gradeList
      .mockResolvedValueOnce({
        // "contains" also matches longer usernames
        data: [{ ...grade, id: "other", owner: "student-2" }],
        nextToken: "next",
      })
      .mockResolvedValueOnce({
        data: [grade, { ...grade, id: "earlier", createdAt: "2026-01-01" }],
        nextToken: null,
      });

    openDrawer();

    expect(await screen.findByTestId("attempts")).toHaveTextContent(
      /^target,earlier$/,
    );
    expect(mocks.gradeList).toHaveBeenNthCalledWith(2, {
      filter: { unitID: { eq: "unit" }, owner: { contains: "student" } },
      limit: 1000,
      nextToken: "next",
    });
    expect(mocks.gradeGet).toHaveBeenCalledTimes(1);
  });

  it("reports an attempts query failure", async () => {
    mocks.gradeList.mockResolvedValue({ errors: [{ message: "List failed" }] });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    openDrawer();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "gradeReviewDrawer.noGradeData",
    );
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
