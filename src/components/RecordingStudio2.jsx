"use strict";
import { runGradeAction } from "../utils/gradeActions";
import React from "react";
import FilesContext from "../context/fileContext";
import { calculateWaveformData } from "../utils/calculateWaveformData";

import { hexToRgb } from "../utils/hexToRgb";

import getCachedUrl from "../utils/getCachedUrl";
import UnitContext from "../context/unitContext";
import { uploadStudentSubmission } from "../utils/userSubmissionStorage";

import { getCurrentUser } from "aws-amplify/auth";
import { getAmplifyClient } from "../utils/amplifyClient";
import RecordingStudio2View from "./RecordingStudio2View";

export function RecordingStudio2({
  word,
  item,
  qk,
  setFeedback,
  setFileOperations,
  requestDefinition,
  feedback,
  isCorrect,
  onRecordingComplete,
  embedded,
  // (audioPath, audioUrl) => serverGrading.gradeAnswer(...) result. The
  // recording is graded against the unit's own word there; without it the
  // recording is saved ungraded.
  gradeRecording,
}) {
  // TODO: add a way to delete the recording
  // TODO: add a way to list multiple recordings
  // TODO: add a way to update the word with the recording,
  // TODO: upload to s3
  // TODO: when you
  // TODO: load from s3 audio context
  // TODO: a hidden input that allows you to upload a file
  // TODO: a hidden input that allows you to update the word phrase and pronunciation
  // if during the recording, you change the word, then it should update the word

  const [recording, setRecording] = React.useState(false);
  const [mediaRecorder, setMediaRecorder] = React.useState(null);
  const [audioBlob, setAudioBlob] = React.useState(null);
  const [waveformData, setWaveformData] = React.useState(null);
  const [error, setError] = React.useState(null);
  // const [objectUrl, setObjectUrl] = React.useState(null);
  const audioRef = React.useRef(null);
  const [isPlaying, setIsPlaying] = React.useState(false);
  // Active analyser for mic level monitoring
  const [recordingAnalyser, setRecordingAnalyser] = React.useState(null);
  // Track stream for cleanup
  const streamRef = React.useRef(null);

  const { audioFiles } = React.useContext(FilesContext);

  const mainColor =
    typeof document !== "undefined"
      ? getComputedStyle(document.documentElement)
          .getPropertyValue("--mui-palette-primary-main")
          .trim() || "#556cd6"
      : "#556cd6";

  console.log("FileManager.mainColor", mainColor);

  const rgbColor = hexToRgb(mainColor);
  const _r = rgbColor.r;
  const _g = rgbColor.g;
  const _b = rgbColor.b;

  console.log("audioFiles", audioFiles);

  // lookup pronunciation from input item
  const phrase = item?.phrase;
  const definition = item?.definition;
  const pronunciation = item?.pronunciation;

  const canvasRef = React.useRef(null);
  const audioContextRef = React.useRef(null);
  const sourceRef = React.useRef(null);
  const analyserRef = React.useRef(null);

  console.log(
    "_word, phrase, definition, pronunciation",
    phrase,
    definition,
    pronunciation,
  );

  const { grade, createGrade, saveGrade } = React.useContext(UnitContext);

  const {
    session: { identityId },
  } = React.useContext(FilesContext);

  const lookupWord = (phrase || "") + (pronunciation || "");
  const audioFile = audioFiles?.[lookupWord] ?? null;

  console.log("audioFile", audioFile);

  // The upload effect must only fire for a new audioBlob, so it reads everything else from the latest render
  const uploadContextRef = React.useRef({});
  React.useEffect(() => {
    uploadContextRef.current = {
      createGrade,
      definition,
      grade,
      identityId,
      onRecordingComplete,
      phrase,
      qk,
      requestDefinition,
      setFeedback,
    };
  });

  React.useEffect(() => {
    let cancelled = false;
    async function uploadSignAndVerifyAudio() {
      const {
        createGrade,
        definition,
        grade,
        identityId,
        onRecordingComplete,
        phrase,
        qk,
        requestDefinition,
        setFeedback,
      } = uploadContextRef.current;
      if (!audioBlob) return;
      setError(null);

      // Embedded mode: pass blob back to parent instead of uploading
      if (onRecordingComplete) {
        try {
          const waveform = await calculateWaveformData(audioBlob, 600);
          onRecordingComplete(audioBlob, waveform);
        } catch (err) {
          setError("Error processing recording: " + (err?.message || err));
        }
        return;
      }

      try {
        let gradeID = grade ? grade.id : null;
        if (!grade) {
          const _updatedGrade = await createGrade();
          gradeID = _updatedGrade.id;
        }
        const nodeKey = qk || "unknown";
        const uploadResult = await uploadStudentSubmission({
          file: audioBlob,
          gradeId: gradeID,
          nodeKey,
          fileType: "mp3",
          metadata: {
            phrase: phrase || "",
            definition: definition || "",
          },
        });
        const client = getAmplifyClient();
        const { username: owner } = await getCurrentUser();
        const { data: newFile, errors: fileErrors } =
          await client.models.File.create({
            path: uploadResult.path,
            owner,
            identityId,
            name: uploadResult.filename,
            size: audioBlob.size,
            mimeType: "audio/mp3",
            level: "PRIVATE",
          });
        if ((fileErrors && fileErrors.length > 0) || !newFile) {
          setError(fileErrors?.[0]?.message || "Failed to create File record");
          return;
        }
        if (gradeID) {
          // Grades are written by the backend, which checks the file is one
          // of the student's own uploads.
          await runGradeAction("addFiles", {
            gradeId: gradeID,
            files: [uploadResult.path],
            identityId,
          });
        }
        if (!gradeRecording) return;
        const url = await getCachedUrl(uploadResult.path);
        let feedbackData;
        try {
          const graded = await gradeRecording(uploadResult.path, url);
          if (graded?.error) throw new Error(graded.error);
          feedbackData = graded?.result;
        } catch (err) {
          setError(err?.message || "Audio transcription failed");
          return;
        }
        if (!cancelled && feedbackData) {
          setFeedback(feedbackData);
        }
      } catch (err) {
        setError(err?.message || "Audio upload/verification failed");
      }
    }
    uploadSignAndVerifyAudio();
    return () => {
      cancelled = true;
    };
  }, [audioBlob]);

  // let mediaRecorder = null;
  // if there are no audio files, then we need to create a new one
  const handlePlay = (e) => {
    // e.preventDefault();
    // e.stopPropagation();

    const audio = audioRef.current;

    if (!audio) {
      return;
    } else if (audio.srcObject) {
      const tracks = audio.srcObject.getTracks();
      tracks.forEach((track) => track.stop());
      audio.srcObject = null;
    }

    const audioContext = audioContextRef.current || new AudioContext();
    const source =
      sourceRef.current || audioContext.createMediaElementSource(audio);
    const analyser = analyserRef.current || audioContext.createAnalyser();

    sourceRef.current = source;
    audioContextRef.current = audioContext;
    analyserRef.current = analyser;

    source.connect(analyser);
    analyser.connect(audioContext.destination);

    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;

    const canvas = canvasRef.current;
    // const timeline = timelineRef.current;
    const canvasCtx = canvas.getContext("2d");
    // const timelineCtx = timeline.getContext('2d');
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    // const timelineDataArray = new Uint8Array(bufferLength);

    // setDataArray(dataArray);
    const draw = () => {
      requestAnimationFrame(draw);

      analyser.getByteFrequencyData(dataArray);
      // TODO make this white or black depending on if its light or dark mode
      canvasCtx.fillStyle = "rgb(255, 255, 255)";
      canvasCtx.fillRect(0, 0, canvas.width, canvas.height);

      const barWidth = (canvas.width / bufferLength) * 2.5;
      let barHeight;
      let x = 0;

      // Find the maximum value in the dataArray
      // Prevent division by zero when analyser returns silence (all zeros)
      const max = Math.max(...dataArray) || 1;

      // Reflect the canvas horizontally
      canvasCtx.scale(-1, 1);
      canvasCtx.translate(-canvas.width, 0);

      for (let i = 0; i < bufferLength; i++) {
        barHeight = ((dataArray[i] / max) * canvas.height) / 2;

        canvasCtx.fillStyle = `rgb(${barHeight + 100},${_g},${_b})`;
        canvasCtx.fillRect(
          canvas.width - (x + barWidth / 2),
          canvas.height / 2 - barHeight / 2,
          barWidth,
          barHeight,
        );

        x += barWidth + 1;
      }

      // Reset the canvas transformation
      canvasCtx.setTransform(1, 0, 0, 1, 0, 0);
    };

    draw();

    audioRef.current.load();
    audioRef.current.play();
    setIsPlaying(true);
  };

  const handlePause = (e) => {
    // e.preventDefault();
    // e.stopPropagation();
    audioRef.current.pause();
    setIsPlaying(false);
  };

  const handleEnded = () => {
    setIsPlaying(false);
  };

  const startRecording = async () => {
    if (recording || mediaRecorder) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mediaRecorderInstance = new MediaRecorder(stream);
      setMediaRecorder(mediaRecorderInstance);
      setRecording(true);
      const audioChunks = [];
      const audioContext = new AudioContext();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      source.connect(analyser);
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.8;
      setRecordingAnalyser(analyser);
      const canvas = canvasRef.current;
      const canvasCtx = canvas.getContext("2d");
      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      let stopped = false;
      mediaRecorderInstance.addEventListener("dataavailable", (event) => {
        audioChunks.push(event.data);
      });
      mediaRecorderInstance.addEventListener("stop", async () => {
        if (stopped) return;
        stopped = true;
        try {
          const _audioBlob = new Blob(audioChunks);
          setAudioBlob(_audioBlob);
          const waveform = await calculateWaveformData(_audioBlob, 600);
          setWaveformData(waveform);
        } catch (error) {
          setError("Error calculating waveform: " + (error?.message || error));
        }
        // Clean up audio context
        audioContext.close();
      });
      const draw = () => {
        if (!recording) return;
        requestAnimationFrame(draw);
        analyser.getByteFrequencyData(dataArray);
        canvasCtx.fillStyle = "rgb(255, 255, 255)";
        canvasCtx.fillRect(0, 0, canvas.width, canvas.height);
        const barWidth = (canvas.width / bufferLength) * 2.5;
        let barHeight;
        let x = 0;
        const max = Math.max(...dataArray) || 1;
        canvasCtx.save();
        canvasCtx.scale(-1, 1);
        canvasCtx.translate(-canvas.width, 0);
        for (let i = 0; i < bufferLength; i++) {
          barHeight = ((dataArray[i] / max) * canvas.height) / 2;
          canvasCtx.fillStyle = `rgb(${barHeight + 100},${_g},${_b})`;
          canvasCtx.fillRect(
            canvas.width - (x + barWidth / 2),
            canvas.height / 2 - barHeight / 2,
            barWidth,
            barHeight,
          );
          x += barWidth + 1;
        }
        canvasCtx.restore();
      };
      draw();
      mediaRecorderInstance.start();
    } catch (err) {
      setError(
        "Microphone access or recording failed: " + (err?.message || err),
      );
      setRecording(false);
      setMediaRecorder(null);
    }
  };

  const stopRecording = () => {
    if (!mediaRecorder) return;
    try {
      mediaRecorder.stop();
    } catch (err) {
      setError("Failed to stop recording: " + (err?.message || err));
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsPlaying(false);
    setRecording(false);
    setMediaRecorder(null);
    setRecordingAnalyser(null);
  };

  const doNothing = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const mediaRecorderRef = React.useRef(null);
  React.useEffect(() => {
    mediaRecorderRef.current = mediaRecorder;
  }, [mediaRecorder]);

  React.useEffect(() => {
    // Cleanup on unmount
    return () => {
      const activeRecorder = mediaRecorderRef.current;
      if (activeRecorder) {
        try {
          activeRecorder.stop();
        } catch {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  return (
    <RecordingStudio2View
      error={error}
      audioFile={audioFile}
      audioFiles={audioFiles}
      embedded={embedded}
      recording={recording}
      isPlaying={isPlaying}
      audioBlob={audioBlob}
      waveformData={waveformData}
      recordingAnalyser={recordingAnalyser}
      identityId={identityId}
      audioRef={audioRef}
      canvasRef={canvasRef}
      onPlay={handlePlay}
      onPause={handlePause}
      onEnded={handleEnded}
      onStartRecording={startRecording}
      onStopRecording={stopRecording}
    />
  );
}

// private renderLineWaveform(
//   channelData: Array<Float32Array | number[]>,
//   _options: WaveSurferOptions,
//   ctx: CanvasRenderingContext2D,
//   vScale: number,
// ) {
//   const drawChannel = (index: number) => {
//     const channel = channelData[index] || channelData[0]
//     const length = channel.length
//     const { height } = ctx.canvas
//     const halfHeight = height / 2
//     const hScale = ctx.canvas.width / length

//     ctx.moveTo(0, halfHeight)

//     let prevX = 0
//     let max = 0
//     for (let i = 0; i <= length; i++) {
//       const x = Math.round(i * hScale)

//       if (x > prevX) {
//         const h = Math.round(max * halfHeight * vScale) || 1
//         const y = halfHeight + h * (index === 0 ? -1 : 1)
//         ctx.lineTo(prevX, y)
//         prevX = x
//         max = 0
//       }

//       const value = Math.abs(channel[i] || 0)
//       if (value > max) max = value
//     }

//     ctx.lineTo(prevX, halfHeight)
//   }

//   ctx.beginPath()

//   drawChannel(0)
//   drawChannel(1)

//   ctx.fill()
//   ctx.closePath()
// }

// private renderWaveform(
//   channelData: Array<Float32Array | number[]>,
//   options: WaveSurferOptions,
//   ctx: CanvasRenderingContext2D,
// ) {
//   ctx.fillStyle = this.convertColorValues(options.waveColor)

//   // Custom rendering function
//   if (options.renderFunction) {
//     options.renderFunction(channelData, ctx)
//     return
//   }

//   // Vertical scaling
//   let vScale = options.barHeight || 1
//   if (options.normalize) {
//     const max = Array.from(channelData[0]).reduce((max, value) => Math.max(max, Math.abs(value)), 0)
//     vScale = max ? 1 / max : 1
//   }

//   // Render waveform as bars
//   if (options.barWidth || options.barGap || options.barAlign) {
//     this.renderBarWaveform(channelData, options, ctx, vScale)
//     return
//   }

//   // Render waveform as a polyline
//   this.renderLineWaveform(channelData, options, ctx, vScale)
// }

// private renderSingleCanvas(
//   data: Array<Float32Array | number[]>,
//   options: WaveSurferOptions,
//   width: number,
//   height: number,
//   offset: number,
//   canvasContainer: HTMLElement,
//   progressContainer: HTMLElement,
// ) {
//   const pixelRatio = window.devicePixelRatio || 1
//   const canvas = document.createElement('canvas')
//   canvas.width = Math.round(width * pixelRatio)
//   canvas.height = Math.round(height * pixelRatio)
//   canvas.style.width = `${width}px`
//   canvas.style.height = `${height}px`
//   canvas.style.left = `${Math.round(offset)}px`
//   canvasContainer.appendChild(canvas)

//   const ctx = canvas.getContext('2d') as CanvasRenderingContext2D

//   this.renderWaveform(data, options, ctx)

//   // Draw a progress canvas
//   if (canvas.width > 0 && canvas.height > 0) {
//     const progressCanvas = canvas.cloneNode() as HTMLCanvasElement
//     const progressCtx = progressCanvas.getContext('2d') as CanvasRenderingContext2D
//     progressCtx.drawImage(canvas, 0, 0)
//     // Set the composition method to draw only where the waveform is drawn
//     progressCtx.globalCompositeOperation = 'source-in'
//     progressCtx.fillStyle = this.convertColorValues(options.progressColor)
//     // This rectangle acts as a mask thanks to the composition method
//     progressCtx.fillRect(0, 0, canvas.width, canvas.height)
//     progressContainer.appendChild(progressCanvas)
//   }
// }
