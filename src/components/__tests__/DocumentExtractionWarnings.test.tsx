import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DocumentExtractionWarnings from "../DocumentExtractionWarnings";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const messages: Record<string, string> = {
      "fileManager2.fileDetails.humanReviewMessage":
        "AI extraction needs human review. The import remains available while you review the warnings below.",
      "fileManager2.fileDetails.moreReviewWarnings":
        "Showing the first review warnings. Full details are retained in the analysis artifacts.",
      "fileManager2.fileDetails.reviewCount": "{count} {items} need review",
      "fileManager2.fileDetails.reviewItems": "entries",
      "fileManager2.fileDetails.reviewWarningsUnavailable":
        "Unable to read extraction review warnings. Check the source before importing.",
      "fileMetadataComponent.expand": "Expand",
      "fileMetadataComponent.collapse": "Collapse",
    };
    const t = (key: string, values?: Record<string, unknown>) => {
      let message = messages[key] ?? key;
      for (const [name, value] of Object.entries(values ?? {})) {
        message = message.replace(`{${name}}`, String(value));
      }
      return message;
    };
    return Object.assign(t, { has: () => true });
  },
}));

describe("DocumentExtractionWarnings", () => {
  it.each([undefined, null, {}, { analysis: { reviewWarnings: [] } }])(
    "does not warn for documents without extraction issues (%j)", (metadata) => {
      render(<DocumentExtractionWarnings metadata={metadata} />);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );
  it.each([false, true])("sums up warnings in one line that opens to the details (JSON=%s)", (json) => {
    const metadata = { analysis: {
      reviewWarnings: [
        'Page 2: vocabulary "Lysosomes": answer_not_in_source',
        "Page 1: Review missing source coverage: Cell structure",
      ],
      reviewWarningCount: 3,
    } };
    render(<DocumentExtractionWarnings metadata={json ? JSON.stringify(metadata) : metadata} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("3 entries need review");
    // Collapsed: the explanation and the document warnings stay out of the way.
    expect(alert).not.toHaveTextContent("AI extraction needs human review");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(alert).toHaveTextContent("AI extraction needs human review");
    expect(alert).toHaveTextContent("import remains available");
    // Only the warning about the whole document is listed; the one naming an
    // entry is shown on that entry.
    expect(screen.getByRole("listitem")).toHaveTextContent("Review missing source coverage");
    expect(screen.getByText(/Showing the first review warnings/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse" })).toHaveAttribute("aria-expanded", "true");
  });

  it("says nothing when none of this list's entries are flagged", () => {
    const metadata = { analysis: { reviewWarnings: ['Page 1: Vocabulary "membrane" needs a human-written definition.'] } };
    render(<DocumentExtractionWarnings metadata={metadata} flaggedCount={0} itemLabel="questions" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports invalid metadata instead of silently showing no warnings", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<DocumentExtractionWarnings metadata="{bad json" />);
      expect(screen.getByRole("alert")).toHaveTextContent("Unable to read extraction review warnings");
      expect(error).toHaveBeenCalledOnce();
    } finally { error.mockRestore(); }
  });
});
