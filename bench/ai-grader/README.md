# AI grader benchmark: decision model vs LLM

Standalone folder. It does not touch the root `package.json`, the data schema, or any production file. Everything production-shaped lives in `src/grader/` and can move to `src/grading/decision/` once approved.

## Layout

| Path | What |
|---|---|
| `src/grader/` | The decision grader. Isomorphic TypeScript (browser + Lambda). Spelling gate for word recall, feature extractor + LightGBM JSON inference for definitions, short answers, and criteria blocks, confidence and review flags, template feedback, explanation prompt. |
| `src/grader/models/` | Shipped artifacts: `gbdt-semantic.json` (1.3 MB, 150 KB gzipped) and `spelling-params.json`. |
| `src/grader/lexicon/` | SCOWL size-60 English word list (77k words, 205 KB gzipped) for the real-word check. |
| `src/grader/nli.ts`, `features-ext.ts`, `references.ts`, `contrast.ts` | Experimental arms (below): entailment scorer, extended feature vector, question-time reference sets, contrast-set rules. Isomorphic like the rest of `src/grader/`. |
| `src/llm/prompts.ts` | LLM arms: `current` (production prompts, bugs included) and `fixed` (GPT-4o with the label policy). |
| `src/baselines/` | Verbatim copy of the offline keyword heuristic from `src/offline/OfflineChatEngine.ts`. |
| `data/source/` | Hand-authored ground truth (vocabulary units, questions, labeled answers). |
| `data/ground-truth.jsonl` | 925 labeled items built from the sources (`DATASHEET.md`, `LABEL_POLICY.md`). |
| `data/augment/references-gpt-4o.json` | Question-time reference sets (one GPT-4o call per question; no student answers seen). |
| `data/multilingual/` | Translated test set: 335 English open-ended items x ja, zh, es, fr, de (`ground-truth-ml.jsonl`, labels inherited) and the translation cache. |
| `data/pricing.json` | Published prices used for cost, with sources and retrieval date. |
| `scripts/` | Pipeline (below). |
| `deploy/` | Lambda handler and browser adapter sketches (not wired in). |
| `patches-proposed/` | Hotfix for the word-recall bug and the CustomAnswer response-shape bug. Not applied. |
| `out/` | Predictions, report (`report.md`, `report.json`), learning curve, feature importance. |

## Setup

The root `package.json` declares workspaces, and npm's arborist trips on this folder's peer set, so install with the repo's `--prefix` pattern and legacy peer resolution:

```bash
npm --prefix bench/ai-grader install --legacy-peer-deps
pip install lightgbm scikit-learn numpy
```

MiniLM (`Xenova/all-MiniLM-L6-v2`, q8) downloads from the Hugging Face hub on first use, the same as production. To run offline, place the hub's files under `models/Xenova/all-MiniLM-L6-v2/` (`onnx/model_quantized.onnx` SHA-1 `d715b69c…`). Use the hub copy: an npm-mirror copy used earlier was not byte-identical and shifted cosines by up to 0.09.

## Pipeline

```bash
cd bench/ai-grader
npx tsx scripts/build-dataset.ts        # data/ground-truth.jsonl, units.json, DATASHEET.md
npx tsx scripts/extract-features.ts     # out/features.jsonl (TS features, used for training)
python3 scripts/train_gbdt.py           # grouped nested CV, fold models, baselines, shipped model
(cd scripts && python3 learning_curve.py)
npx tsx scripts/run-decision.ts         # decision arm, ablations, baselines, parity, latency
npx tsx scripts/run-llm.ts --dry-run    # exact o200k token counts for every LLM call
npx tsx scripts/report.ts               # out/report.md + out/report.json
npx vitest run
```

## Run the GPT-4o side (about $2)

The sandbox that built this could not reach api.openai.com, so the LLM arms run on a machine with a key:

```bash
bench/ai-grader/run-llm-benchmark.sh --smoke   # optional: 20 items per arm, writes out-smoke/
bench/ai-grader/run-llm-benchmark.sh           # full run, resumable; rerun to continue after an interruption
```

The script installs dependencies if needed, reads `OPENAI_API_KEY` from the environment or the repo's `.env.local`, runs the three arms, rebuilds `out/report.md`, and packs `llm-results.tgz` (report plus the LLM predictions) to send back.

- `current` replays production prompts and models (gpt-4o-mini, and gpt-3.5-turbo for CustomAnswer, falling back to gpt-4o-mini if retired; the model actually used is recorded per item).
- `fixed` is GPT-4o with the label policy written out. Override with `LLM_FIXED_MODEL`.
- `explain` makes the decision arm's explanation call for every non-correct decision. Override with `EXPLAIN_MODEL`.
- `OPENAI_BASE_URL` points the client elsewhere (Azure, a proxy). `LLM_CONCURRENCY` defaults to 4.
- Real token usage and latency replace the estimates in the cost tables automatically.

