/**
 * Runs the decision grader (TypeScript, same code as production) over the
 * ground truth with grouped 5-fold cross-validation:
 *   - word recall: spelling-gate thresholds are re-fit on the training folds only
 *   - semantic: per-fold LightGBM dumps from train_gbdt.py
 * Also runs baselines and ablations, checks TS/Python inference parity, and
 * measures latency on one thread (a proxy for a ~1 vCPU Lambda).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { heuristicGrade } from "../src/baselines/heuristic-adapter";
import { CachedEmbedder, createTransformersEmbedder } from "../src/grader/embedder";
import { DecisionGrader, type SemanticModelBundle } from "../src/grader/index";
import { DEFAULT_SPELLING_PARAMS, gradeWord, type SpellingParams } from "../src/grader/spelling";
import { clauses, normalizeAnswer } from "../src/grader/text";
import {
  assignFolds,
  createBenchEmbedder,
  loadDataset,
  loadLexicon,
  loadUnits,
  OUT,
  readJsonl,
  ROOT,
  toRequest,
  writeJsonl,
  type GroundTruthItem,
  type Prediction,
} from "./lib";

const items = loadDataset();
const units = loadUnits();
const lexicon = loadLexicon();
const folds = assignFolds(items);
const K = 5;
const wordItems = items.filter((i) => i.type === "word");
const semItems = items.filter((i) => i.type !== "word");

// ---------- Word recall: per-fold threshold fitting ----------
const GRID: SpellingParams[] = [];
for (const shortLen of [3, 4, 5, 6])
  for (const longLen of [8, 9, 10, 11, 12, 99])
    for (const jwThreshold of [0.88, 0.9, 0.92, 0.94, 1.01])
      for (const phoneticMaxDist of [-1, 0, 1])
        GRID.push({ ...DEFAULT_SPELLING_PARAMS, shortLen, longLen, jwThreshold, phoneticMaxDist });

function wordVerdict(it: GroundTruthItem, p: SpellingParams) {
  const req = toRequest(it, units);
  return gradeWord(it.studentAnswer, req.target!, req.unitWords!, it.lang, lexicon, p);
}
function accuracy(sub: GroundTruthItem[], p: SpellingParams): number {
  let ok = 0;
  for (const it of sub) if (wordVerdict(it, p).verdict === it.label) ok++;
  return ok / sub.length;
}
function fitParams(train: GroundTruthItem[], grid: SpellingParams[]): SpellingParams {
  let best = grid[0];
  let bestAcc = -1;
  for (const p of grid) {
    const a = accuracy(train, p);
    if (a > bestAcc + 1e-12) {
      bestAcc = a;
      best = p;
    }
  }
  return best;
}

type Ablation = { name: string; grid: SpellingParams[] };
const ABLATIONS: Ablation[] = [
  { name: "decision", grid: GRID },
  { name: "ablation-no-realword", grid: GRID.map((p) => ({ ...p, useRealWordCheck: false })) },
  { name: "ablation-no-phonetic", grid: GRID.filter((p) => p.phoneticMaxDist === -1) },
  { name: "ablation-no-jaro-winkler", grid: GRID.filter((p) => p.jwThreshold > 1) },
  { name: "ablation-levenshtein-only", grid: GRID.filter((p) => p.jwThreshold > 1 && p.phoneticMaxDist === -1).map((p) => ({ ...p, useRealWordCheck: false })) },
  { name: "ablation-untuned-defaults", grid: [DEFAULT_SPELLING_PARAMS] },
];

const wordParamsByFold: Record<string, SpellingParams[]> = {};
const wordPreds: Record<string, Prediction[]> = {};
for (const ab of ABLATIONS) {
  wordParamsByFold[ab.name] = [];
  wordPreds[ab.name] = [];
  for (let k = 0; k < K; k++) {
    const train = wordItems.filter((i) => folds.get(i.groupId) !== k);
    const test = wordItems.filter((i) => folds.get(i.groupId) === k);
    const p = fitParams(train, ab.grid);
    wordParamsByFold[ab.name].push(p);
    for (const it of test) {
      const d = wordVerdict(it, p);
      wordPreds[ab.name].push({ id: it.id, arm: ab.name, verdict: d.verdict, score: d.verdict === "correct" ? 100 : 0, confidence: d.confidence, fold: k, extra: { reasons: d.reasons, distance: d.distance } });
    }
  }
}
const shippedSpelling = fitParams(wordItems, GRID);

// ---------- Full decision grader (word + semantic) per fold ----------
const embedder = await createBenchEmbedder("q8");
const foldModels: SemanticModelBundle[] = [...Array(K).keys()].map((k) => JSON.parse(readFileSync(join(OUT, `models/fold-${k}.json`), "utf8")));
const pyOOF = new Map(readJsonl<{ id: string; proba: number[] }>(join(OUT, "oof-semantic.jsonl")).map((r) => [r.id, r.proba]));

const decision: Prediction[] = [];
let parityMax = 0;
for (let k = 0; k < K; k++) {
  const grader = new DecisionGrader({ embedder, semanticModel: foldModels[k], lexicon, spelling: wordParamsByFold.decision[k] });
  for (const it of items.filter((i) => folds.get(i.groupId) === k)) {
    const r = await grader.grade(toRequest(it, units));
    if (r.probabilities) {
      const py = pyOOF.get(it.id)!;
      const ts = [r.probabilities.correct, r.probabilities.partial, r.probabilities.incorrect];
      parityMax = Math.max(parityMax, ...ts.map((v, i) => Math.abs(v - py[i])));
    }
    decision.push({ id: it.id, arm: "decision", verdict: r.verdict, score: r.score, confidence: r.confidence, needsReview: r.needsReview, feedback: r.reason, fold: k, extra: { reasons: r.reasons, explanationNeeded: r.explanationNeeded } });
  }
}
embedder.flush();

// ---------- Baselines ----------
const heuristic: Prediction[] = items.map((it) => {
  const h = heuristicGrade(it.expected, it.studentAnswer);
  return { id: it.id, arm: "baseline-heuristic", verdict: h.accurate ? "correct" : "incorrect", score: h.score, feedback: h.feedback };
});
const exact: Prediction[] = wordItems.map((it) => {
  const req = toRequest(it, units);
  const forms = [req.target!.phrase, ...(req.target!.alternates ?? []), ...(req.target!.reading ? [req.target!.reading] : [])].map((f) => normalizeAnswer(f, it.lang));
  const ok = forms.includes(normalizeAnswer(it.studentAnswer, it.lang));
  return { id: it.id, arm: "baseline-exact-match", verdict: ok ? "correct" : "incorrect", score: ok ? 100 : 0 };
});

// ---------- Latency (fresh embedder, one thread, reference embeddings precomputed) ----------
const tCold0 = performance.now();
const rawEmb = await createTransformersEmbedder({
  dtype: "q8",
  localModelPath: join(ROOT, "models") + "/",
  allowRemoteModels: false,
  sessionOptions: { intraOpNumThreads: 1, interOpNumThreads: 1 },
});
const latEmb = new CachedEmbedder(rawEmb);
const shipped: SemanticModelBundle = JSON.parse(readFileSync(join(ROOT, "src/grader/models/gbdt-semantic.json"), "utf8"));
const latGrader = new DecisionGrader({ embedder: latEmb, semanticModel: shipped, lexicon: loadLexicon(), spelling: shippedSpelling });
await latGrader.grade(toRequest(semItems[0], units));
const coldStartMs = performance.now() - tCold0;

const latencies: Record<string, number[]> = { word: [], semantic: [] };
for (const pass of [0, 1]) {
  for (const it of items) {
    const req = toRequest(it, units);
    if (it.type !== "word") {
      // Production stores reference-side embeddings with the question, so only student text is embedded per request.
      const refs = [it.expected, it.prompt, it.criteria ?? " ", ...clauses(it.expected)];
      latEmb.prime((await rawEmb.embed(refs)).map((v, i) => [refs[i], v] as [string, Float32Array]));
    }
    const studentTexts = [it.studentAnswer, ...clauses(it.studentAnswer), normalizeAnswer(it.studentAnswer, "en")];
    for (const t of studentTexts) (latEmb as any).cache?.delete?.(t);
    const t0 = performance.now();
    await latGrader.grade(req);
    const dt = performance.now() - t0;
    if (pass === 1) latencies[it.type === "word" ? "word" : "semantic"].push(dt);
  }
}
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
const latencyStats = Object.fromEntries(
  Object.entries(latencies).map(([k, xs]) => [k, { n: xs.length, mean: xs.reduce((a, b) => a + b, 0) / xs.length, p50: pct(xs, 50), p95: pct(xs, 95), max: Math.max(...xs) }]),
);

// ---------- Write ----------
const P = join(OUT, "predictions");
writeJsonl(join(P, "decision.jsonl"), decision);
writeJsonl(join(P, "baseline-heuristic.jsonl"), heuristic);
writeJsonl(join(P, "baseline-exact-match.jsonl"), exact);
for (const ab of ABLATIONS.slice(1)) writeJsonl(join(P, `${ab.name}.jsonl`), wordPreds[ab.name]);
writeFileSync(join(ROOT, "src/grader/models/spelling-params.json"), JSON.stringify(shippedSpelling, null, 2));
writeFileSync(
  join(OUT, "decision-meta.json"),
  JSON.stringify({ wordParamsByFold: wordParamsByFold.decision, shippedSpelling, tsPythonParityMaxAbsDiff: parityMax, coldStartMs, latencyStats, threads: 1, cpu: "sandbox x86_64, 1 ONNX thread" }, null, 2),
);
const acc = (preds: Prediction[]) => {
  const byId = new Map(items.map((i) => [i.id, i]));
  return (preds.filter((p) => byId.get(p.id)!.label === p.verdict).length / preds.length).toFixed(3);
};
console.log("word 3-way accuracy:", Object.fromEntries(ABLATIONS.map((a) => [a.name, acc(wordPreds[a.name])])));
console.log("decision overall 3/4-way accuracy:", acc(decision), " TS/Python parity max |dp|:", parityMax.toExponential(2));
console.log("latency:", JSON.stringify(latencyStats), "cold start ms:", coldStartMs.toFixed(0));
console.log("shipped spelling params:", shippedSpelling);
