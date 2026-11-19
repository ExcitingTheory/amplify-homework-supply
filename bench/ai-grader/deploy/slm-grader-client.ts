/**
 * Main-thread handle for the small-model grading worker (sketch; not wired into the app).
 *
 *   const grader = new SlmGraderClient({ model: "onnx-community/gemma-4-E4B-it-ONNX" }, (p) => showProgress(p));
 *   await grader.ready;                          // download (parallel, resumable) + load, all in the worker
 *   grader.prepare(assignmentQuestions);         // background: precompute each question's prefix state
 *   const r = await grader.grade(questionKey, { ...question, studentAnswer });
 *
 * Suggested place in the app: src/offline/AIRouter.ts, as the offline grader for open-ended answers when the
 * device can run it (WebGPU and enough storage), with the decision model as the fallback. Results should be
 * re-graded online on reconnect, as offline grades are today.
 */
import type { ReferenceSet } from "../src/grader/references";
import type { SlmItem } from "../src/grader/slm";
import type { FromWorker, QuestionSpec, SlmInit, SlmReady, SlmResult, ToWorker } from "./slm-protocol";

export class SlmGraderClient {
  readonly ready: Promise<SlmReady>;
  private readonly worker: Worker;
  private seq = 0;
  private readonly pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

  constructor(init: SlmInit, onProgress?: (p: { stage: "download" | "load"; loaded: number; total: number }) => void, worker?: Worker) {
    this.worker = worker ?? new Worker(new URL("./slm-grader.worker.ts", import.meta.url), { type: "module" });
    let resolveReady!: (r: SlmReady) => void;
    let rejectReady!: (e: Error) => void;
    this.ready = new Promise((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "progress") onProgress?.(m);
      else if (m.type === "ready") resolveReady(m.ready);
      else if (m.type === "error" && m.id === undefined) rejectReady(new Error(m.message));
      else if ("id" in m && m.id !== undefined) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.type === "error") p.reject(new Error(m.message));
        else p.resolve(m.type === "result" ? m.result : m);
      }
    };
    this.send({ type: "init", init });
  }

  private send(m: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private call<T>(make: (id: number) => ToWorker, transfer: Transferable[] = []): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send(make(id), transfer);
    });
  }

  /** Grades one answer. `key` identifies the question (and language) so its prepared state is reused. */
  grade(key: string, item: SlmItem, set?: ReferenceSet): Promise<SlmResult> {
    return this.call((id) => ({ type: "grade", id, key, item, set }));
  }

  /** Precomputes question prefix states in the background; grading requests are served first. */
  prepare(questions: QuestionSpec[]): Promise<{ keys: string[]; ms: number; bytes: number }> {
    return this.call((id) => ({ type: "prepare", id, questions }));
  }

  /** Installs a state computed elsewhere (e.g. on a server); rejected unless it matches model, dtype and prefix. */
  loadState(question: QuestionSpec, bytes: ArrayBuffer): Promise<void> {
    return this.call((id) => ({ type: "loadState", id, question, bytes }), [bytes]);
  }

  evict(keys?: string[]) {
    this.send({ type: "evict", keys });
  }

  terminate() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("grader terminated"));
    this.pending.clear();
  }
}
