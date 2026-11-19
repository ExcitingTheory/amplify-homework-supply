# Call and Response

A graded spoken-drill block for the Lexical editor. A script alternates three
kinds of cue: a spoken **prompt**, a **response** window in which the learner
answers aloud, and the spoken **answer**. The learner is recorded only during
response windows, and each recording is transcribed and scored against the
expected answer.

This is a general feature. Content-specific script builders and seed data live
outside `src/` and depend on this feature; the feature never depends on them.

## Code map

| Concern | Location |
|---|---|
| Script types, validation, legacy migration | [src/utils/callResponse/script.ts](../src/utils/callResponse/script.ts) |
| Response-window timing and voice activity | [src/utils/callResponse/responseWindow.ts](../src/utils/callResponse/responseWindow.ts) |
| Room tone (pink noise) | [src/utils/callResponse/roomTone.ts](../src/utils/callResponse/roomTone.ts) |
| Spoken-answer scoring | [src/utils/callResponse/scoreSpokenAnswer.ts](../src/utils/callResponse/scoreSpokenAnswer.ts), [doubleMetaphone.ts](../src/utils/callResponse/doubleMetaphone.ts) |
| Cue and block grade summaries | [src/utils/callResponse/gradeCues.ts](../src/utils/callResponse/gradeCues.ts) |
| Authoring helpers (cues from Questions, TTS planning) | [src/utils/callResponse/authoring.ts](../src/utils/callResponse/authoring.ts), [generateCueAudio.ts](../src/utils/callResponse/generateCueAudio.ts) |
| Lexical node, editor, insert command | [src/components/Editor3/plugins/CallResponsePlugin.tsx](../src/components/Editor3/plugins/CallResponsePlugin.tsx) |
| Server-side node | [src/components/Editor3/nodes/CallResponseNode.server.ts](../src/components/Editor3/nodes/CallResponseNode.server.ts) |
| Player | [src/components/Editor3/components/CallResponsePlayer.tsx](../src/components/Editor3/components/CallResponsePlayer.tsx) |
| Session state machine | [src/components/Editor3/hooks/useCallResponseSession.ts](../src/components/Editor3/hooks/useCallResponseSession.ts) |
| Slides | [src/components/Editor3/components/CallResponseSlideView.tsx](../src/components/Editor3/components/CallResponseSlideView.tsx) |
| Markdown shortcode `:::call-response[question-id,...]` | [src/components/Editor3/utils/customMarkdownTransformers.js](../src/components/Editor3/utils/customMarkdownTransformers.js) |

`call-response` is listed in `gradedBlockTypes` in
[unitContext.jsx](../src/context/unitContext.jsx), so it counts toward the unit
rubric.

## Script model

The Lexical node type is `call-response` (version 1). It is separate from
`conversation-playlist` because it is graded and has its own timing.

```ts
interface CallResponseScript {
  id: string;                                   // prefixes generated cue ids
  title: string;
  voices: { narrator: string; answer: string }; // TTS voice ids
  albumTrackFileID?: string;                    // optional pre-rendered track shown above the player
  cues: Cue[];
}
type Cue =
  | { id: string; kind: "prompt" | "answer"; text: string; audioFileID?: string; slide?: Slide }
  | { id: string; kind: "response"; expected: string; accept: string[]; field: string;
      minMs: number; maxMs: number; silenceEndMs: number; slide?: Slide };
type Slide =
  | { type: "text"; text: string }
  | { type: "lexical"; state: SerializedEditorState; graded?: boolean };
```

`isCallResponseScript` rejects duplicate cue ids, empty text, and impossible
timing (`maxMs < minMs`, `silenceEndMs > maxMs`). Scripts saved before the
identifier was renamed from `cardKey` to `id` are upgraded on import by
`migrateCallResponseScript`.

Example:

| # | kind | text / expected |
|---|---|---|
| 1 | prompt | "Which planet is closest to the Sun?" |
| 2 | response | `Mercury` (accept `planet Mercury`) |
| 3 | answer | "Mercury." |

## Response-window timing

`computeResponseWindow(expected)` sets
`maxMs = clamp(1.5 × estimatedSpeakingTime + 1 s, 2.5 s, 8 s)`, where speaking
time is estimated at 2.5 words per second. `minMs` is 2.5 s and
`silenceEndMs` is 700 ms. During a window:

- it ends after `silenceEndMs` of silence following speech, or at `maxMs`;
- if no speech arrives, it holds until `maxMs` and then plays the answer;
- at most 500 ms of post-roll is kept, and only while speech is still heard.

