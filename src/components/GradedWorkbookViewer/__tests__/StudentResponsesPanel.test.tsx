import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  getCachedUrl: vi.fn(),
  getStudentSubmissionUrls: vi.fn(),
  getPeerReviewSubmissionUrls: vi.fn(),
}));

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("../../../utils/amplifyClient", () => ({ getAmplifyClient: mocks.client }));
vi.mock("../../../utils/getCachedUrl", () => ({ default: mocks.getCachedUrl }));
vi.mock("../../../../app/actions/storage", () => ({
  getStudentSubmissionUrls: mocks.getStudentSubmissionUrls,
}));
vi.mock("../../../../app/actions/peerReview", () => ({
  getPeerReviewSubmissionUrls: mocks.getPeerReviewSubmissionUrls,
}));

import { StudentResponsesPanel } from "../StudentResponsesPanel";

describe("peer responses", () => {
  it("renders authorized answers when peer attachment signing fails", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mocks.getPeerReviewSubmissionUrls.mockRejectedValueOnce(new Error("Unavailable"));
      render(
        <StudentResponsesPanel
          grade={{ id: "grade-1" }}
          viewerRole="peer"
          peerAnswers={{
            roomId: "room-1",
            responses: [{
              blockKey: "block-1",
              questionKey: "question-1",
              inputMethod: "AUDIO",
              text: "Shared answer",
              audioPath: "private/owner/recording",
            }],
          }}
        />,
      );
      expect(await screen.findByText("Shared answer")).toBeTruthy();
      expect(screen.getByText("studentResponses.fileUnavailable")).toBeTruthy();
      expect(mocks.client).not.toHaveBeenCalled();
      expect(mocks.getCachedUrl).not.toHaveBeenCalled();
      expect(mocks.getStudentSubmissionUrls).not.toHaveBeenCalled();
      expect(mocks.getPeerReviewSubmissionUrls).toHaveBeenCalledWith(
        "room-1", ["private/owner/recording"],
      );
    } finally {
      warning.mockRestore();
    }
  });

  it("renders peer audio and photos using only scoped signed URLs", async () => {
    mocks.getPeerReviewSubmissionUrls.mockResolvedValueOnce({
      "private/owner/recording": "https://cdn.example/recording",
      "private/owner/photo": "https://cdn.example/photo",
    });
    const { container } = render(
      <StudentResponsesPanel
        grade={{ id: "grade-1" }}
        viewerRole="peer"
        peerAnswers={{
          roomId: "room-1",
          responses: [
            { blockKey: "block-1", questionKey: "q1", inputMethod: "AUDIO", audioPath: "private/owner/recording" },
            { blockKey: "block-1", questionKey: "q2", inputMethod: "IMAGE", imagePath: "private/owner/photo" },
          ],
        }}
      />,
    );
    expect(await screen.findByAltText("studentResponses.photoAlt")).toHaveAttribute("src", "https://cdn.example/photo");
    expect(container.querySelector("audio")).toHaveAttribute("src", "https://cdn.example/recording");
    expect(mocks.getCachedUrl).not.toHaveBeenCalled();
    expect(mocks.getStudentSubmissionUrls).not.toHaveBeenCalled();
  });

  it("fails closed when peer answers were not supplied", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<StudentResponsesPanel grade={{ id: "grade-1" }} viewerRole="peer" />);
      expect(await screen.findByText("studentResponses.loadError")).toBeTruthy();
      expect(mocks.client).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