Token volume for a full run: ~140k input for `current`, ~315k for `fixed`, ~151k for `explain`, plus ~120k output.

`test/mock-openai.mjs` is a local OpenAI-compatible mock used to test this path end to end (retry on 429, retired-model fallback, fenced JSON, usage accounting) without network or cost.

## Experimental arms (semantic items)

Ways to close the gap to GPT-4o on definitions, short answers and criteria-graded answers without an LLM call per answer. Every arm uses the same folds, LightGBM parameters and review-threshold rule as the shipped model (`scripts/train_arm.py` imports them from `train_gbdt.py`; with the base features it reproduces the shipped out-of-fold predictions exactly).

| Arm | What changes |
|---|---|
| `semantic-base` | Shipped features through the arm pipeline (sanity check). |
| `semantic-nli-xs`, `semantic-nli-s` | Adds entailment features from an NLI cross-encoder (DeBERTa-v3 xsmall 87 MB / small 172 MB, quantized): student implies reference, reference implies student, contradiction both ways, per-clause coverage. Targets negation and swapped roles. |
| `semantic-mminilm` | Swaps MiniLM for `paraphrase-multilingual-MiniLM-L12-v2` (118 MB), which also reads Japanese. |
| `semantic-refs` | Question-time reference set: one GPT-4o call when the question is saved writes correct paraphrases, partial answers, common wrong answers and key concepts. Features: closeness to the right versus wrong examples, soft nearest-neighbour credit, concept coverage. No LLM call per answer. |
| `semantic-contrast-*` | Training-only near-miss rows: rules (negation, antonym flip, role swap, changed number, dropped part, copied question) and/or the reference set's examples. Added to training folds only, never evaluated; rows built from a reference-set entry never see that entry in their own features. |
| `semantic-nli-refs`, `semantic-all` | Combinations. `all` = NLI xsmall + reference set + all contrast rows, chosen in advance. |
| `slm-qwen3-*` | Small local LLMs (Qwen3 0.6B / 1.7B, int8 ONNX), zero-shot. One forward pass scores the letters A/B/C (correct/partial/incorrect), so there is no parsing and the probabilities serve as confidence. `-refs` puts the reference set in the prompt; `+cal` adds per-class offsets fit on training folds (`scripts/calibrate_slm.py`). |
| `semantic-egemma*`, `semantic-mminilm*`, `semantic-egemma2*` | The same feature sets on multilingual embedders: EmbeddingGemma 300M (`--embed-mode=sentence_embedding`, task prefix), multilingual MiniLM, EmbeddingGemma 2 (transformers.js 4). |
| `semantic-*-claude` | The answer-key arms with keys written by Claude Sonnet 5.5 (`data/augment/references-claude-sonnet-5-5.json`). |
| `llm-claude-sonnet-5-5`, `llm-claude-haiku-5-5` | The fixed GPT-4o prompt sent to Claude (`run-llm.ts --arms=model:<id>`, JSON outputs via `scripts/anthropic.ts`, `ANTHROPIC_API_KEY`). |
| `llm-gpt-6.1-sol-low`, `llm-gpt-6-luna-none`, ... | The fixed prompt on current OpenAI models with a reasoning effort (`run-llm.ts --arms=model:<id>@<effort>`, Responses API with a strict JSON schema via `scripts/openai-responses.ts`). GPT-6.1 Sol's lowest effort is `low`; GPT-6 Luna accepts `none`. Reasoning tokens are billed as output and included in the measured cost. GPT-4o stays on the AI SDK path so earlier runs reproduce. |
| Cascade (report section) | Grade confident answers locally and send the rest to GPT-4o: accuracy and cost against the share graded locally, plus the operating point from the review threshold fit on training folds. |

Run it where the Hugging Face hub (and, for the reference sets, OpenAI) is reachable:

```bash
bench/ai-grader/run-arms.sh refs       # ~$0.25 of GPT-4o, once
bench/ai-grader/run-arms.sh features   # ~600 MB of models on first run
bench/ai-grader/run-arms.sh slm        # ~2.4 GB of models; about an hour on a laptop CPU
bench/ai-grader/run-arms.sh claude     # Claude Sonnet 5.5 + Haiku 5.5 graders, ~$2.20 (ANTHROPIC_API_KEY)
bench/ai-grader/run-arms.sh openai     # OPENAI_GRADERS (default gpt-6.1-sol@low,gpt-6-luna@low), ~$1.10 (OPENAI_API_KEY)
bench/ai-grader/run-arms.sh refs-claude  # answer keys by Claude Sonnet 5.5, ~$0.45
bench/ai-grader/run-arms.sh multilingual # EmbeddingGemma 300M / multilingual MiniLM arms; EmbeddingGemma 2 via transformers.js 4
bench/ai-grader/run-arms.sh slm4       # Gemma 4 E4B via transformers.js 4; needs ~6 GB free disk
bench/ai-grader/run-arms.sh train      # needs lightgbm and scikit-learn; rebuilds out/report.md
```

