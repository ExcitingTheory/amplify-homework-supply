# On-device models

Two features run a model in the student's browser:

| Feature | Library | Model | Download | When |
| --- | --- | --- | --- | --- |
| Offline and semantic search | transformers.js (ONNX runtime) | `Xenova/all-MiniLM-L6-v2`, 8-bit | about 45 MB with the runtime | the first time the app embeds text on the device |
| Offline tutor and grading guesses | WebLLM (WebGPU) | `Phi-3.5-mini-instruct-q4f16_1-MLC` | about 2.2 GB | only when the student chooses to download it in Settings |

Both are served from our own CDN, so a student's device never contacts
Hugging Face, GitHub or jsDelivr. The browser caches the files, and the
service worker leaves them alone so they are not stored twice.

## How it fits together

- `scripts/sync-models.mjs` copies the files from upstream to the storage
  bucket under `models/`, pinned to exact revisions, and checks them against
  the upstream SHA-256 where Hugging Face publishes one.
- `src/offline/modelManifest.json` (written by the script, committed) records
  every file's path, size and SHA-256, plus the integrity hashes WebLLM checks
  for the tutor's config, tokenizer and compiled library before running them.
- `src/offline/modelSources.ts` turns the manifest into library settings:
  transformers.js `remoteHost` and `wasmPaths`, and a WebLLM app config with
  only the tutor in it.
- The CDN's `models/*` behavior (`amplify/custom/mediaCDN/resource.ts`) is
  public, cached for a year and sends CORS headers. The libraries fetch
  without cookies, so it cannot sit behind the signed cookie that units use.
  Paths include the revision, so files never change once written.
- No storage access rule covers `models/`, so signed-in users cannot write
  there; only someone with AWS credentials for the bucket can.
- The CSP allows `'wasm-unsafe-eval'` so the runtimes can compile WebAssembly.

Without a CDN (`NEXT_PUBLIC_CDN_DOMAIN` unset, as in plain local development)
both features are off: search embeddings go to the server and the tutor uses
Chrome's built-in model or the heuristic grader.

## Copying the files to a bucket

```sh
node scripts/sync-models.mjs                      # the sandbox in amplify_outputs.json
node scripts/sync-models.mjs --bucket <bucket>    # a deployed branch
node scripts/sync-models.mjs --check --bucket <bucket>
```

Each branch's bucket is the `bucketName` output of its backend stack. The
first run downloads about 2.2 GB to `~/.cache/homework-supply-models`; later
runs reuse it, and uploads skip files the bucket already has.

Run it before the deploy that needs the files. A deploy with a manifest the
bucket does not match yet breaks the on-device models until the sync runs.

## Upgrading a model or a library

- **The embedding or tutor model:** change `revision` in `SOURCES` in the
  script.
- **`@huggingface/transformers`:** nothing to edit; its runtime is copied from
  `node_modules`. The app refuses to load a runtime version the manifest does
  not list, so sync after upgrading.
- **`@mlc-ai/web-llm`:** the tutor's compiled library has to match the
  library version. The script stops and says so when `tutor.lib` no longer
  matches what the installed package expects; update `lib.path` (and `commit`,
  in `mlc-ai/binary-mlc-llm-libs`) to the model_lib it names.

Then run `node scripts/sync-models.mjs --manifest-only`, review the manifest
diff, sync each branch's bucket, and deploy. Students' devices download the
new files once; old revisions stay in the bucket until you delete them.
