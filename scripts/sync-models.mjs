#!/usr/bin/env node
/**
 * Copies the model files that students' devices download (the search
 * embedding model, the ONNX runtime it runs on, and the offline tutor model)
 * from their upstream sources to this app's storage bucket, where the CDN
 * serves them under models/. Devices then only talk to our own CDN.
 *
 * Every source is pinned to an exact revision and every file is hashed.
 * src/offline/modelManifest.json records what was copied (paths, sizes,
 * SHA-256 and the integrity hashes WebLLM checks), and the app loads exactly
 * those files. See docs/ON_DEVICE_MODELS.md.
 *
 * Usage:
 *   node scripts/sync-models.mjs                    copy everything to the sandbox bucket
 *   node scripts/sync-models.mjs --bucket <name>    copy to a deployed branch's bucket
 *   node scripts/sync-models.mjs --manifest-only    write the manifest, upload nothing
 *   node scripts/sync-models.mjs --check            list what the bucket is missing
 *   node scripts/sync-models.mjs --only embedding,onnx
 *                                                   just these sources (embedding, onnx, tutor)
 *   Options: --profile <aws profile>  --region <region>
 *
 * Downloads are kept in ~/.cache/homework-supply-models, so a rerun only
 * fetches what is missing, and an upload is skipped when the bucket already
 * holds the same bytes. The tutor model is about 2.2 GB.
 *
 * To move a source to a new revision: change it in SOURCES, run with
 * --manifest-only, review the manifest diff, sync each branch's bucket, then
 * deploy. Old revisions stay in the bucket until you delete them.
 */

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const MANIFEST_PATH = join(ROOT, "src/offline/modelManifest.json");
const CACHE_DIR = join(homedir(), ".cache", "homework-supply-models");
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const UPLOAD_CONCURRENCY = 4;

export const SOURCES = {
  embedding: {
    kind: "huggingface",
    repo: "Xenova/all-MiniLM-L6-v2",
    revision: "751bff37182d3f1213fa05d7196b954e230abad9",
    dtype: "q8",
    // What transformers.js loads for a q8 feature-extraction pipeline.
    files: [
      "config.json",
      "special_tokens_map.json",
      "tokenizer.json",
      "tokenizer_config.json",
      "onnx/model_quantized.onnx",
    ],
  },
  onnx: {
    kind: "package",
    package: "@huggingface/transformers",
    // The ONNX runtime transformers.js loads at run time (wasmPaths).
    files: ["dist/ort-wasm-simd-threaded.jsep.mjs", "dist/ort-wasm-simd-threaded.jsep.wasm"],
  },
  tutor: {
    kind: "webllm",
    modelId: "Phi-3.5-mini-instruct-q4f16_1-MLC",
    repo: "mlc-ai/Phi-3.5-mini-instruct-q4f16_1-MLC",
    revision: "206a7da25b5efbef7b50502993367fcb05183a1d",
    exclude: [".gitattributes", "README.md"],
    lib: {
      repo: "mlc-ai/binary-mlc-llm-libs",
      commit: "5b7251f3bdce957be2a7bf73a6f6c560d9874df4",
      // Must match modelVersion and this model's model_lib in the installed
      // @mlc-ai/web-llm; the script checks before it copies anything.
      path: "web-llm-models/v0_2_84/base/Phi-3.5-mini-instruct-q4f16_1_cs1k-webgpu.wasm",
    },
  },
};

// ── Small helpers (exported for tests) ──────────────────────────────────────

const CONTENT_TYPES = {
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".txt": "text/plain; charset=utf-8",
};

export function contentTypeFor(file) {
  const match = /\.[a-z0-9]+$/i.exec(file);
  return (match && CONTENT_TYPES[match[0].toLowerCase()]) || "application/octet-stream";
}

/** Subresource Integrity form of a hex SHA-256, as WebLLM expects it. */
export function sriFromHex(hex) {
  return `sha256-${Buffer.from(hex, "hex").toString("base64")}`;
}

