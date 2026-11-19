#!/usr/bin/env bash
# One-shot GPT-4o / LLM side of the grader benchmark (about $2 of OpenAI usage).
#
#   bench/ai-grader/run-llm-benchmark.sh            full run (resumable: rerun to continue)
#   bench/ai-grader/run-llm-benchmark.sh --smoke    20 items per arm first, to check the key and models
#
# Uses OPENAI_API_KEY from the environment, or from the repo's .env.local if unset.
# The key is read locally and only sent to OpenAI.
set -euo pipefail
cd "$(dirname "$0")"
BENCH_DIR="$(pwd)"
REPO_ROOT="$(cd ../.. && pwd)"

if [ -z "${OPENAI_API_KEY:-}" ] && [ -f "$REPO_ROOT/.env.local" ]; then
  OPENAI_API_KEY="$(grep -E '^[[:space:]]*OPENAI_API_KEY=' "$REPO_ROOT/.env.local" | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' -e 's/[[:space:]]*$//')"
  export OPENAI_API_KEY
fi
if [ -z "${OPENAI_API_KEY:-}" ]; then
  echo "OPENAI_API_KEY is not set and was not found in $REPO_ROOT/.env.local" >&2
  exit 1
fi

if [ ! -d "$BENCH_DIR/node_modules" ]; then
  echo "Installing benchmark dependencies (standalone, root package.json untouched)..."
  (cd "$REPO_ROOT" && npm --prefix bench/ai-grader install --legacy-peer-deps --no-audit --no-fund)
fi

LIMIT_ARG=""
if [ "${1:-}" = "--smoke" ]; then
  LIMIT_ARG="--limit=20"
  export BENCH_OUT="$BENCH_DIR/out-smoke"
  rm -rf "$BENCH_OUT" && mkdir -p "$BENCH_OUT" && cp -R "$BENCH_DIR/out/." "$BENCH_OUT/"
  rm -f "$BENCH_OUT"/predictions/llm-*.jsonl "$BENCH_OUT"/predictions/decision-explain.jsonl
  echo "Smoke test: 20 items per arm, results in out-smoke/ (the real out/ is not touched)."
fi

npx tsx scripts/run-llm.ts --dry-run $LIMIT_ARG
npx tsx scripts/run-llm.ts --arms=current,fixed,explain $LIMIT_ARG
npx tsx scripts/report.ts > /dev/null

OUT_DIR="${BENCH_OUT:-$BENCH_DIR/out}"
if [ -z "$LIMIT_ARG" ]; then
  tar -czf "$BENCH_DIR/llm-results.tgz" -C "$OUT_DIR" report.json report.md \
    $(cd "$OUT_DIR" && ls predictions/llm-*.jsonl predictions/decision-explain.jsonl 2>/dev/null)
  echo
  echo "Done. Report: bench/ai-grader/out/report.md"
  echo "Send back to Claude: bench/ai-grader/llm-results.tgz"
else
  echo
  echo "Smoke test done: bench/ai-grader/out-smoke/report.md. Run again without --smoke for the full benchmark."
fi