Speech is detected with an RMS threshold on the live microphone analyser.
Room tone (pink noise at −50 dBFS, synthesised with Web Audio) plays only during
response windows, so no extra asset is needed.

## Player

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Arming: user clicks Start
  Arming --> Prompt: AudioContext resumed + getUserMedia ok
  Arming --> PermissionDenied
  Prompt --> Response: prompt audio ended
  Response --> Answer: silence after speech / maxMs
  Answer --> Prompt: next cue
  Answer --> Done: last cue
  Response --> Paused: user pause
  Paused --> Response: resume
```

1. **Click-tied arming.** The Start click resumes the `AudioContext` and opens
   one `MediaStream` (echo cancellation, noise suppression and auto gain on).
   The stream stays live for the whole script, so later recorders need no new
   gesture (Safari/iOS).
2. **Capture only during responses.** A new `MediaRecorder` starts on entering
   each response window and stops on leaving it. MIME type is
   `audio/webm;codecs=opus`, falling back to `audio/mp4`. Prompt and answer
   audio is never recorded.
3. **Visualizer only in response windows.** `FrequencyRingVisualizer` is
   mounted on the live analyser only while responding; other states show the
   slide and subtitle.
4. **Prompt and answer audio.** A cue with `audioFileID` plays that File.
   Without one, the browser's speech synthesis reads the text, and a
   **Continue** control lets the learner skip ahead.
5. **Grading** runs asynchronously and never blocks playback:
   1. upload the take to
      `protected/{identityId}/call-response/{unitId}/{blockId}/{cueId}-{attempt}.{ext}`
      with the recorder's actual content type;
   2. transcribe with the `verifyAudioUrl` query, passing the expected terms
      as the Whisper `prompt` when there are any;
   3. score with `scoreSpokenAnswer(transcript, expected, accept)`: normalised
      exact match, numeral/Roman/word equivalence, token-set ratio, then a
      Double Metaphone phonetic fallback for transliterated names.
6. **Grade storage.** Results are saved through `saveGrade` from `UnitContext`:

   ```js
   Grade.data[blockId] = {
     complete, accuracy,
     cues: { [cueId]: { transcript, score, audioPath, attempts, slide? } },
   };
   ```

7. **Preview.** `preview` mode plays the script but records and saves nothing.

## Slides

- `text`: a large title flashed at cue start.
- `lexical`: read-only content rendered with `NarrativeReader`, lazy-loaded to
  avoid an import cycle through `editorConfig`.
- **Graded slides:** a `lexical` slide with `graded: true` on a response cue
  overrides `UnitContext` for its nested workbook blocks (Quiz,
  MeaningAssociation, …). Their grades are stored under
  `Grade.data[blockId].cues[cueId].slide`. Such a cue is complete only when it
  has both a spoken score and a complete slide, and its accuracy is the mean of
  the two.

## Authoring

The toolbar inserts an empty script (`INSERT_CALL_RESPONSE_COMMAND`). The block
editor provides:

- narrator and answer voice selection;
- per-cue text, expected answer and timing overrides;
- **Add question and response** for a blank prompt/response/answer triplet;
- cues generated from selected Questions in the unit's question bank. Question
  `metadata` may supply `field` and `accept` (alternative answers);
- **Generate audio**: one TTS request per distinct voice + text pair through the
  `generateAudioFile` mutation, polled until each `File` is complete, then
  attached as `audioFileID`;
- **Preview**, which records nothing;
- an **Advanced JSON** panel, validated with `isCallResponseScript`, which is
  how lexical slides are authored today.

TTS generation is paid and stores files in S3. Response windows contain no
generated audio; their silence is managed by the player from cue timing.

## Validation

```bash
npm run test:unit -- test/unit/callResponseWindow.test.ts test/unit/callResponseAuthoring.test.ts test/unit/callResponseSession.test.ts test/unit/doubleMetaphone.test.ts
npm run test:storybook -- --run src/components/Editor3/components/CallResponsePlayer.stories.tsx src/components/Editor3/plugins/CallResponsePlugin.stories.tsx
npm run typecheck
```

Player stories cover Idle, Arming, Prompt, Response (mocked microphone tone
stream), Answer, Done, PermissionDenied, and text, lexical and graded slides.
Feature tests and stories use neutral sample content.

## Not yet built

- Shared `useLiveMicStream` / `useVoiceActivity` hooks; microphone and voice
  activity handling currently live in `useCallResponseSession` and
  `responseWindow.ts`.
- A visual editor for lexical slides (they are authored through Advanced JSON).
