#!/usr/bin/env bash
# Runs one benchmark command under transformers.js 4.x without touching this folder's package.json.
# Models that need it: EmbeddingGemma 2, Gemma 4, Qwen3.5 (the app and this benchmark pin 3.8.1).
#
#   scripts/with-transformers-v4.sh npx tsx scripts/run-slm.ts --model=onnx-community/gemma-4-E4B-it-ONNX --dtype=q4 --name=gemma4-e4b
#
# Makes (or refreshes) a scratch copy in ${V4_DIR:-$HOME/Library/Caches/ai-grader-transformers-v4}, installs
# @huggingface/transformers@${TRANSFORMERS_V4:-4.3.2} there, runs the command, and copies new results back
# (out/arms/*, out/predictions/*, out/predictions-meta.json, data/cache/*).
set -euo pipefail
cd "$(dirname "$0")/.."
BENCH_DIR="$(pwd)"
V4_DIR="${V4_DIR:-$HOME/Library/Caches/ai-grader-transformers-v4}"
VERSION="${TRANSFORMERS_V4:-4.3.2}"
mkdir -p "$V4_DIR/bench/ai-grader"
# The prompts module imports one app file by relative path; keep the same layout.
mkdir -p "$V4_DIR/src/components/Editor3/nodes/CustomAINode"
cp "$BENCH_DIR/../../src/components/Editor3/nodes/CustomAINode/security.ts" "$V4_DIR/src/components/Editor3/nodes/CustomAINode/" 2>/dev/null || true
# The scratch copy keeps its own package.json / lockfile (they pin transformers.js 4); everything else is refreshed.
rsync -a --exclude node_modules --exclude .transfer --exclude '*.tgz' --exclude package.json --exclude package-lock.json "$BENCH_DIR/" "$V4_DIR/bench/ai-grader/"
cd "$V4_DIR/bench/ai-grader"
[ -f package.json ] || cp "$BENCH_DIR/package.json" package.json
# onnxruntime-node stopped shipping Intel-Mac (darwin/x64) binaries after 1.23; pin the last one there.
ORT_PIN=""
if [ "$(uname -s)/$(uname -m)" = "Darwin/x86_64" ]; then ORT_PIN="${ORT_NODE_DARWIN_X64:-1.23.2}"; fi
have_tf="$(node -p "require('./node_modules/@huggingface/transformers/package.json').version" 2>/dev/null || true)"
have_ort="$(node -p "require('./node_modules/onnxruntime-node/package.json').version" 2>/dev/null || true)"
if [ "$have_tf" != "$VERSION" ] || { [ -n "$ORT_PIN" ] && [ "$have_ort" != "$ORT_PIN" ]; }; then
  npm pkg set "dependencies.@huggingface/transformers=$VERSION"
  if [ -n "$ORT_PIN" ]; then npm pkg set "overrides.onnxruntime-node=$ORT_PIN"; fi
  rm -f package-lock.json
  npm install --legacy-peer-deps --no-audit --no-fund >/dev/null
fi
echo "onnxruntime-node $(node -p "require('./node_modules/onnxruntime-node/package.json').version")"
echo "transformers.js $(node -p "require('./node_modules/@huggingface/transformers/package.json').version") in $V4_DIR"
"$@"
rsync -a out/arms/ "$BENCH_DIR/out/arms/" 2>/dev/null || true
rsync -a out/predictions/ "$BENCH_DIR/out/predictions/"
[ -f out/predictions-meta.json ] && cp out/predictions-meta.json "$BENCH_DIR/out/predictions-meta.json"
mkdir -p "$BENCH_DIR/data/cache" && rsync -a data/cache/ "$BENCH_DIR/data/cache/" 2>/dev/null || true
