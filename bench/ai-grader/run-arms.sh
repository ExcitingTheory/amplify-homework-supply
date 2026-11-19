#!/usr/bin/env bash
# Experimental arms for the semantic grader (definitions, short answers, criteria).
#
#   bench/ai-grader/run-arms.sh            everything below, in order (each step is resumable)
#   bench/ai-grader/run-arms.sh refs       question-time reference sets (GPT-4o, one call per question, ~$0.40)
#   bench/ai-grader/run-arms.sh features   feature files for every arm (downloads ~600 MB of models on first run)
#   bench/ai-grader/run-arms.sh slm        small local LLMs, zero-shot (downloads ~2.4 GB; about an hour on a laptop CPU)
#   bench/ai-grader/run-arms.sh claude     Claude Sonnet 5.5 and Haiku 5.5 as graders, same prompt as GPT-4o (~$2.20, ANTHROPIC_API_KEY)
#   bench/ai-grader/run-arms.sh refs-claude  answer keys written by Claude Sonnet 5.5 (~$0.55)
#   bench/ai-grader/run-arms.sh multilingual  best arm on multilingual embedders (EmbeddingGemma 300M, multilingual MiniLM; EmbeddingGemma 2 via transformers.js 4)
#   bench/ai-grader/run-arms.sh slm4       best 2026 multilingual small model (Gemma 4 E4B) via transformers.js 4 (~6 GB download)
#   bench/ai-grader/run-arms.sh ml-data    multilingual set: translate the English open-ended items into ja/zh/es/fr/de (GPT-4o, ~$2.50)
#                                          and write per-language answer keys (Claude Sonnet 5.5, ~$2)
#   bench/ai-grader/run-arms.sh openai     current OpenAI graders (OPENAI_GRADERS, model@effort) on the English set (~$1.10)
#   bench/ai-grader/run-arms.sh ml-llm     Claude Haiku, Claude Sonnet, GPT-4o and OPENAI_GRADERS on the multilingual set (~$9)
#   bench/ai-grader/run-arms.sh ml-features  decision-model features on English and the multilingual set, incl. multilingual entailment
#   bench/ai-grader/run-arms.sh ml-train   train on English (and optionally all languages), score per language: out/ml/report.md
#   bench/ai-grader/run-arms.sh train      train and score every arm, rebuild out/report.md (needs: pip install lightgbm scikit-learn numpy)
#
# Needs the Hugging Face hub (models) and, for refs, OPENAI_API_KEY (environment or the repo's .env.local).
set -euo pipefail
cd "$(dirname "$0")"
BENCH_DIR="$(pwd)"
REPO_ROOT="$(cd ../.. && pwd)"
STEP="${1:-all}"
AUGMENT_MODEL="${AUGMENT_MODEL:-gpt-4o}"
REFS="data/augment/references-${AUGMENT_MODEL}.json"
NLI_XS="Xenova/nli-deberta-v3-xsmall"
NLI_S="Xenova/nli-deberta-v3-small"
MULTI_EMBED="Xenova/paraphrase-multilingual-MiniLM-L12-v2"
EGEMMA="onnx-community/embeddinggemma-300m-ONNX"
EGEMMA2="onnx-community/embeddinggemma-2-ONNX"
EG_PREFIX="task: sentence similarity | query: "
CLAUDE_GRADERS="${CLAUDE_GRADERS:-claude-sonnet-5-5,claude-haiku-5-5}"
# GPT-6.1 Sol has no "none" effort; "low" is its lowest. GPT-6 Luna accepts "none", but "low" grades Japanese and Chinese better for 10% more.
OPENAI_GRADERS="${OPENAI_GRADERS:-gpt-6.1-sol@low,gpt-6-luna@low}"
CLAUDE_KEYS_MODEL="${CLAUDE_KEYS_MODEL:-claude-sonnet-5-5}"
REFS_CLAUDE="data/augment/references-${CLAUDE_KEYS_MODEL}.json"
REFS_CLAUDE_ML="data/augment/references-${CLAUDE_KEYS_MODEL}-ml.json"
NLI_MMINI="onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX"
NLI_MDEB="Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7"
# Multilingual arms: name | extra extractor flags (EmbeddingGemma at q4, the browser-sized build).
ML_ARMS="xbase|
xeg-keys|--embed=onnx-community/embeddinggemma-300m-ONNX --embed-dtype=q4 --embed-mode=sentence_embedding --refs=@REFS@
xeg-ennli-keys|--embed=onnx-community/embeddinggemma-300m-ONNX --embed-dtype=q4 --embed-mode=sentence_embedding --nli=Xenova/nli-deberta-v3-xsmall --refs=@REFS@
xeg-mmini-keys|--embed=onnx-community/embeddinggemma-300m-ONNX --embed-dtype=q4 --embed-mode=sentence_embedding --nli=onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX --refs=@REFS@
xeg-mdeb-keys|--embed=onnx-community/embeddinggemma-300m-ONNX --embed-dtype=q4 --embed-mode=sentence_embedding --nli=Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7 --refs=@REFS@"

