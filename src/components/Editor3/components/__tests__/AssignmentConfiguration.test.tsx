import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  createSectionGroup: vi.fn(),
  sectionGet: vi.fn(),
  sectionCreate: vi.fn(),
  assignmentCreate: vi.fn(),
  unitUpdate: vi.fn(),
}));

vi.mock("../../../../utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    mutations: { createSectionGroup: mocks.createSectionGroup },
    models: {
      Section: { get: mocks.sectionGet, create: mocks.sectionCreate },
      Assignment: { create: mocks.assignmentCreate },
      Unit: { update: mocks.unitUpdate },
    },
  }),
}));
vi.mock("../../../../../app/actions/section", () => ({
  listSectionStudents: vi.fn().mockResolvedValue({ success: true, students: [] }),
}));
vi.mock("../TimerEditor", () => ({ default: () => null }));
vi.mock("../../context/EditorToastContext", () => ({
  useEditorToast: () => ({ showToast: vi.fn() }),
}));

import AssignmentConfiguration from "../AssignmentConfiguration";
import SectionContext from "../../../../context/sectionContext";
import UnitContext from "../../../../context/unitContext";

const section = { id: "s1", name: "Period 1", code: "ABCDE" };
const handleStatusChange = vi.fn();
const beforePublish = vi.fn();

function renderPanel() {
  const Panel = AssignmentConfiguration as React.ComponentType<any>;
  return render(
    <SectionContext.Provider
      value={{ teachingSections: [], sectionMap: {}, assignments: [] } as any}
    >
      <UnitContext.Provider
        value={
          {
            unit: { id: "u1", status: "DRAFT", _version: 1 },
            unitRef: { current: { _version: 3 } },
            handleStatusChange,
          } as any
        }
      >
        <Panel beforePublish={beforePublish} />
      </UnitContext.Provider>
    </SectionContext.Provider>,
  );
}

async function createSection() {
  fireEvent.change(
    screen.getByLabelText("assignmentConfiguration.newSectionName"),
    { target: { value: section.name } },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "assignmentConfiguration.createSection" }),
  );
  await screen.findByText(section.code);
}

describe("AssignmentConfiguration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createSectionGroup.mockResolvedValue({
      data: JSON.stringify({ sectionId: section.id }),
    });
    mocks.sectionGet.mockResolvedValue({ data: section });
    mocks.assignmentCreate.mockResolvedValue({ data: { id: "a1" } });
    beforePublish.mockResolvedValue(undefined);
  });

  it("creates sections through createSectionGroup, so they can be joined", async () => {
    renderPanel();
    await createSection();
    expect(mocks.createSectionGroup).toHaveBeenCalledWith({
      name: section.name,
      description: "",
    });
    expect(mocks.sectionCreate).not.toHaveBeenCalled();
  });

  it("publishes the lesson itself before assigning", async () => {
    handleStatusChange.mockResolvedValue(true);
    renderPanel();
    await createSection();
    fireEvent.click(screen.getByLabelText("assignmentConfiguration.publishFirst"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "assignmentConfiguration.publishAndAssignButton",
      }),
    );
    await waitFor(() => expect(mocks.assignmentCreate).toHaveBeenCalled());
    expect(handleStatusChange).toHaveBeenCalledWith("PUBLISHED");
    expect(beforePublish.mock.invocationCallOrder[0]).toBeLessThan(
      handleStatusChange.mock.invocationCallOrder[0],
    );
    expect(handleStatusChange.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.assignmentCreate.mock.invocationCallOrder[0],
    );
  });

  it("opens work straight away when no opening date is given", async () => {
    renderPanel();
    await createSection();
    fireEvent.click(
      screen.getByRole("button", { name: "assignmentConfiguration.assignButton" }),
    );
    await waitFor(() => expect(mocks.assignmentCreate).toHaveBeenCalled());
    const input = mocks.assignmentCreate.mock.calls[0][0];
    expect(input.availableFrom).toBeUndefined();
    expect(input.availableUntil).toBe(input.dueDate);
  });

  it("saves an opening date, and refuses one after the due date", async () => {
    renderPanel();
    await createSection();
    const opens = screen.getByLabelText("assignmentConfiguration.opensLabel");
    const assign = screen.getByRole("button", {
      name: "assignmentConfiguration.assignButton",
    });

    fireEvent.change(opens, { target: { value: "2099-01-01T09:00" } });
    expect(assign).toHaveProperty("disabled", true);

    fireEvent.change(opens, { target: { value: "2026-01-01T09:00" } });
    fireEvent.click(assign);
    await waitFor(() => expect(mocks.assignmentCreate).toHaveBeenCalled());
    expect(mocks.assignmentCreate.mock.calls[0][0].availableFrom).toBe(
      new Date("2026-01-01T09:00").toISOString(),
    );
  });

  it("does not assign a unit that could not be published", async () => {
    handleStatusChange.mockResolvedValue(false);
    renderPanel();
    await createSection();
    fireEvent.click(screen.getByLabelText("assignmentConfiguration.publishFirst"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "assignmentConfiguration.publishAndAssignButton",
      }),
    );
    await waitFor(() => expect(handleStatusChange).toHaveBeenCalled());
    expect(mocks.assignmentCreate).not.toHaveBeenCalled();
  });
});
