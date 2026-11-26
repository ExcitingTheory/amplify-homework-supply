# Offline Speech and Vision Spec

> **Status:** Proposed
> **Scope:** Browser-based offline transcription of recorded answers and common-object detection in still images.

## Summary

Use focused task models rather than extending the offline chat LLM:

| Capability | Proposed first implementation | Purpose and limits |
|---|---|---|
| Speech transcription | `@huggingface/transformers` with the multilingual `onnx-community/whisper-tiny` model | Transcribe recorded answers in supported languages. Do not use the English-only `whisper-tiny.en` variant. |
| Object detection | MediaPipe Tasks Vision `ObjectDetector` with EfficientDet-Lite0 int8 | Return labels and bounding boxes for common COCO objects. It is not OCR, open-vocabulary detection, or image-based answer grading. |

The project already uses Transformers.js for local text embeddings (`src/offline/LocalEmbeddingModel.ts`) and has it as a dependency (`package.json`, locked to 3.8.1). MediaPipe Tasks Vision is not currently a dependency. Whisper and MediaPipe are separate task-specific models; neither should be routed through `OfflineChatEngine`.

## Goals

- Transcribe short recorded answers locally after the required model is downloaded.
- Detect common objects in a selected still image without uploading that image.
- Keep the UI responsive while models load and run.
- Preserve the existing online transcription and grading path as a fallback and authoritative reconciliation path.
- Make model availability, download progress, and storage requirements understandable to learners.

## Non-goals

- Continuous live captions or real-time microphone transcription in the first version.
- OCR, handwriting recognition, diagram interpretation, or free-form image question answering.
- Replacing online grading or silently treating local model output as an authoritative grade.
- Downloading large models automatically without the learner's knowledge.
- Adding a general-purpose offline vision-language model.

## Model choices

### Multilingual speech-to-text

Use Transformers.js 3.8.1, already in the dependency lockfile, with the quantized ONNX artifacts for `onnx-community/whisper-tiny`. Keep model ID and precision configurable at the adapter boundary so another model can be benchmarked without changing recording or grading flows.

Whisper Tiny is the initial compact multilingual candidate, not an assumption that all supported languages have equal accuracy. Before release, product owners must name the required languages and test representative learner recordings for each. The model must be explicitly downloaded and verified before the app claims transcription works offline; browser storage eviction may require downloading it again.

Consider sherpa-onnx WebAssembly only if benchmarks show Whisper Tiny is too slow or if streaming becomes a requirement. Its language coverage is model-specific; choose and evaluate actual models for the required languages rather than treating the runtime as a universal multilingual model.

### Common-object detection

Use MediaPipe Tasks Vision with EfficientDet-Lite0 int8. It returns category labels, confidence scores, and bounding boxes for a fixed set of common objects (the standard model is COCO-trained). Detection is useful only where those categories match the product need.

If the real requirement is recognizing arbitrary classroom objects, add a separate evaluation for open-vocabulary detection. If it is reading text in a photo, evaluate OCR instead. Do not silently substitute either task with the object detector.

## Runtime and integration

- Add separate offline adapters, such as `OfflineTranscriber` and `OfflineObjectDetector`; keep them independent of `AIRouter` and chat model state.
- Load model runtimes lazily in Web Workers. Reuse an initialized model while the page is active and release it when appropriate to manage memory.
- Use the existing storage-estimation and progress patterns in `src/offline/ModelManager.ts`, but add model-specific download/readiness checks. Its current cache detection and deletion logic is WebLLM-specific and must not be reused unchanged for Transformers.js or MediaPipe.
- Pin the MediaPipe package version at implementation time and serve its WASM files from the same package version. Store model artifacts in an explicitly managed browser cache; verify they remain available after reload and while fully offline.
- Show model name, approximate download size, progress, cancellation, readiness, and a way to remove downloaded models. Check storage availability before downloading.
- Keep recordings and images local for on-device inference. Do not send them to analytics or model vendors. Model downloads themselves require network access unless the assets are provisioned with the app.

## Result handling and fallback

- Transcription returns text and the selected model identifier. If language identification is available, expose it as metadata, not as a confidence guarantee. Do not invent a confidence score.
- Keep the original audio and the learner's editable transcript distinct. A learner correction must not be overwritten when an online transcript or grade arrives later.
- Treat offline transcription and grading as provisional. Queue the original recording for the existing online path when the learner has consented to submission and connectivity returns; preserve the local transcript and reconcile differences for review rather than silently replacing it.
- If the transcription model is unavailable, keep the recording and defer transcription until reconnect. Never turn a model-loading or inference error into an empty transcript or an incorrect answer.
- Object detection returns labels, scores, and boxes for display or downstream features. It does not determine correctness or replace an image grader.

The existing sync queue stores serialized mutation payloads, so do not put audio blobs or image data into it. Persist media in an IndexedDB blob store with a stable identifier and queue only the identifier plus required operation metadata. This media persistence and reconnect path are proposed work, not existing offline behavior.

## Acceptance criteria

1. After model download completes, transcription and object detection both work with network access disabled, including after a page reload.
2. No input audio or image is uploaded during local inference; verify with browser network inspection.
3. The UI remains responsive during download and inference; model work runs outside the main thread.
4. Short-answer recordings are benchmarked at representative durations (for example 10, 30, and 60 seconds) on the slowest supported Chromebook and phone. Record model download size, cold-start time, inference time, and peak memory before choosing release thresholds.
5. Transcription quality is reviewed for every product-required language using representative audio. Publish the tested language/device matrix and retain a manual or deferred-online fallback where results are not acceptable.
6. Object detections are validated against representative images, including a documented list of supported classes and known failure cases. Unsupported text/diagram recognition is clearly distinguished from detection.
7. Download cancellation, insufficient storage, missing model files, inference failures, browser reloads, and reconnect reconciliation are covered by focused tests.

## References

- [Transformers.js 3.8.1 documentation](https://huggingface.co/docs/transformers.js/v3.8.1/)
- [Whisper Tiny ONNX model](https://huggingface.co/onnx-community/whisper-tiny)
- [sherpa-onnx WebAssembly documentation](https://k2-fsa.github.io/sherpa/onnx/wasm/)
- [MediaPipe Object Detector documentation](https://developers.google.com/edge/mediapipe/solutions/vision/object_detector)
- [Offline student experience](./OFFLINE_EXPERIENCE.md)
