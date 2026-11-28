import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AssignmentDueDateProposal from "../../src/components/ChatSidebar/AssignmentDueDateProposal";
import { confirmAssignmentDueDate } from "../../app/actions/confirmAssignmentDueDate";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("../../app/actions/confirmAssignmentDueDate", () => ({
  confirmAssignmentDueDate: vi.fn(),
}));

const proposal = {
  assignmentId: "assignment-1",
  previousDueDate: null,
  newDueDate: "2026-12-01T00:00:00.000Z",
  version: 3,
};

describe("assignment due date confirmation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("writes only after confirmation", async () => {
    vi.mocked(confirmAssignmentDueDate).mockResolvedValue();
    render(<AssignmentDueDateProposal proposal={proposal} />);
    expect(confirmAssignmentDueDate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("chatSidebar.confirm"));
    await waitFor(() =>
      expect(confirmAssignmentDueDate).toHaveBeenCalledWith({
        assignmentId: proposal.assignmentId,
        newDueDate: proposal.newDueDate,
        version: proposal.version,
      }),
    );
    expect(await screen.findByText("chatSidebar.approvalSucceeded")).toBeTruthy();
  });

  it("does not write when the proposal is cancelled", () => {
    render(<AssignmentDueDateProposal proposal={proposal} />);
    fireEvent.click(screen.getByText("chatSidebar.cancel"));
    expect(confirmAssignmentDueDate).not.toHaveBeenCalled();
    expect(screen.getByText("chatSidebar.approvalCancelled")).toBeTruthy();
  });
});