`scripts/with-transformers-v4.sh <command>` runs a command under transformers.js 4 in a scratch copy outside the repo (this folder's `package.json` keeps 3.8.1, like the app). On Intel Macs it pins onnxruntime-node 1.23.2, the last release with darwin/x64 binaries.

Each step is resumable and caches embeddings and NLI scores under `data/cache/`.

## Multilingual set

`scripts/translate-dataset.ts` translates every English open-ended item (definition, short answer, criteria) into Japanese, Simplified Chinese, Spanish, French and German with GPT-4o (one call per question and language, so terms stay consistent), keeping each answer's errors so the English label still applies. Six Japanese-specific questions are skipped. A validator rejects untranslated prompts and shifted fields (the two failure modes seen); `--redo=key,...` re-runs specific translations.

```bash
bench/ai-grader/run-arms.sh ml-data      # translate (~$1) + per-language Claude answer keys (~$2.40)
bench/ai-grader/run-arms.sh ml-llm       # Claude Haiku, Claude Sonnet, GPT-4o and OPENAI_GRADERS on 1,675 translated items (~$9)
bench/ai-grader/run-arms.sh ml-features  # x* arms on English and translated items: MiniLM, EmbeddingGemma, English and multilingual entailment
bench/ai-grader/run-arms.sh ml-train     # train on English folds (and optionally all languages); out/ml/report.md
```

Folds come from the English set, so all translations of a question share its fold. `train_multilingual.py` trains on English rows only by default (the labels you have today); `--train-ml` also trains on the other folds' translated rows. Text features are language-aware (`src/grader/text.ts`): Unicode tokens for Latin-script languages, character tokens for Chinese and Japanese, per-language stopwords, negation cues and "I don't know" forms; English behaves exactly as before.

## Small local LLMs: speed and the browser worker

`scripts/run-slm.ts` grades with a small generative model through transformers.js, one forward pass per answer
(probabilities of A/B/C). Under transformers.js 4 (`scripts/with-transformers-v4.sh`) it:

- scores only the last position (a plain forward pass scores all of them; Gemma's vocabulary is 262k);
- loads Gemma 4 and Qwen3.5 text-only (no vision or audio encoder in memory);
- reuses prefix states: the state after the tokens every prompt shares, and after each question's text and answer
  key, is computed once (`src/grader/slm.ts`, `scripts/slm-cache.ts`). Same prompt, same grades up to float
  rounding; `--verify-cache=20` checks that on the first 20 answers, `--no-cache` turns it off;
- `--layout=rules-first` moves the rules ahead of the question so they are shared too (a new prompt, arm suffix `-rf`);
- `--device=webgpu --dtype=q4f16` runs on the GPU through onnxruntime-node's WebGPU provider.

Model downloads: `scripts/prefetch-model.ts` fetches a model's files into transformers.js's cache with parallel,
resumable range requests (`deploy/model-download*.ts`).

Short test runs (cache equivalence, paired cache timing, WebGPU) are kept in `out/slm-tests/`, outside `out/predictions/`, so
the report's tables only show full runs.

Server-side states: `scripts/export-prefix-state.ts` writes each question's prefix state to `out/states/` (ignored by
git) and prints the size per question.

Browser sketch (not wired in; needs transformers.js 4 in the app, which is a dependency change):
`deploy/slm-grader.worker.ts` runs download, load and grading in a dedicated Web Worker on WebGPU (WebAssembly
fallback), stores weights once in OPFS (`deploy/model-download-opfs.ts`), precomputes question states in the
background and serves grading first; `deploy/slm-grader-client.ts` is the page-side API. Tested in Node with a fake
model (`test/slm-worker.test.ts`); not yet run in a browser.

## Pass/fail feedback and the missing-idea detector

`scripts/run-llm.ts` arm `favor:<model>@<effort>` runs a "favor correct" pass/fail prompt that also lists missing
ideas (open-ended items only, `llm-favor-*.jsonl`). `scripts/judge-feedback.ts --arm=<arm>` has Claude Sonnet judge
each passed correct or partial answer's feedback: does it name the real gap, does it invent one
(`out/feedback-judge/`).

The missing-idea detector scores each key idea of the Claude answer key without an LLM:

```bash
npx tsx scripts/concept-signals.ts        # word recall, EmbeddingGemma, entailment -> out/concepts/signals.jsonl (transformers.js 4)
python3 scripts/concept_syntax.py         # spaCy en_core_web_sm lemmas, heads, relations, role swaps -> out/concepts/syntax.jsonl
python3 scripts/missing_analysis.py       # grouped-CV AUC per signal set + veto on Luna's feedback -> out/concepts/missing-report.json
```
