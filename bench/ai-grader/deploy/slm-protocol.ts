/**
 * Messages between the page and the small-model grading worker (deploy/slm-grader.worker.ts).
 * Kept free of runtime code so both sides import it.
 */
import type { ReferenceSet } from "../src/grader/references";
import type { SlmItem, SlmLabel, SlmLayout } from "../src/grader/slm";

export interface SlmInit {
  /** Hugging Face repo id (or the same path on `host`). */
  model: string;
  /** "auto" picks WebGPU when an adapter is available, otherwise WebAssembly on the CPU. */
  device?: "auto" | "webgpu" | "wasm";
  /** Default: q4f16 on WebGPU when the GPU supports fp16 shaders, otherwise q4. */
  dtype?: string;
  layout?: SlmLayout;
  /** Model file host with the Hugging Face path layout, for a CDN mirror. Default https://huggingface.co/. */
  host?: string;
  /** Parallel download connections. Default 6 (browsers cap HTTP/1.1 connections per host at 6). */
  connections?: number;
  /** Byte budget for cached question states before the least recently used are freed. Default 512 MB. */
  stateBudgetBytes?: number;
}

export type QuestionSpec = { key: string; item: Omit<SlmItem, "studentAnswer">; set?: ReferenceSet };

export type ToWorker =
  | { type: "init"; init: SlmInit }
  | { type: "prepare"; id: number; questions: QuestionSpec[] }
  | { type: "grade"; id: number; key: string; item: SlmItem; set?: ReferenceSet }
  | { type: "loadState"; id: number; question: QuestionSpec; bytes: ArrayBuffer }
  | { type: "evict"; keys?: string[] };

export interface SlmResult {
  verdict: SlmLabel;
  score: number;
  confidence: number;
  proba: number[];
  /** Time in the worker for this answer, ms (excludes queueing behind other jobs). */
  ms: number;
  cachedTokens: number;
  newTokens: number;
}

export interface SlmReady {
  device: "webgpu" | "wasm";
  dtype: string;
  loadMs: number;
  downloadedBytes: number;
  downloadMs: number;
}

export type FromWorker =
  | { type: "progress"; stage: "download" | "load"; loaded: number; total: number }
  | { type: "ready"; ready: SlmReady }
  | { type: "result"; id: number; result: SlmResult }
  | { type: "prepared"; id: number; keys: string[]; ms: number; bytes: number }
  | { type: "loaded"; id: number; key: string }
  | { type: "error"; id?: number; message: string };
