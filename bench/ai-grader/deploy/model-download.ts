/**
 * Parallel, resumable model downloads (no dependencies; runs in Node 18+, browsers and Web Workers).
 *
 * Model weights are a few multi-GB files. One HTTP stream per file is slow from a CDN (the first Gemma 4 E4B
 * download took about 15 minutes for 5.5 GB). Here every large file is split into byte ranges and a shared pool
 * of connections fetches ranges from all files at once. Finished ranges are recorded by the sink, so an
 * interrupted download (closed laptop, school wifi) resumes where it stopped instead of starting over.
 *
 * Network I/O in JavaScript is already concurrent without threads; the pool size is the number of HTTP
 * requests in flight. In the browser, run this inside the grading Web Worker so the page never waits on it.
 *
 * Storage is pluggable (ChunkSink): a file on disk in Node (model-download-node.ts), the Origin Private File
 * System in the browser (model-download-opfs.ts), or memory in tests.
 */

export interface ChunkSink {
  /** Prepares storage for `total` bytes split into `chunkBytes` ranges; returns the indexes already complete. */
  open(total: number, chunkBytes: number): Promise<Set<number>>;
  /** Writes bytes at an absolute offset. Concurrent calls for different ranges must be safe. */
  write(offset: number, bytes: Uint8Array): Promise<void>;
  /** Records a finished range (for resume). */
  markDone(index: number): Promise<void>;
  /** Makes the file visible under its final name and removes resume bookkeeping. */
  finish(): Promise<void>;
  /** True if the final file already exists (nothing to download). */
  exists(): Promise<boolean>;
}

export interface DownloadJob {
  url: string;
  sink: ChunkSink;
  /** Known size in bytes (saves a probe request); otherwise probed. */
  size?: number;
}

export interface DownloadOptions {
  /** HTTP requests in flight across all files. Default 8. */
  connections?: number;
  /** Range size. Default 16 MiB (8 MiB is gentler on browser memory). */
  chunkBytes?: number;
  /** Files smaller than this download in one request. Default 2 x chunkBytes. */
  minParallelBytes?: number;
  /** Attempts per range before giving up. Default 4. */
  retries?: number;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (p: { loaded: number; total: number; file: string }) => void;
}

export interface DownloadReport {
  bytes: number;
  resumedBytes: number;
  ms: number;
  files: { url: string; bytes: number; chunks: number; parallel: boolean; skipped: boolean }[];
}

interface Probe {
  total: number | null;
  ranges: boolean;
  /** URL after redirects (signed CDN URL). Ranges go here directly. */
  finalUrl: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One-byte range request: tells whether ranges work, the total size and the redirect target. */
export async function probe(url: string, fetchFn: typeof fetch = fetch, signal?: AbortSignal): Promise<Probe> {
  const res = await fetchFn(url, { headers: { Range: "bytes=0-0" }, signal });
  const finalUrl = res.url || url;
  if (res.status === 206) {
    const m = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "");
    await res.body?.cancel().catch(() => {});
    return { total: m ? Number(m[1]) : null, ranges: m !== null, finalUrl };
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const len = res.headers.get("content-length");
  await res.body?.cancel().catch(() => {});
  return { total: len ? Number(len) : null, ranges: false, finalUrl };
}

/** Streams a whole response into the sink (servers without range support, small files). */
async function downloadWhole(url: string, sink: ChunkSink, fetchFn: typeof fetch, signal: AbortSignal | undefined, onBytes: (n: number) => void): Promise<number> {
  const res = await fetchFn(url, { signal });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  await sink.open(total, Math.max(total, 1));
  let offset = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    await sink.write(offset, value);
    offset += value.byteLength;
    onBytes(value.byteLength);
  }
  if (total && offset !== total) throw new Error(`short read for ${url}: ${offset} of ${total}`);
  await sink.markDone(0);
  await sink.finish();
  return offset;
}

interface Task {
  job: number;
  index: number;
  start: number;
  end: number; // inclusive
}

/**
 * Downloads every job. Large files go range by range through one shared pool, so a single huge file still uses
 * every connection and small files don't wait behind it. Throws if a range fails after all retries; calling again
 * resumes.
 */