/** Keys are relative to the bucket's models/ folder, like the CDN paths. */
export function hfPrefix(repo, revision) {
  return `hf/${repo}/resolve/${revision}/`;
}

export function libKey(lib) {
  return `webllm-libs/${lib.commit}/${lib.path.replace(/^web-llm-models\//, "")}`;
}

export function parseArgs(argv) {
  const options = { only: Object.keys(SOURCES), manifestOnly: false, check: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (!next || next.startsWith("--")) throw new Error(`${arg} needs a value`);
      return next;
    };
    if (arg === "--manifest-only") options.manifestOnly = true;
    else if (arg === "--check") options.check = true;
    else if (arg === "--bucket") options.bucket = value();
    else if (arg === "--profile") options.profile = value();
    else if (arg === "--region") options.region = value();
    else if (arg === "--only") {
      options.only = value().split(",").map((name) => name.trim()).filter(Boolean);
      const unknown = options.only.filter((name) => !SOURCES[name]);
      if (unknown.length) throw new Error(`--only takes ${Object.keys(SOURCES).join(", ")}; not ${unknown.join(", ")}`);
    } else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (options.manifestOnly && options.check) throw new Error("--manifest-only and --check do different things; pick one");
  return options;
}

/** Sections for the sources that ran replace the old ones; the rest stay. */
export function mergeManifest(existing, sections) {
  const merged = { ...(existing ?? {}), ...sections };
  merged.note = "Generated by scripts/sync-models.mjs. Do not edit by hand.";
  return Object.fromEntries(Object.keys(merged).sort().map((key) => [key, merged[key]]));
}

// ── Sources ─────────────────────────────────────────────────────────────────

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function huggingFaceFiles(source, select) {
  const info = await fetchJson(
    `https://huggingface.co/api/models/${source.repo}/revision/${source.revision}?blobs=true`,
  );
  if (info.sha !== source.revision) {
    throw new Error(`${source.repo}: asked for ${source.revision}, Hugging Face answered ${info.sha}`);
  }
  const siblings = new Map(info.siblings.map((s) => [s.rfilename, s]));
  const names = select(Array.from(siblings.keys()));
  const missing = names.filter((name) => !siblings.has(name));
  if (missing.length) throw new Error(`${source.repo}@${source.revision} has no ${missing.join(", ")}`);
  const prefix = hfPrefix(source.repo, source.revision);
  return names.map((name) => {
    const sibling = siblings.get(name);
    return {
      name,
      key: prefix + name,
      url: `https://huggingface.co/${source.repo}/resolve/${source.revision}/${name}`,
      size: sibling.size,
      // Only large (LFS) files come with a SHA-256; the rest are hashed here.
      sha256: sibling.lfs?.sha256 ?? null,
    };
  });
}

function packageVersion(name) {
  return JSON.parse(readFileSync(join(ROOT, "node_modules", name, "package.json"), "utf8")).version;
}

function assertWebLlmMatches(source) {
  const lib = join(ROOT, "node_modules/@mlc-ai/web-llm/lib/index.js");
  const text = readFileSync(lib, "utf8");
  const [, libVersion, file] = /^web-llm-models\/(.+)\/([^/]+)$/.exec(source.lib.path) ?? [];
  if (!text.includes(`modelVersion = "${libVersion}"`) || !text.includes(`/${file}"`)) {
    throw new Error(
      `The installed @mlc-ai/web-llm (${packageVersion("@mlc-ai/web-llm")}) does not use ${source.lib.path}. ` +
        "Update tutor.lib in SOURCES to the model_lib it expects.",
    );
  }
  if (!text.includes(`model_id: "${source.modelId}"`)) {
    throw new Error(`The installed @mlc-ai/web-llm has no prebuilt model ${source.modelId}`);
  }
}

