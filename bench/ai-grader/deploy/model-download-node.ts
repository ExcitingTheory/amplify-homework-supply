/**
 * Node storage for model-download.ts: ranges are written into `<file>.part` at their offsets, finished range
 * indexes go to `<file>.part.json`, and the file is renamed into place when complete. Laid out where
 * transformers.js's file cache looks (`<cacheDir>/<repo>/<file>`), so a prefetched model loads with no download.
 */
import { mkdir, open, readFile, rename, rm, stat, writeFile, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";
import { downloadAll, listHubFiles, modelFilesFor, type ChunkSink, type DownloadOptions, type DownloadReport } from "./model-download";

export class NodeFileSink implements ChunkSink {
  private fh: FileHandle | null = null;
  private done = new Set<number>();
  private meta: { total: number; chunkBytes: number } | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(readonly path: string) {}

  private get part() {
    return `${this.path}.part`;
  }
  private get manifest() {
    return `${this.path}.part.json`;
  }

  async exists(): Promise<boolean> {
    return stat(this.path).then(
      () => true,
      () => false,
    );
  }

  async open(total: number, chunkBytes: number): Promise<Set<number>> {
    await mkdir(dirname(this.path), { recursive: true });
    this.meta = { total, chunkBytes };
    try {
      const m = JSON.parse(await readFile(this.manifest, "utf8"));
      // Resume only if the plan matches; otherwise start the file over.
      if (m.total === total && m.chunkBytes === chunkBytes && (await stat(this.part)).size === total) this.done = new Set(m.done);
    } catch {
      this.done = new Set();
    }
    this.fh = await open(this.part, this.done.size ? "r+" : "w+");
    if (!this.done.size) await this.fh.truncate(total);
    return new Set(this.done);
  }

  async write(offset: number, bytes: Uint8Array): Promise<void> {
    let written = 0;
    while (written < bytes.byteLength) {
      const { bytesWritten } = await this.fh!.write(bytes, written, bytes.byteLength - written, offset + written);
      written += bytesWritten;
    }
  }

  markDone(index: number): Promise<void> {
    this.done.add(index);
    // Serialize manifest writes; a crash between data and manifest only means one range is fetched again.
    this.saving = this.saving.then(() => writeFile(this.manifest, JSON.stringify({ ...this.meta, done: [...this.done] })));
    return this.saving;
  }

  async finish(): Promise<void> {
    await this.saving;
    await this.fh?.sync();
    await this.fh?.close();
    this.fh = null;
    await rename(this.part, this.path);
    await rm(this.manifest, { force: true });
  }
}

/**
 * Downloads a text-only model's files for one dtype straight into transformers.js's file cache.
 * `cacheDir` is `env.cacheDir` of the transformers.js build that will load it.
 */
export async function prefetchModel(repo: string, dtype: string, cacheDir: string, opts: DownloadOptions & { sessions?: string[] } = {}): Promise<DownloadReport> {
  const fetchFn = opts.fetch ?? fetch;
  const files = modelFilesFor(await listHubFiles(repo, fetchFn), dtype, opts.sessions);
  return downloadAll(
    files.map((f) => ({ url: `https://huggingface.co/${repo}/resolve/main/${f.path}`, size: f.size, sink: new NodeFileSink(join(cacheDir, repo, f.path)) })),
    opts,
  );
}
