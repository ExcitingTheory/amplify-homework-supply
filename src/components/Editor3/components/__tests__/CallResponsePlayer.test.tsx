import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import UnitContext from "../../../../context/unitContext";
import { blockRefs } from "../../../../utils/gradedBlocks";
import type { CallResponseScript } from "../../../../utils/callResponse/script";
import CallResponsePlayer from "../CallResponsePlayer";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), recorder: vi.fn(), mic: vi.fn(),
  getFile: vi.fn(), getUrl: vi.fn(),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("../../../../hooks/useResponseRecorder", () => ({
  useResponseRecorder: mocks.recorder,
}));
vi.mock("../../../../utils/amplifyClient", () => ({
  getAmplifyClient: () => ({ models: { File: { get: mocks.getFile } } }),
}));
vi.mock("../../../../utils/getCachedUrl", () => ({ default: mocks.getUrl }));
vi.mock("../../hooks/useCallResponseSession", () => ({
  useCallResponseSession: mocks.session,
  useLiveMicStream: mocks.mic,
  useVoiceActivity: vi.fn(),
}));
vi.mock("../../NarrativeReader", () => ({
  default: () => {
    const { grade, readOnly } = React.useContext(UnitContext);
    return <div>{readOnly && grade?.data?.nested?.message}</div>;
  },
}));

const script: CallResponseScript = {
  id: "review",
  title: "Practice",
  voices: { narrator: "a", answer: "b" },
  cues: [
    { id: "prompt", kind: "prompt", text: "Question prompt" },
    {
      id: "response", kind: "response", field: "reply",
      expected: "Hidden expected answer", accept: ["Hidden alternative"],
      minMs: 1, maxMs: 2, silenceEndMs: 1,
      slide: { type: "lexical", graded: true, state: { root: {} } },
    },
    { id: "answer", kind: "answer", text: "Hidden answer cue" },
  ],
};

describe("call-response display-only review", () => {
  it("shows prompt, saved transcript and nested slide grade without starting a session", async () => {
    const saveGrade = vi.fn();
    const grade = {
      id: "grade-1",
      data: JSON.stringify({
        [blockRefs.callResponse(script.id)]: {
          cues: { response: {
            transcript: "Saved response",
            slide: { blocks: { nested: { message: "Saved slide content" } } },
          } },
        },
      }),
    };
    render(
      <UnitContext.Provider value={{ readOnly: true, grade, saveGrade }}>
        <CallResponsePlayer blockId="legacy" script={script} />
      </UnitContext.Provider>,
    );
    expect(screen.getByText("Question prompt")).toBeTruthy();
    expect(screen.getByText("Saved response")).toBeTruthy();
    expect(await screen.findByText("Saved slide content")).toBeTruthy();
    expect(screen.queryByText("Hidden expected answer")).toBeNull();
    expect(screen.queryByText("Hidden alternative")).toBeNull();
    expect(screen.queryByText("Hidden answer cue")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.mic).not.toHaveBeenCalled();
    expect(mocks.recorder).not.toHaveBeenCalled();
    expect(saveGrade).not.toHaveBeenCalled();
  });

  it("allows prompt audio playback without loading answer cue audio", async () => {
    mocks.getFile.mockResolvedValue({ data: { path: "public/prompt.mp3" } });
    mocks.getUrl.mockResolvedValue("https://example.test/prompt.mp3");
    const audioScript: CallResponseScript = {
      ...script,
      cues: script.cues.map((cue) => cue.kind === "response"
        ? cue
        : { ...cue, audioFileID: `${cue.kind}-audio` }),
    };
    render(
      <UnitContext.Provider value={{ readOnly: true, grade: { data: {} } }}>
        <CallResponsePlayer blockId="legacy" script={audioScript} />
      </UnitContext.Provider>,
    );
    const player = await screen.findByLabelText("Question prompt");
    expect(player.getAttribute("src")).toBe("https://example.test/prompt.mp3");
    expect(mocks.getFile).toHaveBeenCalledWith({ id: "prompt-audio" });
    expect(mocks.getFile).not.toHaveBeenCalledWith({ id: "answer-audio" });
    expect(mocks.mic).not.toHaveBeenCalled();
  });
});
