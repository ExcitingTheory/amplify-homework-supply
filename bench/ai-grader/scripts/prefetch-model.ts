/**
 * Downloads a model into transformers.js's file cache with parallel, resumable range requests.
 *
 *   scripts/with-transformers-v4.sh npx tsx scripts/prefetch-model.ts --model=onnx-community/Qwen3.5-4B-ONNX --dtype=q4 --connections=8
 *
 * Run it under the transformers.js build that will load the model (its env.cacheDir is the target).
 * Interrupt and rerun to resume. Prints throughput, so it doubles as the download benchmark.
 */
import { prefetchModel } from "../deploy/model-download-node";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.length ? v.join("=") : "true"];
    }),
);
const repo = args.model ?? "onnx-community/Qwen3.5-4B-ONNX";
const dtype = args.dtype ?? "q4";
const tf: any = await import("@huggingface/transformers");
const cacheDir: string = args["cache-dir"] ?? tf.env.cacheDir;
let last = 0;
const report = await prefetchModel(repo, dtype, cacheDir, {
  connections: Number(args.connections ?? 8),
  // Single-file models (e.g. Qwen3 0.6B) use --sessions=model; the default is the text-only pair.
  ...(args.sessions ? { sessions: String(args.sessions).split(",") } : {}),
  chunkBytes: Number(args["chunk-mb"] ?? 16) * 1024 * 1024,
  onProgress: ({ loaded, total }) => {
    const now = Date.now();
    if (now - last > 5000) {
      last = now;
      console.log(`  ${(loaded / 1e9).toFixed(2)} / ${(total / 1e9).toFixed(2)} GB`);
    }
  },
});
const mbps = report.bytes / 1e6 / (report.ms / 1000);
console.log(
  `${repo} (${dtype}) -> ${cacheDir}: ${(report.bytes / 1e9).toFixed(2)} GB in ${(report.ms / 1000).toFixed(0)} s (${mbps.toFixed(1)} MB/s), ` +
    `${(report.resumedBytes / 1e9).toFixed(2)} GB resumed, ${report.files.filter((f) => f.skipped).length} files already cached`,
);
