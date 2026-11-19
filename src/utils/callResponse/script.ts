export interface CallResponseTextSlide {
  type: "text";
  text: string;
}

/** Read-only Lexical content; `graded` routes nested block grades into the cue grade. */
export interface CallResponseLexicalSlide {
  type: "lexical";
  state: Record<string, unknown>;
  graded?: boolean;
}

export type CallResponseSlide =
  | CallResponseTextSlide
  | CallResponseLexicalSlide;

export interface CallResponsePromptCue {
  id: string;
  kind: "prompt" | "answer";
  text: string;
  audioFileID?: string;
  slide?: CallResponseSlide;
}

export interface CallResponseResponseCue {
  id: string;
  kind: "response";
  expected: string;
  accept: string[];
  field: string;
  minMs: number;
  maxMs: number;
  silenceEndMs: number;
  slide?: CallResponseSlide;
}

export interface CallResponseScript {
  id: string;
  title: string;
  voices: { narrator: string; answer: string };
  albumTrackFileID?: string;
  cues: Array<CallResponsePromptCue | CallResponseResponseCue>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isCallResponseSlide(value: unknown): value is CallResponseSlide {
  if (!isRecord(value)) return false;
  if (value.type === "text") {
    return typeof value.text === "string" && Boolean(value.text.trim());
  }
  return (
    value.type === "lexical" &&
    isRecord(value.state) &&
    isRecord(value.state.root) &&
    (value.graded === undefined || typeof value.graded === "boolean")
  );
}

/**
 * Upgrades scripts saved before the identifier was renamed from `cardKey` to
 * `id`. Other values are returned unchanged for `isCallResponseScript` to judge.
 */
export function migrateCallResponseScript(value: unknown): unknown {
  if (!isRecord(value) || value.id !== undefined || !("cardKey" in value)) {
    return value;
  }
  const { cardKey, ...rest } = value;
  return { ...rest, id: cardKey };
}

export function isCallResponseScript(
  value: unknown,
): value is CallResponseScript {
  if (!isRecord(value) || !isRecord(value.voices) || !Array.isArray(value.cues)) {
    return false;
  }
  if (
    typeof value.id !== "string" ||
    !value.id.trim() ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    typeof value.voices.narrator !== "string" ||
    !value.voices.narrator.trim() ||
    typeof value.voices.answer !== "string" ||
    !value.voices.answer.trim() ||
    (value.albumTrackFileID !== undefined &&
      typeof value.albumTrackFileID !== "string")
  ) {
    return false;
  }

  const cueIDs = new Set<string>();
  return value.cues.every((cue) => {
    if (
      !isRecord(cue) ||
      typeof cue.id !== "string" ||
      !cue.id.trim() ||
      cueIDs.has(cue.id) ||
      (cue.slide !== undefined && !isCallResponseSlide(cue.slide))
    ) {
      return false;
    }
    cueIDs.add(cue.id);
    if (cue.kind === "prompt" || cue.kind === "answer") {
      return typeof cue.text === "string" && Boolean(cue.text.trim());
    }
    if (
      cue.kind !== "response" ||
      typeof cue.expected !== "string" ||
      !cue.expected.trim() ||
      typeof cue.field !== "string" ||
      !cue.field.trim() ||
      !Array.isArray(cue.accept) ||
      !cue.accept.every((answer) => typeof answer === "string") ||
      typeof cue.minMs !== "number" ||
      !Number.isFinite(cue.minMs) ||
      cue.minMs <= 0 ||
      typeof cue.maxMs !== "number" ||
      !Number.isFinite(cue.maxMs) ||
      cue.maxMs < cue.minMs ||
      typeof cue.silenceEndMs !== "number" ||
      !Number.isFinite(cue.silenceEndMs) ||
      cue.silenceEndMs < 0 ||
      cue.silenceEndMs > cue.maxMs
    ) {
      return false;
    }
    return true;
  });
}
