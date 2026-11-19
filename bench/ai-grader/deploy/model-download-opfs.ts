/**
 * Browser storage for model-download.ts, in the Origin Private File System (OPFS).
 *
 * OpfsSink writes ranges at their offsets. Inside a dedicated Web Worker it uses a synchronous access handle,
 * which writes straight to disk, so every finished range survives a reload. On the main thread it falls back to
 * a writable stream, committed every few ranges (a writable only persists on close).
 *
 * OpfsModelCache is a transformers.js custom cache (`env.useCustomCache = true; env.customCache = cache`) over
 * the same files, so prefetched weights load without a second copy in Cache Storage. A file counts as cached
 * only once its `.part.json` resume manifest is gone.
 */
import { downloadAll, listHubFiles, modelFilesFor, type ChunkSink, type DownloadOptions, type DownloadReport } from "./model-download";

type Dir = any; // FileSystemDirectoryHandle (WebWorker lib types are not in this tsconfig)

async function dirFor(root: Dir, parts: string[], create: boolean): Promise<Dir | null> {
  let d = root;
  for (const p of parts) {
    try {
      d = await d.getDirectoryHandle(p, { create });
    } catch {
      return null;
    }
  }
  return d;
}

/** "https://huggingface.co/org/repo/resolve/main/onnx/x.onnx" -> ["huggingface.co", "org", ..., "x.onnx"]. */
export function opfsPathFor(url: string): string[] {
  const u = new URL(url);
  return [u.host, ...u.pathname.split("/").filter(Boolean)].map((s) => encodeURIComponent(decodeURIComponent(s)));
}

async function readJson(dir: Dir, name: string): Promise<any | null> {
  try {
    const f = await (await dir.getFileHandle(name)).getFile();
    return JSON.parse(await f.text());
  } catch {
    return null;
  }
}

async function writeJson(dir: Dir, name: string, value: unknown): Promise<void> {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(JSON.stringify(value));
  await w.close();
}

export class OpfsSink implements ChunkSink {
  private dir: Dir = null;
  private handle: any = null;
  private sync: any = null;
  private writable: any = null;
  private done = new Set<number>();
  private committed = new Set<number>();
  private meta: { total: number; chunkBytes: number } | null = null;
  private saving: Promise<void> = Promise.resolve();
  private readonly name: string;
  private readonly dirParts: string[];

  constructor(
    private readonly root: Dir,
    path: string[],
    private readonly commitEvery = 8,
  ) {
    this.name = path[path.length - 1];
    this.dirParts = path.slice(0, -1);
  }

  private get manifest() {
    return `${this.name}.part.json`;
  }

  async exists(): Promise<boolean> {
    const dir = await dirFor(this.root, this.dirParts, false);
    if (!dir) return false;
    try {
      await dir.getFileHandle(this.name);
    } catch {
      return false;
    }
    return (await readJson(dir, this.manifest)) === null;
  }

  async open(total: number, chunkBytes: number): Promise<Set<number>> {
    this.dir = await dirFor(this.root, this.dirParts, true);
    this.handle = await this.dir.getFileHandle(this.name, { create: true });
    this.meta = { total, chunkBytes };
    const m = await readJson(this.dir, this.manifest);
    const size = (await this.handle.getFile()).size;
    this.done = m && m.total === total && m.chunkBytes === chunkBytes && size === total ? new Set(m.done) : new Set();
    this.committed = new Set(this.done);
    if (!this.done.size) await writeJson(this.dir, this.manifest, { ...this.meta, done: [] });
    if (typeof this.handle.createSyncAccessHandle === "function") {
      this.sync = await this.handle.createSyncAccessHandle();
      if (!this.done.size) this.sync.truncate(total);
    } else {
      this.writable = await this.handle.createWritable({ keepExistingData: this.done.size > 0 });
      if (!this.done.size) await this.writable.truncate(total);
    }
    return new Set(this.done);
  }

