import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import getCachedUrl from "../../../../utils/getCachedUrl";
import StaticWaveform from "../StaticWaveform";

vi.mock("../../../../utils/getCachedUrl", () => ({
  default: vi.fn(async () => undefined),
}));

describe("StaticWaveform", () => {
  it("treats an empty file object as nothing recorded yet, not an error", async () => {
    // Recorders pass file={{}} before the learner has recorded anything.
    render(<StaticWaveform file={{}} width={300} height={60} />);
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(screen.queryByText(/errorLoading|Error loading waveform/i)).toBeNull();
    expect(getCachedUrl).not.toHaveBeenCalled();
  });
});