export async function downloadAll(jobs: DownloadJob[], opts: DownloadOptions = {}): Promise<DownloadReport> {
  const fetchFn = opts.fetch ?? fetch;
  const connections = Math.max(1, opts.connections ?? 8);
  const chunkBytes = opts.chunkBytes ?? 16 * 1024 * 1024;
  const minParallel = opts.minParallelBytes ?? 2 * chunkBytes;
  const retries = opts.retries ?? 4;
  const t0 = performance.now();

  const state = await Promise.all(
    jobs.map(async (j) => {
      if (await j.sink.exists()) return { skipped: true, probe: null as Probe | null, done: new Set<number>(), chunks: 0, loaded: 0 };
      const p = j.size !== undefined && j.size < minParallel ? { total: j.size, ranges: false, finalUrl: j.url } : await probe(j.url, fetchFn, opts.signal);
      return { skipped: false, probe: p, done: new Set<number>(), chunks: 0, loaded: 0 };
    }),
  );
  const grandTotal = state.reduce((a, s, i) => a + (s.skipped ? 0 : (s.probe?.total ?? jobs[i].size ?? 0)), 0);
  let loaded = 0;
  let resumed = 0;
  const report = (file: string) => opts.onProgress?.({ loaded, total: grandTotal, file });

  // Plan ranges for parallel files, after loading what is already done.
  const tasks: Task[] = [];
  const whole: number[] = [];
  for (let i = 0; i < jobs.length; i++) {
    const s = state[i];
    if (s.skipped) continue;
    const total = s.probe!.total;
    if (!s.probe!.ranges || total === null || total < minParallel) {
      whole.push(i);
      continue;
    }
    s.chunks = Math.ceil(total / chunkBytes);
    s.done = await jobs[i].sink.open(total, chunkBytes);
    for (let c = 0; c < s.chunks; c++) {
      const start = c * chunkBytes;
      const end = Math.min(total, start + chunkBytes) - 1;
      if (s.done.has(c)) {
        resumed += end - start + 1;
        loaded += end - start + 1;
      } else tasks.push({ job: i, index: c, start, end });
    }
    s.loaded = 0;
  }
  // Interleave files so each one makes steady progress.
  tasks.sort((a, b) => a.index - b.index || a.job - b.job);

  const remaining = new Map<number, number>();
  for (const t of tasks) remaining.set(t.job, (remaining.get(t.job) ?? 0) + 1);

  async function fetchRange(t: Task): Promise<void> {
    const job = jobs[t.job];
    const s = state[t.job];
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetchFn(s.probe!.finalUrl, { headers: { Range: `bytes=${t.start}-${t.end}` }, signal: opts.signal });
        if ((res.status === 401 || res.status === 403 || res.status === 410) && attempt <= retries) {
          // Signed CDN URLs expire (about an hour on Hugging Face): resolve the redirect again.
          await res.body?.cancel().catch(() => {});
          s.probe = await probe(job.url, fetchFn, opts.signal);
          continue;
        }
        if (res.status !== 206) throw new Error(`expected 206, got ${res.status}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength !== t.end - t.start + 1) throw new Error(`range ${t.start}-${t.end}: got ${buf.byteLength} bytes`);
        await job.sink.write(t.start, buf);
        await job.sink.markDone(t.index);
        loaded += buf.byteLength;
        report(job.url);
        return;
      } catch (e) {
        if (opts.signal?.aborted || attempt >= retries) throw e;
        await sleep(250 * 2 ** (attempt - 1));
      }
    }
  }

  let next = 0;
  let failure: unknown = null;
  async function worker(): Promise<void> {
    while (failure === null) {
      const t = tasks[next++];
      if (!t) return;
      try {
        await fetchRange(t);
      } catch (e) {
        failure = e;
        return;
      }
      const left = remaining.get(t.job)! - 1;
      remaining.set(t.job, left);
      if (left === 0) await jobs[t.job].sink.finish();
    }
  }
  // Single-request files run alongside the range pool, each in its own slot.
  const wholeRuns = whole.map(async (i) => {
    const bytes = await downloadWhole(state[i].probe!.finalUrl, jobs[i].sink, fetchFn, opts.signal, (n) => {
      loaded += n;
      report(jobs[i].url);
    });
    state[i].loaded = bytes;
  });
  const results = await Promise.allSettled([...Array.from({ length: Math.min(connections, Math.max(1, tasks.length)) }, worker), ...wholeRuns]);
  if (failure !== null) throw failure;
  const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  if (rejected) throw rejected.reason;
  // Files whose ranges were all done before this call still need finishing.
  for (let i = 0; i < jobs.length; i++) {
    const s = state[i];
    if (!s.skipped && s.chunks > 0 && !remaining.has(i)) await jobs[i].sink.finish();
  }

  return {
    bytes: loaded - resumed,
    resumedBytes: resumed,
    ms: performance.now() - t0,
    files: jobs.map((j, i) => ({
      url: j.url,
      bytes: state[i].skipped ? 0 : (state[i].probe?.total ?? state[i].loaded),
      chunks: state[i].chunks,
      parallel: state[i].chunks > 0,
      skipped: state[i].skipped,
    })),
  };
}

/** Files transformers.js loads for a text-only model at one dtype (repo root configs + embed + decoder). */
export function modelFilesFor(paths: { path: string; size?: number }[], dtype: string, sessions = ["embed_tokens", "decoder_model_merged"]) {
  const onnx = new RegExp(`^onnx/(${sessions.join("|")})_${dtype.replace(/[^a-z0-9]/gi, "")}\\.onnx(_data(_\\d+)?)?$`);
  const root = /^[^/]+\.(json|jinja)$/;
  return paths.filter((p) => onnx.test(p.path) || (root.test(p.path) && !/^(\.|README)/.test(p.path)));
}

/** Lists a Hugging Face repo's files with sizes (the public tree API; send-credentials not needed). */
export async function listHubFiles(repo: string, fetchFn: typeof fetch = fetch, revision = "main"): Promise<{ path: string; size: number }[]> {
  const out: { path: string; size: number }[] = [];
  for (const dir of ["", "onnx"]) {
    const res = await fetchFn(`https://huggingface.co/api/models/${repo}/tree/${revision}${dir ? `/${dir}` : ""}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} listing ${repo}/${dir}`);
    for (const e of (await res.json()) as { type: string; path: string; size?: number; lfs?: { size: number } }[]) {
      if (e.type === "file") out.push({ path: e.path, size: e.lfs?.size ?? e.size ?? 0 });
    }
  }
  return out;
}
