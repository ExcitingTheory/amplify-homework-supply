import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), updateUnit: vi.fn() }));

vi.mock("@/utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    models: {
      Assignment: { create: mocks.create, update: mocks.update },
      Unit: { update: mocks.updateUnit },
    },
  }),
}));

import { AssignmentComposer } from "../AssignmentComposer";
import { BulkDueDateDialog } from "../Section/BulkDueDateDialog";
import CommunityUnitCard from "../CommunityUnitCard";
import { canCreateUnits } from "../../utils/unitAccess";

const Composer = AssignmentComposer as React.ComponentType<any>;
const BulkDialog = BulkDueDateDialog as React.ComponentType<any>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ data: { id: "a1" } });
  mocks.update.mockResolvedValue({ data: {} });
  mocks.updateUnit.mockResolvedValue({ data: { _version: 2 } });
});

describe("AssignmentComposer dates", () => {
  it("sends the exact local deadline and no opening date by default", async () => {
    const section = { id: "s1", name: "Period 1" };
    render(
      <Composer
        open
        onClose={vi.fn()}
        selectedUnit={{ id: "u1", name: "Unit", status: "PUBLISHED" }}
        selectedSectionIds={[section]}
        sections={[section]}
        units={[]}
      />,
    );
    fireEvent.change(screen.getByLabelText("assignmentComposer.dueDate"), {
      target: { value: "2027-01-05T17:30" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "assignmentComposer.assign" }),
    );
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    const input = mocks.create.mock.calls[0][0];
    expect(input.dueDate).toBe(new Date("2027-01-05T17:30").toISOString());
    expect(input.availableUntil).toBe(input.dueDate);
    expect(input.availableFrom).toBeUndefined();
  });
});

describe("AssignmentComposer saving", () => {
  const section = { id: "s1", name: "Period 1" };
  const assign = (onClose = vi.fn()) => {
    render(
      <Composer
        open
        onClose={onClose}
        selectedUnit={{ id: "u1", name: "Unit", status: "PUBLISHED", _version: 1 }}
        selectedSectionIds={[section]}
        sections={[section]}
        units={[]}
      />,
    );
    fireEvent.change(screen.getByLabelText("assignmentComposer.dueDate"), {
      target: { value: "2027-01-05T17:30" },
    });
    return onClose;
  };
  const submit = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "assignmentComposer.assign" }),
    );

  it("saves the retry choice on the unit; assignments have no such field", async () => {
    const onClose = assign();
    fireEvent.click(screen.getByLabelText("assignmentComposer.allowRetry"));
    submit();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.updateUnit).toHaveBeenCalledWith({
      id: "u1",
      retryEnabled: false,
      _version: 1,
    });
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("retryEnabled");
  });

  it("stays open and says so when the assignment is refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.create.mockResolvedValue({ data: null, errors: [{ message: "no" }] });
    const onClose = assign();
    submit();
    await screen.findByText("assignmentComposer.assignFailed");
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("BulkDueDateDialog", () => {
  it("can change only the opening date", async () => {
    render(
      <BulkDialog
        open
        onClose={vi.fn()}
        assignments={[
          { id: "a1", unitID: "u1", _version: 2, dueDate: "2027-01-05T17:30:00Z" },
        ]}
      />,
    );
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    fireEvent.click(
      screen.getByRole("button", { name: "sectionDetail.bulkDueDateSetMode" }),
    );
    fireEvent.change(screen.getByLabelText("sectionDetail.bulkDueDateOpens"), {
      target: { value: "2027-01-02T08:00" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /bulkDueDateApply|^Update/ }),
    );
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledWith({
      id: "a1",
      _version: 2,
      availableFrom: new Date("2027-01-02T08:00").toISOString(),
    });
  });
});

describe("creating units", () => {
  it("is for instructors and admins", () => {
    expect(canCreateUnits(["Instructors"])).toBe(true);
    expect(canCreateUnits(["Learners", "Admins"])).toBe(true);
    expect(canCreateUnits(["Learners"])).toBe(false);
    expect(canCreateUnits(undefined)).toBe(false);
  });

  it("hides the copy button when units cannot be created", () => {
    render(<CommunityUnitCard unit={{ id: "u1", name: "Unit" }} />);
    expect(screen.queryByText(/fork/i)).toBeNull();
  });
});
