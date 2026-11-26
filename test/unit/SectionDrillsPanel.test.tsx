import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import * as React from "react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join(",")})` : key,
  useLocale: () => "en",
}));

vi.mock("@/i18n/navigation", () => ({
  Link: React.forwardRef<HTMLAnchorElement, any>(function Link({ href, children, ...rest }, ref) {
    return (
      <a ref={ref} href={href} {...rest}>
        {children}
      </a>
    );
  }),
}));

const listBySection = vi.fn();
vi.mock("@/utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    models: { PracticeSession: { listPracticeSessionBySectionID: listBySection } },
  }),
}));

import SectionDrillsPanel from "../../app/[locale]/section/[id]/components/SectionDrillsPanel";

const students = {
  "user-1": { id: "user-1", firstName: "Emma", lastName: "Johnson" },
  "user-2": { id: "user-2", firstName: "Liam", lastName: "Chen" },
};
const units = { "unit-1": { id: "unit-1", name: "Japanese Greetings" } };

describe("SectionDrillsPanel", () => {
  beforeEach(() => {
    listBySection.mockReset();
  });

  it("lists the section's drills with student and unit names", async () => {
    listBySection.mockResolvedValue({
      data: [
        {
          id: "d1",
          owner: "sub-1::user-1",
          unitID: "unit-1",
          drillType: "VOCABULARY",
          accuracy: 92,
          blockCount: 5,
          blocksCompleted: 5,
          complete: true,
          weakAreas: ["particles"],
          updatedAt: "2026-11-24T10:00:00Z",
        },
        {
          id: "d2",
          owner: "sub-2::user-2",
          unitID: "unit-1",
          drillType: "MIXED",
          accuracy: 0,
          blockCount: 4,
          blocksCompleted: 1,
          complete: false,
          collaborative: true,
          updatedAt: "2026-11-25T10:00:00Z",
        },
      ],
      nextToken: null,
    });

    render(<SectionDrillsPanel sectionId="sec-1" sectionStudents={students} units={units} />);

    expect(await screen.findByRole("link", { name: "Johnson, Emma" })).toHaveAttribute(
      "href",
      "/section/sec-1/student/user-1",
    );
    expect(listBySection).toHaveBeenCalledWith(
      { sectionID: "sec-1" },
      expect.objectContaining({ limit: 200 }),
    );
    const rows = screen.getAllByRole("row").slice(1);
    // Newest first: Liam's in-progress group drill, then Emma's.
    expect(within(rows[0]).getByText("Chen, Liam")).toBeInTheDocument();
    expect(within(rows[0]).getByText("sectionDetail.drillsGroup")).toBeInTheDocument();
    expect(within(rows[1]).getByText("92%")).toBeInTheDocument();
    expect(within(rows[1]).getByText("particles")).toBeInTheDocument();
    expect(within(rows[1]).getByText("sectionDetail.drillsProgressValue(5,5)")).toBeInTheDocument();
  });

  it("shows the empty state and recovers from a failed load", async () => {
    listBySection.mockRejectedValueOnce(new Error("boom"));
    listBySection.mockResolvedValueOnce({ data: [], nextToken: null });

    render(<SectionDrillsPanel sectionId="sec-1" sectionStudents={students} units={units} />);

    fireEvent.click(await screen.findByRole("button", { name: "sectionDetail.drillsRetry" }));
    await waitFor(() =>
      expect(screen.getByText("sectionDetail.drillsEmpty")).toBeInTheDocument(),
    );
  });
});