if [ ! -d "$BENCH_DIR/node_modules" ]; then
  echo "Installing benchmark dependencies (standalone, root package.json untouched)..."
  (cd "$REPO_ROOT" && npm --prefix bench/ai-grader install --legacy-peer-deps --no-audit --no-fund)
fi

step_refs() {
  if [ -z "${OPENAI_API_KEY:-}" ] && [ -f "$REPO_ROOT/.env.local" ]; then
    OPENAI_API_KEY="$(grep -E '^[[:space:]]*OPENAI_API_KEY=' "$REPO_ROOT/.env.local" | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' -e 's/[[:space:]]*$//')"
    export OPENAI_API_KEY
  fi
  npx tsx scripts/augment-references.ts --dry-run
  npx tsx scripts/augment-references.ts
}

step_features() {
  local x="npx tsx scripts/extract-arm-features.ts"
  $x --arm=base
  $x --arm=contrast-rule --contrast=rule
  $x --arm=nli-xs --nli="$NLI_XS"
  $x --arm=nli-s --nli="$NLI_S"
  $x --arm=mminilm --embed="$MULTI_EMBED"
  if [ -f "$REFS" ]; then
    $x --arm=refs --refs="$REFS"
    $x --arm=contrast-llm --refs="$REFS" --no-ref-features --contrast=llm
    $x --arm=contrast-all --refs="$REFS" --no-ref-features --contrast=rule,llm
    $x --arm=nli-refs --nli="$NLI_XS" --refs="$REFS"
    # Everything at once, with the smaller (browser-sized) NLI model chosen in advance.
    $x --arm=all --nli="$NLI_XS" --refs="$REFS" --contrast=rule,llm
  else
    echo "No $REFS yet: run '$0 refs' for the reference-set and LLM contrast arms."
  fi
}

step_slm() {
  local x="npx tsx scripts/run-slm.ts"
  $x --model=onnx-community/Qwen3-0.6B-ONNX --name=qwen3-0.6b
  $x --model=onnx-community/Qwen3-1.7B-ONNX --name=qwen3-1.7b
  if [ -f "$REFS" ]; then
    # The answer key roughly doubles the prompt. On a laptop CPU the 1.7B version takes about an hour:
    #   npx tsx scripts/run-slm.ts --model=onnx-community/Qwen3-1.7B-ONNX --name=qwen3-1.7b --refs="$REFS"
    $x --model=onnx-community/Qwen3-0.6B-ONNX --name=qwen3-0.6b --refs="$REFS"
  fi
}

load_anthropic_key() {
  if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -f "$REPO_ROOT/.env.local" ]; then
    ANTHROPIC_API_KEY="$(grep -E '^[[:space:]]*ANTHROPIC_API_KEY=' "$REPO_ROOT/.env.local" | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' -e 's/[[:space:]]*$//')"
    export ANTHROPIC_API_KEY
  fi
}

