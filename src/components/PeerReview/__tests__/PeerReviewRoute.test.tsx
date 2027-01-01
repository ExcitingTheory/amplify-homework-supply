import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setTyping: vi.fn(),
  provider: vi.fn(),
  getGrade: vi.fn(),
  getRoom: vi.fn(),
  bindIdentity: vi.fn(),
  loadPeerReview: vi.fn(),
  viewer: vi.fn(),
  generateSummary: vi.fn(),
  closeRoom: vi.fn(),
  unitLoadError: null as Error | null,
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "room-1" }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/context/unitContext", async () => {
  const { createContext } = await import("react");
  return {
    default: createContext({
      session: { username: "owner" },
      unit: {},
      grade: {},
      get unitLoadError() { return mocks.unitLoadError; },
    }),
    UnitProvider: ({ children, id, selectedGradeId }: React.PropsWithChildren<{ id?: string; selectedGradeId?: string }>) => {
      mocks.provider({ id, selectedGradeId });
      return children;
    },
  };
});
vi.mock("@/context/fileContext", () => ({
  FilesProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/context/dictionaryContext", () => ({
  DictionaryProvider: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/components/Editor3/Workbook", () => ({ Workbook: () => null }));
vi.mock("@/components/GradedWorkbookViewer/GradedWorkbookViewer", () => ({
  GradedWorkbookViewer: (props: unknown) => {
    mocks.viewer(props);
    return <div>Peer workbook</div>;
  },
}));
vi.mock("@/components/PeerReview/PeerReviewFeedbackPrompt", () => ({
  PeerReviewFeedbackPrompt: () => null,
}));
vi.mock("@/yjs/peerReviewHooks", () => ({
  usePeerReviewRoom: () => ({
    messages: [],
    peers: [],
    typingPeers: [],
    sendMessage: vi.fn(),
    setTyping: mocks.setTyping,
    closeRoom: mocks.closeRoom,
  }),
}));
vi.mock("@/utils/amplifyClient", () => ({
  getAmplifyClient: () => ({
    models: {
      HomeworkRoom: {
        get: mocks.getRoom,
      },
      Grade: {
        get: mocks.getGrade,
      },
    },
  }),
}));
vi.mock("@/utils/peerReviewStorage", () => ({
  bindPeerReviewStorageIdentity: mocks.bindIdentity,
}));
vi.mock("@/utils/analytics", () => ({
  trackPeerReviewSubmitted: vi.fn(),
  trackChatMessageSent: vi.fn(),
  trackChatToolUsed: vi.fn(),
}));
vi.mock("../../../../app/actions/gamification", () => ({ awardXP: vi.fn() }));
vi.mock("../../../../app/actions/peerReview", () => ({
  handleAIMention: vi.fn(),
  generateReviewSummary: mocks.generateSummary,
  loadPeerReview: mocks.loadPeerReview,
}));

import PeerReviewPage from "../../../../app/[locale]/review/[id]/PeerReviewClient";

describe("peer review route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.unitLoadError = null;
    mocks.getRoom.mockResolvedValue({
      data: { id: "room-1", gradeId: "grade-1", ownerId: "owner", status: "OPEN" },
    });
    mocks.getGrade.mockResolvedValue({ data: { id: "grade-1", unitID: "unit-1" } });
    mocks.bindIdentity.mockResolvedValue(undefined);
    mocks.loadPeerReview.mockReset();
  });

  it("publishes typing status when the learner types in chat", async () => {
    render(<PeerReviewPage />);
    fireEvent.change(await screen.findByPlaceholderText("peerReview.messagePlaceholder"), {
      target: { value: "Hello" },
    });
    expect(mocks.setTyping).toHaveBeenCalledWith(true);
  });

  it("opens the owner workbook with the room's exact grade and unit", async () => {
    render(<PeerReviewPage />);
    await screen.findByPlaceholderText("peerReview.messagePlaceholder");
    expect(mocks.provider).toHaveBeenCalledWith({
      id: "unit-1",
      selectedGradeId: "grade-1",
    });
    expect(mocks.bindIdentity).toHaveBeenCalledWith("grade-1");
  });

  it("warns the owner if storage identity verification fails", async () => {
    mocks.bindIdentity.mockRejectedValue(new Error("Unauthorized"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<PeerReviewPage />);
      expect(await screen.findByText("studentResponses.fileUnavailable")).toBeTruthy();
      expect(await screen.findByPlaceholderText("peerReview.messagePlaceholder")).toBeTruthy();
    } finally {
      error.mockRestore();
    }
  });

  it.each([
    { data: null },
    { data: { id: "other-grade", unitID: "unit-1" } },
    { data: null, errors: [{ message: "Unauthorized" }] },
  ])("rejects a missing, mismatched, or unauthorized grade", async (response) => {
    mocks.getGrade.mockResolvedValueOnce(response);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<PeerReviewPage />);
      expect(await screen.findByText("Failed to load review room")).toBeTruthy();
      expect(mocks.provider).not.toHaveBeenCalledWith({
        id: "unit-1",
        selectedGradeId: "grade-1",
      });
    } finally {
      error.mockRestore();
    }
  });

  it("reports a unit load error instead of showing an endless skeleton", async () => {
    mocks.unitLoadError = new Error("Unit unavailable");
    render(<PeerReviewPage />);
    expect(await screen.findByText("status.error")).toBeTruthy();
  });

  it("does not close collaboration when the server rejects the summary", async () => {
    mocks.generateSummary.mockResolvedValue({ success: false, error: "Unauthorized" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<PeerReviewPage />);
      fireEvent.click(await screen.findByText("End Review"));
      expect(await screen.findByText("status.error")).toBeTruthy();
      expect(mocks.closeRoom).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("uses only the scoped response and grade for an authorized peer", async () => {
    mocks.getRoom.mockResolvedValue({ data: null, errors: [{ message: "Unauthorized" }] });
    const grade = { id: "grade-1", unitID: "unit-1" };
    const responses = [{ blockKey: "block-1", questionKey: "question-1" }];
    mocks.loadPeerReview.mockResolvedValue({
      success: true,
      room: { id: "room-1", gradeId: "grade-1", ownerId: "another-user", status: "OPEN" },
      grade,
      responses,
      content: '{"root":{}}',
    });
    render(<PeerReviewPage />);
    expect(await screen.findByText("Peer workbook")).toBeTruthy();
    expect(mocks.loadPeerReview).toHaveBeenCalledWith("room-1");
    expect(mocks.viewer).toHaveBeenCalledWith(expect.objectContaining({
      grades: [grade],
      viewerRole: "peer",
      peerAnswers: { roomId: "room-1", responses },
    }));
    expect(mocks.getGrade).not.toHaveBeenCalled();
  });

  it("does not render a workbook for an unauthorized peer", async () => {
    mocks.getRoom.mockResolvedValue({ data: null });
    mocks.loadPeerReview.mockResolvedValue({ success: false, error: "Unauthorized" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<PeerReviewPage />);
      expect(await screen.findByText("Failed to load review room")).toBeTruthy();
      expect(mocks.viewer).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
