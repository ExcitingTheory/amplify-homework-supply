import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { downloadAll, modelFilesFor } from "../deploy/model-download";
import { NodeFileSink } from "../deploy/model-download-node";

const BIG = randomBytes(5_000_123);
const SMALL = Buffer.from('{"model_type":"gemma4"}');
const sha = (b: Uint8Array) => createHash("sha1").update(b).digest("hex");

let server: Server;
let base = "";
const log: { path: string; range: string | null }[] = [];
const failOnce = new Set<string>(); // "path|range" to fail with 500 the first time
const forbidOnce = new Set<string>(); // ranges answered 403 once (expired signed URL)

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    const range = req.headers.range ?? null;
    log.push({ path: url.pathname, range });
    if (url.pathname === "/redirect") {
      res.writeHead(302, { location: "/big" });
      return res.end();
    }
    const body = url.pathname === "/small" ? SMALL : BIG;
    const key = `${url.pathname}|${range}`;
    if (failOnce.has(key)) {
      failOnce.delete(key);
      res.writeHead(500);
      return res.end();
    }
    if (forbidOnce.has(key)) {
      forbidOnce.delete(key);
      res.writeHead(403);
      return res.end();
    }
    const m = range && url.pathname !== "/norange" ? /bytes=(\d+)-(\d+)/.exec(range) : null;
    if (m) {
      const start = Number(m[1]);
      const end = Math.min(Number(m[2]), body.length - 1);
      res.writeHead(206, { "content-range": `bytes ${start}-${end}/${body.length}`, "content-length": end - start + 1 });
      return res.end(body.subarray(start, end + 1));
    }
    res.writeHead(200, { "content-length": body.length });
    res.end(body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const tmp = () => mkdtempSync(join(tmpdir(), "dl-"));
const CHUNK = 256 * 1024;

describe("downloadAll", () => {
  it("fetches a large file as parallel ranges and a small one in one request", async () => {
    const dir = tmp();
    log.length = 0;
    const r = await downloadAll(
      [
        { url: `${base}/big`, sink: new NodeFileSink(join(dir, "big.bin")) },
        { url: `${base}/small`, size: SMALL.length, sink: new NodeFileSink(join(dir, "config.json")) },
      ],
      { connections: 4, chunkBytes: CHUNK },
    );
    expect(sha(readFileSync(join(dir, "big.bin")))).toBe(sha(BIG));
    expect(readFileSync(join(dir, "config.json")).toString()).toBe(SMALL.toString());
    expect(existsSync(join(dir, "big.bin.part.json"))).toBe(false);
    expect(r.files[0]).toMatchObject({ parallel: true, chunks: Math.ceil(BIG.length / CHUNK) });
    expect(r.files[1]).toMatchObject({ parallel: false });
    expect(r.bytes).toBe(BIG.length + SMALL.length);
    // probe + one request per range for the big file; one plain GET for the small one
    expect(log.filter((l) => l.path === "/big").length).toBe(1 + Math.ceil(BIG.length / CHUNK));
    expect(log.filter((l) => l.path === "/small" && l.range === null).length).toBe(1);
  });

  it("follows redirects, retries failed ranges and re-resolves an expired signed URL", async () => {
    const dir = tmp();
    failOnce.add(`/big|bytes=${CHUNK}-${2 * CHUNK - 1}`);
    forbidOnce.add(`/big|bytes=${2 * CHUNK}-${3 * CHUNK - 1}`);
    await downloadAll([{ url: `${base}/redirect`, sink: new NodeFileSink(join(dir, "big.bin")) }], { connections: 3, chunkBytes: CHUNK });
    expect(sha(readFileSync(join(dir, "big.bin")))).toBe(sha(BIG));
    expect(failOnce.size + forbidOnce.size).toBe(0);
  });

  it("resumes: only missing ranges are fetched", async () => {
    const dir = tmp();
    const path = join(dir, "big.bin");
    const chunks = Math.ceil(BIG.length / CHUNK);
    const doneIdx = Array.from({ length: chunks }, (_, i) => i).filter((i) => i % 2 === 0);
    // A previous run that finished the even ranges, then stopped.
    const part = Buffer.alloc(BIG.length);
    for (const i of doneIdx) BIG.copy(part, i * CHUNK, i * CHUNK, Math.min(BIG.length, (i + 1) * CHUNK));
    writeFileSync(`${path}.part`, part);
    writeFileSync(`${path}.part.json`, JSON.stringify({ total: BIG.length, chunkBytes: CHUNK, done: doneIdx }));
    log.length = 0;
    const r = await downloadAll([{ url: `${base}/big`, sink: new NodeFileSink(path) }], { connections: 4, chunkBytes: CHUNK });
    expect(sha(readFileSync(path))).toBe(sha(BIG));
    expect(log.filter((l) => l.range !== "bytes=0-0").length).toBe(chunks - doneIdx.length);
    expect(r.resumedBytes).toBeGreaterThan(0);
  });

  it("falls back to one stream when the server ignores ranges, and skips finished files", async () => {
    const dir = tmp();
    const path = join(dir, "big.bin");
    const r1 = await downloadAll([{ url: `${base}/norange`, sink: new NodeFileSink(path) }], { connections: 4, chunkBytes: CHUNK });
    expect(sha(readFileSync(path))).toBe(sha(BIG));
    expect(r1.files[0].parallel).toBe(false);
    log.length = 0;
    const r2 = await downloadAll([{ url: `${base}/norange`, sink: new NodeFileSink(path) }], { connections: 4, chunkBytes: CHUNK });
    expect(r2.files[0].skipped).toBe(true);
    expect(log.length).toBe(0);
  });

  it("fails after the retry limit and leaves a resumable part file", async () => {
    const dir = tmp();
    const path = join(dir, "big.bin");
    const bad = `/big|bytes=${CHUNK}-${2 * CHUNK - 1}`;
    for (let i = 0; i < 2; i++) failOnce.add(bad); // the Set holds one entry; retries=1 means one attempt
    await expect(downloadAll([{ url: `${base}/big`, sink: new NodeFileSink(path) }], { connections: 2, chunkBytes: CHUNK, retries: 1 })).rejects.toThrow();
    expect(existsSync(`${path}.part`)).toBe(true);
    await downloadAll([{ url: `${base}/big`, sink: new NodeFileSink(path) }], { connections: 2, chunkBytes: CHUNK });
    expect(sha(readFileSync(path))).toBe(sha(BIG));
  });
});

describe("modelFilesFor", () => {
  it("keeps configs and the text-only weights for one dtype", () => {
    const paths = [
      "config.json",
      "tokenizer.json",
      "chat_template.jinja",
      "README.md",
      ".gitattributes",
      "onnx/embed_tokens_q4.onnx",
      "onnx/embed_tokens_q4.onnx_data",
      "onnx/decoder_model_merged_q4.onnx",
      "onnx/decoder_model_merged_q4.onnx_data",
      "onnx/decoder_model_merged_q4.onnx_data_1",
      "onnx/decoder_model_merged_q4f16.onnx",
      "onnx/vision_encoder_q4.onnx",
      "onnx/audio_encoder_q4.onnx_data",
    ].map((path) => ({ path }));
    expect(modelFilesFor(paths, "q4").map((p) => p.path)).toEqual([
      "config.json",
      "tokenizer.json",
      "chat_template.jinja",
      "onnx/embed_tokens_q4.onnx",
      "onnx/embed_tokens_q4.onnx_data",
      "onnx/decoder_model_merged_q4.onnx",
      "onnx/decoder_model_merged_q4.onnx_data",
      "onnx/decoder_model_merged_q4.onnx_data_1",
    ]);
  });
});