async function plan(name) {
  const source = SOURCES[name];
  if (source.kind === "huggingface") {
    return { name, source, files: await huggingFaceFiles(source, () => source.files) };
  }
  if (source.kind === "package") {
    const version = packageVersion(source.package);
    return {
      name,
      source,
      version,
      files: source.files.map((file) => {
        const path = join(ROOT, "node_modules", source.package, file);
        const base = file.split("/").pop();
        return { name: base, key: `transformers-js/${version}/${base}`, localPath: path, size: statSync(path).size, sha256: null };
      }),
    };
  }
  if (source.kind === "webllm") {
    assertWebLlmMatches(source);
    const files = await huggingFaceFiles(source, (all) => all.filter((file) => !source.exclude.includes(file)));
    const lib = {
      name: source.lib.path.split("/").pop(),
      key: libKey(source.lib),
      url: `https://raw.githubusercontent.com/${source.lib.repo}/${source.lib.commit}/${source.lib.path}`,
      size: null,
      sha256: null,
    };
    return { name, source, files, lib };
  }
  throw new Error(`Unknown source kind ${source.kind}`);
}

// ── Local copies ────────────────────────────────────────────────────────────

async function hashFile(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

/** A verified local copy of the file, downloading it when needed. */
async function ensureLocal(file, log) {
  if (file.localPath) {
    file.sha256 = await hashFile(file.localPath);
    return file.localPath;
  }
  const path = join(CACHE_DIR, file.key);
  if (existsSync(path) && (file.size == null || statSync(path).size === file.size)) {
    const sha256 = await hashFile(path);
    if (!file.sha256 || file.sha256 === sha256) {
      file.sha256 = sha256;
      file.size = statSync(path).size;
      return path;
    }
  }
  mkdirSync(dirname(path), { recursive: true });
  log(`  ↓ ${file.key}${file.size ? ` (${(file.size / 1e6).toFixed(1)} MB)` : ""}`);
  const res = await fetch(file.url);
  if (!res.ok || !res.body) throw new Error(`${file.url} answered ${res.status}`);
  const hash = createHash("sha256");
  let size = 0;
  const tap = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      size += chunk.length;
      done(null, chunk);
    },
  });
  const partial = `${path}.partial`;
  await pipeline(Readable.fromWeb(res.body), tap, createWriteStream(partial));
  const sha256 = hash.digest("hex");
  if (file.size != null && size !== file.size) throw new Error(`${file.key}: expected ${file.size} bytes, got ${size}`);
  if (file.sha256 && sha256 !== file.sha256) throw new Error(`${file.key}: SHA-256 does not match upstream`);
  renameSync(partial, path);
  file.sha256 = sha256;
  file.size = size;
  return path;
}

/** Fill in hashes; with downloadLarge false, LFS files keep their upstream hash. */
async function resolveHashes(planned, downloadLarge, log) {
  const all = [...planned.files, ...(planned.lib ? [planned.lib] : [])];
  for (const file of all) {
    if (!downloadLarge && file.sha256 && file.size != null && !file.localPath) continue;
    file.path = await ensureLocal(file, log);
  }
}

function entries(files) {
  return Object.fromEntries(files.map((f) => [f.name, { size: f.size, sha256: f.sha256 }]));
}

function manifestSection(planned) {
  const { name, source } = planned;
  if (name === "embedding") {
    return { repo: source.repo, revision: source.revision, dtype: source.dtype, prefix: hfPrefix(source.repo, source.revision), files: entries(planned.files) };
  }
  if (name === "onnx") {
    return { package: source.package, version: planned.version, prefix: `transformers-js/${planned.version}/`, files: entries(planned.files) };
  }
  const byName = new Map(planned.files.map((f) => [f.name, f]));
  const tokenizer = {};
  for (const file of ["tokenizer.json", "tokenizer.model"]) {
    if (byName.has(file)) tokenizer[file] = sriFromHex(byName.get(file).sha256);
  }
  const lib = planned.lib;
  return {
    modelId: source.modelId,
    repo: source.repo,
    revision: source.revision,
    prefix: hfPrefix(source.repo, source.revision),
    lib: { key: lib.key, size: lib.size, sha256: lib.sha256 },
    integrity: {
      config: sriFromHex(byName.get("mlc-chat-config.json").sha256),
      model_lib: sriFromHex(lib.sha256),
      tokenizer,
    },
    totalBytes: [...planned.files, lib].reduce((sum, f) => sum + f.size, 0),
    files: entries(planned.files),
  };
}