step_claude() {
  load_anthropic_key
  local arms
  arms="$(echo "$CLAUDE_GRADERS" | tr ',' '\n' | sed 's/^/model:/' | paste -sd, -)"
  LLM_CONCURRENCY="${LLM_CONCURRENCY:-8}" npx tsx scripts/run-llm.ts --arms="$arms"
}

step_openai() {
  load_openai_key
  local arms
  arms="$(echo "$OPENAI_GRADERS" | tr ',' '\n' | sed 's/^/model:/' | paste -sd, -)"
  LLM_CONCURRENCY="${LLM_CONCURRENCY:-8}" npx tsx scripts/run-llm.ts --arms="$arms"
}

step_refs_claude() {
  load_anthropic_key
  AUGMENT_MODEL="$CLAUDE_KEYS_MODEL" npx tsx scripts/augment-references.ts
}

step_multilingual() {
  local x="npx tsx scripts/extract-arm-features.ts"
  local eg=(--embed="$EGEMMA" --embed-mode=sentence_embedding --embed-prefix="$EG_PREFIX")
  $x --arm=mminilm-nli-refs --embed="$MULTI_EMBED" --nli="$NLI_XS" --refs="$REFS"
  $x --arm=egemma "${eg[@]}"
  $x --arm=egemma-nli-refs "${eg[@]}" --nli="$NLI_XS" --refs="$REFS"
  if [ -f "$REFS_CLAUDE" ]; then
    $x --arm=refs-claude --refs="$REFS_CLAUDE"
    $x --arm=nli-refs-claude --nli="$NLI_XS" --refs="$REFS_CLAUDE"
    $x --arm=egemma-nli-refs-claude "${eg[@]}" --nli="$NLI_XS" --refs="$REFS_CLAUDE"
  fi
  # EmbeddingGemma 2 needs transformers.js 4 (run inside a scratch copy, see scripts/with-transformers-v4.sh).
  scripts/with-transformers-v4.sh ./run-arms.sh multilingual-v4
}

# Runs inside the transformers.js 4 copy. nli-refs-v4 re-extracts the MiniLM arm there as a same-runtime reference.
step_multilingual_v4() {
  local x="npx tsx scripts/extract-arm-features.ts"
  local eg2=(--embed="$EGEMMA2" --embed-mode=sentence_embedding --embed-prefix="$EG_PREFIX")
  $x --arm=nli-refs-v4 --nli="$NLI_XS" --refs="$REFS"
  $x --arm=egemma2 "${eg2[@]}"
  $x --arm=egemma2-nli-refs "${eg2[@]}" --nli="$NLI_XS" --refs="$REFS"
}

step_slm4() {
  # Best 2026 multilingual small model that has a transformers.js build: Gemma 4 E4B (q4).
  scripts/with-transformers-v4.sh npx tsx scripts/run-slm.ts --model=onnx-community/gemma-4-E4B-it-ONNX --dtype=q4 --name=gemma4-e4b
}

load_openai_key() {
  if [ -z "${OPENAI_API_KEY:-}" ] && [ -f "$REPO_ROOT/.env.local" ]; then
    OPENAI_API_KEY="$(grep -E '^[[:space:]]*OPENAI_API_KEY=' "$REPO_ROOT/.env.local" | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' -e 's/[[:space:]]*$//')"
    export OPENAI_API_KEY
  fi
}

step_ml_data() {
  load_openai_key
  load_anthropic_key
  npx tsx scripts/translate-dataset.ts --dry-run
  npx tsx scripts/translate-dataset.ts
  BENCH_DATASET=ml AUGMENT_MODEL="$CLAUDE_KEYS_MODEL" npx tsx scripts/augment-references.ts
}

step_ml_llm() {
  load_openai_key
  load_anthropic_key
  export BENCH_DATASET=ml BENCH_OUT=out/ml LLM_CONCURRENCY="${LLM_CONCURRENCY:-8}"
  npx tsx scripts/run-llm.ts --arms=model:claude-haiku-5-5 &
  npx tsx scripts/run-llm.ts --arms=model:claude-sonnet-5-5 &
  npx tsx scripts/run-llm.ts --arms=fixed &
  for g in $(echo "$OPENAI_GRADERS" | tr ',' ' '); do
    npx tsx scripts/run-llm.ts --arms="model:$g" &
  done
  wait
}