  async write(offset: number, bytes: Uint8Array): Promise<void> {
    if (this.sync) {
      let written = 0;
      while (written < bytes.byteLength) written += this.sync.write(bytes.subarray(written), { at: offset + written });
    } else {
      await this.writable.write({ type: "write", position: offset, data: bytes });
    }
  }

  markDone(index: number): Promise<void> {
    this.done.add(index);
    this.saving = this.saving.then(async () => {
      if (this.sync) {
        this.sync.flush();
        this.committed = new Set(this.done);
      } else if (this.done.size - this.committed.size >= this.commitEvery) {
        // A writable stream only reaches the file on close: commit, then record what is now on disk.
        await this.writable.close();
        this.committed = new Set(this.done);
        this.writable = await this.handle.createWritable({ keepExistingData: true });
      } else return;
      await writeJson(this.dir, this.manifest, { ...this.meta, done: [...this.committed] });
    });
    return this.saving;
  }

  async finish(): Promise<void> {
    await this.saving;
    if (this.sync) {
      this.sync.flush();
      this.sync.close();
    } else await this.writable.close();
    await this.dir.removeEntry(this.manifest).catch(() => {});
  }
}

/** transformers.js custom cache over OPFS. Keys are the remote URLs transformers.js uses in the browser. */
export class OpfsModelCache {
  constructor(private readonly root: Dir) {}

  static async open(folder = "models"): Promise<OpfsModelCache> {
    const storage: any = (globalThis as any).navigator?.storage;
    if (!storage?.getDirectory) throw new Error("OPFS is not available");
    await storage.persist?.().catch(() => false); // ask the browser not to evict multi-GB weights
    return new OpfsModelCache(await (await storage.getDirectory()).getDirectoryHandle(folder, { create: true }));
  }

  sinkFor(url: string): OpfsSink {
    return new OpfsSink(this.root, opfsPathFor(url));
  }

  async match(request: string): Promise<Response | undefined> {
    const path = opfsPathFor(request);
    if (!(await this.sinkFor(request).exists())) return undefined;
    const dir = await dirFor(this.root, path.slice(0, -1), false);
    const file: File = await (await dir.getFileHandle(path[path.length - 1])).getFile();
    return new Response(file, { headers: { "content-length": String(file.size) } });
  }

  async put(request: string, response: Response, progress?: (d: { progress: number; loaded: number; total: number }) => void): Promise<void> {
    const sink = this.sinkFor(request);
    const total = Number(response.headers.get("content-length") ?? 0);
    await sink.open(total, Math.max(total, 1));
    let offset = 0;
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      await sink.write(offset, value);
      offset += value.byteLength;
      progress?.({ progress: total ? (100 * offset) / total : 0, loaded: offset, total });
    }
    await sink.markDone(0);
    await sink.finish();
  }

  async delete(request: string): Promise<boolean> {
    const path = opfsPathFor(request);
    const dir = await dirFor(this.root, path.slice(0, -1), false);
    if (!dir) return false;
    await dir.removeEntry(`${path[path.length - 1]}.part.json`).catch(() => {});
    return dir.removeEntry(path[path.length - 1]).then(
      () => true,
      () => false,
    );
  }

  /**
   * Prefetches a text-only model (repo configs, embed and decoder weights for one dtype) with parallel ranges.
   * `host` lets production point at its own CDN mirror with the same path layout.
   */
  async prefetch(repo: string, dtype: string, opts: DownloadOptions & { host?: string } = {}): Promise<DownloadReport> {
    const host = (opts.host ?? "https://huggingface.co/").replace(/\/?$/, "/");
    const files = modelFilesFor(await listHubFiles(repo, opts.fetch ?? fetch), dtype);
    return downloadAll(
      files.map((f) => {
        const url = `${host}${repo}/resolve/main/${f.path}`;
        return { url, size: f.size, sink: this.sinkFor(url) };
      }),
      opts,
    );
  }
}