// ── Bucket ──────────────────────────────────────────────────────────────────

function defaultBucket() {
  const outputs = join(ROOT, "amplify_outputs.json");
  if (!existsSync(outputs)) return {};
  const storage = JSON.parse(readFileSync(outputs, "utf8")).storage ?? {};
  return { bucket: storage.bucket_name, region: storage.aws_region };
}

async function s3For(options) {
  if (options.profile) process.env.AWS_PROFILE = options.profile;
  const { S3Client, HeadObjectCommand, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({ region: options.region });
  const head = async (Key) => {
    try {
      return await client.send(new HeadObjectCommand({ Bucket: options.bucket, Key }));
    } catch (error) {
      if (error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound") return null;
      throw error;
    }
  };
  const put = (Key, file) =>
    client.send(
      new PutObjectCommand({
        Bucket: options.bucket,
        Key,
        Body: createReadStream(file.path),
        ContentLength: file.size,
        ContentType: contentTypeFor(file.name),
        CacheControl: CACHE_CONTROL,
        Metadata: { sha256: file.sha256 },
      }),
    );
  return { head, put };
}

async function inParallel(items, limit, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

// ── Commands ────────────────────────────────────────────────────────────────

function usage(log) {
  log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*\n/, "").replace(/^ \* ?/gm, ""));
}

export async function main(argv = process.argv.slice(2), log = console.log) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    log(`✗ ${error.message}`);
    return 2;
  }
  if (options.help) {
    usage(log);
    return 0;
  }
  const fallback = defaultBucket();
  options.bucket ??= fallback.bucket;
  options.region ??= fallback.region ?? "us-east-1";
  if (!options.manifestOnly && !options.bucket) {
    log("✗ No bucket: pass --bucket, or run `npx ampx sandbox` so amplify_outputs.json names one.");
    return 2;
  }

  try {
    const sections = {};
    const uploads = [];
    for (const name of options.only) {
      log(`• ${name}`);
      const planned = await plan(name);
      await resolveHashes(planned, !options.manifestOnly && !options.check, log);
      sections[name] = manifestSection(planned);
      uploads.push(...planned.files, ...(planned.lib ? [planned.lib] : []));
    }

    if (options.check) {
      const s3 = await s3For(options);
      const missing = [];
      await inParallel(uploads, 8, async (file) => {
        const object = await s3.head(`models/${file.key}`);
        if (object?.Metadata?.sha256 !== file.sha256) missing.push(file.key);
      });
      for (const key of missing.sort()) log(`  missing or different: models/${key}`);
      log(missing.length ? `✗ ${missing.length} of ${uploads.length} files need syncing in ${options.bucket}` : `✓ ${options.bucket} has all ${uploads.length} files`);
      return missing.length ? 1 : 0;
    }

    const existing = existsSync(MANIFEST_PATH) ? JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) : {};
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(mergeManifest(existing, sections), null, 2)}\n`);
    log(`✓ wrote ${MANIFEST_PATH.slice(ROOT.length + 1)}`);
    if (options.manifestOnly) return 0;

    const s3 = await s3For(options);
    let copied = 0;
    await inParallel(uploads, UPLOAD_CONCURRENCY, async (file) => {
      const key = `models/${file.key}`;
      const object = await s3.head(key);
      if (object?.Metadata?.sha256 === file.sha256 && object.ContentLength === file.size) return;
      log(`  ↑ ${key}`);
      await s3.put(key, file);
      copied++;
    });
    log(`✓ ${options.bucket}: ${copied} copied, ${uploads.length - copied} already there`);
    return 0;
  } catch (error) {
    log(`✗ ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code));
}