# Each arm is extracted twice: on English (training rows, keys keyed by question) and on the
# translated set (keys keyed by question@language).
step_ml_features() {
  local x="npx tsx scripts/extract-arm-features.ts"
  echo "$ML_ARMS" | while IFS='|' read -r arm flags; do
    [ -z "$arm" ] && continue
    # shellcheck disable=SC2086
    $x --arm="$arm" --latency-probe=30 ${flags//@REFS@/$REFS_CLAUDE}
    # shellcheck disable=SC2086
    BENCH_DATASET=ml BENCH_OUT=out/ml $x --arm="$arm" --latency-probe=0 ${flags//@REFS@/$REFS_CLAUDE_ML}
  done
}

step_ml_train() {
  echo "$ML_ARMS" | while IFS='|' read -r arm _; do
    [ -z "$arm" ] && continue
    [ -f "out/arms/$arm/features.jsonl" ] && [ -f "out/ml/arms/$arm/features.jsonl" ] || continue
    python3 scripts/train_arm.py --arm "$arm"
    python3 scripts/train_multilingual.py --en-arm "$arm" --ml-arm "$arm"
    python3 scripts/train_multilingual.py --en-arm "$arm" --ml-arm "$arm" --train-ml
  done
  npx tsx scripts/report-ml.ts > /dev/null
  echo "Report: bench/ai-grader/out/ml/report.md"
}

step_train() {
  if ! python3 -c 'import lightgbm, sklearn' 2>/dev/null; then
    echo "LightGBM is not installed for python3 (pip install lightgbm scikit-learn numpy). Skipping training." >&2
    return 0
  fi
  local t="python3 scripts/train_arm.py"
  for arm in base nli-xs nli-s mminilm refs nli-refs mminilm-nli-refs egemma egemma-nli-refs refs-claude nli-refs-claude egemma-nli-refs-claude nli-refs-v4 egemma2 egemma2-nli-refs; do
    [ -f "out/arms/$arm/features.jsonl" ] && $t --arm "$arm"
  done
  for arm in contrast-rule contrast-llm contrast-all all; do
    [ -f "out/arms/$arm/features.jsonl" ] && $t --arm "$arm" --synthetic
  done
  [ -f out/arms/contrast-rule/features.jsonl ] && $t --arm contrast-rule --synthetic --synthetic-weight 0.5 --name semantic-contrast-rule-w0.5
  [ -f out/arms/all/features.jsonl ] && $t --arm all --synthetic --synthetic-weight 0.5 --name semantic-all+contrast-w0.5
  # Small LLMs: per-class offsets fit on training folds (out/predictions/slm-*+cal.jsonl).
  for f in out/predictions/slm-*.jsonl; do
    case "$f" in *+cal.jsonl) continue ;; esac
    [ -f "$f" ] && python3 scripts/calibrate_slm.py --arm "$(basename "$f" .jsonl)"
  done
  npx tsx scripts/report.ts > /dev/null
  echo "Report: bench/ai-grader/out/report.md"
}

case "$STEP" in
  refs) step_refs ;;
  claude) step_claude ;;
  refs-claude) step_refs_claude ;;
  multilingual) step_multilingual ;;
  multilingual-v4) step_multilingual_v4 ;;
  slm4) step_slm4 ;;
  ml-data) step_ml_data ;;
  openai) step_openai ;;
  ml-llm) step_ml_llm ;;
  ml-features) step_ml_features ;;
  ml-train) step_ml_train ;;
  features) step_features ;;
  slm) step_slm ;;
  train) step_train ;;
  all) step_refs; step_features; step_slm; step_train ;;
  *) echo "unknown step: $STEP (refs | features | slm | claude | openai | refs-claude | multilingual | slm4 | ml-data | ml-llm | ml-features | ml-train | train | all)" >&2; exit 1 ;;
esac
