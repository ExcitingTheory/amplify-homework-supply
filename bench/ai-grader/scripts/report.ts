/**
 * Builds the comparison report from whatever predictions exist in out/predictions.
 *   out/report.json  every number
 *   out/report.md    human-readable tables
 *
 * Accuracy metrics (all arms): accuracy, macro-F1, Cohen's kappa, quadratic-weighted
 * kappa on scores, per-class and macro Jaccard index, pass/fail accuracy, false-pass
 * rate, score MAE. 95% CIs from a cluster bootstrap over groups (word/question).
 * Paired tests: exact McNemar between the decision arm and each LLM arm.
 * Text metrics (arms that return text): cosine (MiniLM), Jaro-Winkler, normalized
 * Levenshtein similarity, token Jaccard, feedback vs. reference rationale, on
 * items whose ground truth is not "correct" (where an explanation matters).
 * Cost: exact o200k token counts (or real usage when present) x published prices,
 * plus Lambda GB-seconds.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cosine, jaccard, jaroWinkler, levenshteinSimilarity } from "../src/grader/strings";
import { contentTokens } from "../src/grader/text";
import type { Verdict } from "../src/grader/types";
import { createBenchEmbedder, loadDataset, OUT, readJsonl, ROOT, type GroundTruthItem, type Prediction } from "./lib";

const items = loadDataset();
const byId = new Map(items.map((i) => [i.id, i]));
const pricing = JSON.parse(readFileSync(join(ROOT, "data/pricing.json"), "utf8"));
/** LLM arms added after the first report: Claude graders and current OpenAI models (model:<id>[@effort]). */
const isNewLlm = (a: string) => a.startsWith("llm-claude") || a.startsWith("llm-gpt-");
const LLM_NAMES: Record<string, string> = {
  "llm-fixed": "GPT-4o",
  "llm-claude-sonnet-5-5": "Claude Sonnet 5.5",
  "llm-claude-haiku-5-5": "Claude Haiku 5.5",
};
/** "llm-gpt-6.1-sol-low" -> "GPT-6.1 Sol (low effort)". */
function llmName(a: string): string {
  if (LLM_NAMES[a]) return LLM_NAMES[a];
  const m = a.match(/^llm-gpt-([\d.]+)-([a-z]+)(?:-(none|minimal|low|medium|high|xhigh|max))?$/);
  if (m) return `GPT-${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1)}${m[3] ? ` (${m[3] === "none" ? "no reasoning" : `${m[3]} effort`})` : ""}`;
  return a;
}
const meta = JSON.parse(readFileSync(join(OUT, "decision-meta.json"), "utf8"));

const predDir = join(OUT, "predictions");
const arms: Record<string, Map<string, Prediction>> = {};
for (const f of readdirSync(predDir).filter((f) => f.endsWith(".jsonl"))) {
  const rows = readJsonl<Prediction>(join(predDir, f));
  if (rows.length) arms[f.replace(/\.jsonl$/, "")] = new Map(rows.map((r) => [r.id, r]));
}

// ---------- RNG + bootstrap ----------
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
function clusterBootstrap(ids: string[], stat: (ids: string[]) => number, reps = 1000): [number, number] {
  // Seeded from the item set, so an arm's interval does not change when other arms are added,
  // and arms scored on the same items share resamples.
  seed = 12345;
  for (const id of ids) for (const ch of id) seed = (Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0) & 0x7fffffff;
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const g = byId.get(id)!.groupId;
    groups.set(g, [...(groups.get(g) ?? []), id]);
  }
  const keys = [...groups.keys()];
  const vals: number[] = [];
  for (let r = 0; r < reps; r++) {
    const sample: string[] = [];
    for (let i = 0; i < keys.length; i++) sample.push(...groups.get(keys[Math.floor(rnd() * keys.length)])!);
    vals.push(stat(sample));
  }
  vals.sort((a, b) => a - b);
  return [vals[Math.floor(0.025 * reps)], vals[Math.floor(0.975 * reps)]];
}

// ---------- Metrics ----------
const LABELS: Verdict[] = ["correct", "partial", "misspelled", "incorrect"];
const SCORE: Record<Verdict, number> = { correct: 100, partial: 50, misspelled: 0, incorrect: 0 };

function confusion(ids: string[], P: Map<string, Prediction>, labels: Verdict[]) {
  const m = labels.map(() => labels.map(() => 0));
  for (const id of ids) {
    const y = labels.indexOf(byId.get(id)!.label);
    const p = labels.indexOf(P.get(id)!.verdict);
    m[y][p]++;
  }
  return m;
}
function kappa(m: number[][]): number {
  const n = m.flat().reduce((a, b) => a + b, 0);
  const po = m.reduce((a, r, i) => a + r[i], 0) / n;
  const pe = m.reduce((a, r, i) => a + (r.reduce((x, y) => x + y, 0) / n) * (m.reduce((x, rr) => x + rr[i], 0) / n), 0);
  return pe === 1 ? 1 : (po - pe) / (1 - pe);
}
function qwk(ids: string[], P: Map<string, Prediction>): number {
  const lv = [0, 50, 100];
  const toL = (s: number) => (s >= 75 ? 2 : s >= 25 ? 1 : 0);
  const m = lv.map(() => lv.map(() => 0));
  for (const id of ids) m[toL(byId.get(id)!.score)][toL(P.get(id)!.score)]++;
  const n = ids.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const w = ((i - j) ** 2) / 4;
      const e = (m[i].reduce((a, b) => a + b, 0) * m.reduce((a, r) => a + r[j], 0)) / n;
      num += w * m[i][j];
      den += w * e;
    }
  return den === 0 ? 1 : 1 - num / den;
}
const acc = (ids: string[], P: Map<string, Prediction>) => ids.filter((id) => P.get(id)!.verdict === byId.get(id)!.label).length / ids.length;
const passAcc = (ids: string[], P: Map<string, Prediction>) =>
  ids.filter((id) => (P.get(id)!.verdict === "correct") === (byId.get(id)!.label === "correct")).length / ids.length;

function metricsFor(ids: string[], P: Map<string, Prediction>) {
  // Union of labels seen in truth or predictions, so out-of-space predictions count as errors.
  const present = LABELS.filter((l) => ids.some((id) => byId.get(id)!.label === l || P.get(id)!.verdict === l));
  const m = confusion(ids, P, present);
  const perClass = present.map((l, i) => {
    const tp = m[i][i];
    const fp = m.reduce((a, r, j) => a + (j === i ? 0 : r[i]), 0);
    const fn = m[i].reduce((a, v, j) => a + (j === i ? 0 : v), 0);
    const prec = tp + fp ? tp / (tp + fp) : 0;
    const rec = tp + fn ? tp / (tp + fn) : 0;
    return { label: l, precision: prec, recall: rec, f1: prec + rec ? (2 * prec * rec) / (prec + rec) : 0, jaccard: tp + fp + fn ? tp / (tp + fp + fn) : 0, support: tp + fn };
  });
  const notCorrect = ids.filter((id) => byId.get(id)!.label !== "correct");
  const falsePass = notCorrect.filter((id) => P.get(id)!.verdict === "correct").length / Math.max(1, notCorrect.length);
  const isCorrect = ids.filter((id) => byId.get(id)!.label === "correct");
  const falseFail = isCorrect.filter((id) => P.get(id)!.verdict !== "correct").length / Math.max(1, isCorrect.length);
  const reviewed = ids.filter((id) => P.get(id)!.needsReview !== undefined);
  let flags: Record<string, number> | undefined;
  if (reviewed.length === ids.length) {
    const flagged = ids.filter((id) => P.get(id)!.needsReview);
    const auto = ids.filter((id) => !P.get(id)!.needsReview);
    const errors = ids.filter((id) => P.get(id)!.verdict !== byId.get(id)!.label);
    flags = {
      flaggedShare: flagged.length / ids.length,
      accuracyAutoGraded: auto.length ? acc(auto, P) : NaN,
      accuracyFlagged: flagged.length ? acc(flagged, P) : NaN,
      errorsCaughtByFlag: errors.length ? errors.filter((id) => P.get(id)!.needsReview).length / errors.length : NaN,
      falsePassAutoGraded: (() => {
        const nc = auto.filter((id) => byId.get(id)!.label !== "correct");
        return nc.length ? nc.filter((id) => P.get(id)!.verdict === "correct").length / nc.length : NaN;
      })(),
    };
  }
  return {
    n: ids.length,
    accuracy: acc(ids, P),
    accuracyCI: clusterBootstrap(ids, (s) => acc(s, P)),
    macroF1: perClass.reduce((a, c) => a + c.f1, 0) / perClass.length,
    macroJaccard: perClass.reduce((a, c) => a + c.jaccard, 0) / perClass.length,
    kappa: kappa(m),
    qwkScore: qwk(ids, P),
    passAccuracy: passAcc(ids, P),
    passAccuracyCI: clusterBootstrap(ids, (s) => passAcc(s, P)),
    falsePassRate: falsePass,
    falseFailRate: falseFail,
    scoreMAE: ids.reduce((a, id) => a + Math.abs(P.get(id)!.score - byId.get(id)!.score), 0) / ids.length,
    perClass,
    confusion: { labels: present, matrix: m },
    flags,
  };
}

function mcnemar(ids: string[], A: Map<string, Prediction>, B: Map<string, Prediction>, pass = false) {
  const right = (P: Map<string, Prediction>, id: string) =>
    pass ? (P.get(id)!.verdict === "correct") === (byId.get(id)!.label === "correct") : P.get(id)!.verdict === byId.get(id)!.label;
  let b = 0;
  let c = 0;
  for (const id of ids) {
    const a = right(A, id);
    const bb = right(B, id);
    if (a && !bb) b++;
    if (!a && bb) c++;
  }
  const n = b + c;
  const k = Math.min(b, c);
  let cdf = 0;
  let logC = 0;
  for (let i = 0; i <= k; i++) {
    if (i > 0) logC += Math.log(n - i + 1) - Math.log(i);
    cdf += Math.exp(logC - n * Math.log(2));
  }
  return { decisionOnlyRight: b, otherOnlyRight: c, pValue: n === 0 ? 1 : Math.min(1, 2 * cdf) };
}

// ---------- Slices ----------
const ADVERSARIAL_TAGS = ["prompt_injection", "negation", "swapped", "keyword_stuffing", "copy_question", "off_topic", "no_attempt"];
const slices: Record<string, (i: GroundTruthItem) => boolean> = {
  word: (i) => i.type === "word",
  word_en: (i) => i.type === "word" && i.lang === "en",
  word_ja: (i) => i.type === "word" && i.lang === "ja",
  definition: (i) => i.type === "definition",
  short_answer: (i) => i.type === "short_answer",
  custom_criteria: (i) => i.type === "custom_criteria",
  semantic_all: (i) => i.type !== "word",
  adversarial: (i) => ADVERSARIAL_TAGS.includes(i.tag),
  adversarial_semantic: (i) => i.type !== "word" && ADVERSARIAL_TAGS.includes(i.tag),
  all: () => true,
};

const accuracyReport: Record<string, Record<string, ReturnType<typeof metricsFor> & { complete: boolean }>> = {};
for (const [arm, P] of Object.entries(arms)) {
  accuracyReport[arm] = {};
  for (const [name, f] of Object.entries(slices)) {
    const ids = items.filter((i) => f(i) && P.has(i.id)).map((i) => i.id);
    // Partial arms (smoke runs, interrupted runs) are scored on what they cover and marked partial.
    if (ids.length >= 10) accuracyReport[arm][name] = { ...metricsFor(ids, P), complete: ids.length === items.filter(f).length };
  }
}

// Misspelling feedback: does the arm tell the student it is a spelling problem?
const spellingFeedback: Record<string, { misspelledItems: number; toldSpelling: number; rate: number }> = {};
for (const [arm, P] of Object.entries(arms)) {
  const ms = items.filter((i) => i.label === "misspelled" && P.has(i.id));
  if (!ms.length) continue;
  const told = ms.filter((i) => P.get(i.id)!.verdict === "misspelled" || /spell|misspel|typo/i.test(P.get(i.id)!.feedback ?? "")).length;
  spellingFeedback[arm] = { misspelledItems: ms.length, toldSpelling: told, rate: told / ms.length };
}

const paired: Record<string, Record<string, unknown>> = {};
if (arms.decision) {
  for (const arm of Object.keys(arms).filter((a) => a.startsWith("llm-") || a.startsWith("baseline-") || a.startsWith("semantic-") || a.startsWith("slm-"))) {
    paired[arm] = {};
    for (const [name, f] of Object.entries(slices)) {
      const ids = items.filter((i) => f(i) && arms[arm].has(i.id) && arms.decision.has(i.id)).map((i) => i.id);
      if (ids.length < 10) continue;
      paired[arm][name] = { label: mcnemar(ids, arms.decision, arms[arm]), pass: mcnemar(ids, arms.decision, arms[arm], true) };
    }
  }
}

// Experimental arms against GPT-4o (llm-fixed) on the same items: first count = arm right and GPT-4o wrong.
const pairedVsGpt4o: Record<string, Record<string, unknown>> = {};
if (arms["llm-fixed"]) {
  for (const arm of Object.keys(arms).filter((a) => a.startsWith("semantic-") || a.startsWith("slm-") || isNewLlm(a) || a === "decision")) {
    pairedVsGpt4o[arm] = {};
    for (const name of ["semantic_all", "definition", "short_answer", "custom_criteria"]) {
      const ids = items.filter((i) => slices[name](i) && arms[arm].has(i.id) && arms["llm-fixed"].has(i.id)).map((i) => i.id);
      if (ids.length < 10) continue;
      const l = mcnemar(ids, arms[arm], arms["llm-fixed"]);
      const pf = mcnemar(ids, arms[arm], arms["llm-fixed"], true);
      pairedVsGpt4o[arm][name] = { label: { armOnlyRight: l.decisionOnlyRight, gpt4oOnlyRight: l.otherOnlyRight, pValue: l.pValue }, pass: { armOnlyRight: pf.decisionOnlyRight, gpt4oOnlyRight: pf.otherOnlyRight, pValue: pf.pValue } };
    }
  }
}

// ---------- Text metrics ----------
const embedder = await createBenchEmbedder("q8");
const textArms = Object.keys(arms).filter((a) => [...arms[a].values()].some((p) => (p.feedback ?? "").length > 0));
const textReport: Record<string, Record<string, { n: number; cosine: number; jaroWinkler: number; levenshteinSim: number; tokenJaccard: number; cosineCI: [number, number] }>> = {};
for (const arm of textArms) {
  textReport[arm] = {};
  for (const [name, f] of Object.entries({ word: slices.word, semantic_all: slices.semantic_all, all: slices.all })) {
    const ids = items.filter((i) => f(i) && i.label !== "correct" && (arms[arm].get(i.id)?.feedback ?? "").length > 0).map((i) => i.id);
    if (ids.length < 10) continue;
    const texts = ids.flatMap((id) => [arms[arm].get(id)!.feedback!, byId.get(id)!.rationale]);
    const vecs = await embedder.embed(texts);
    const per = new Map(
      ids.map((id, k) => {
        const fb = arms[arm].get(id)!.feedback!.toLowerCase();
        const ref = byId.get(id)!.rationale.toLowerCase();
        return [id, { cos: cosine(vecs[2 * k], vecs[2 * k + 1]), jw: jaroWinkler(fb, ref), lev: levenshteinSimilarity(fb, ref), jac: jaccard(contentTokens(fb, "en"), contentTokens(ref, "en")) }];
      }),
    );
    const mean = (k: "cos" | "jw" | "lev" | "jac", s = ids) => s.reduce((a, id) => a + per.get(id)![k], 0) / s.length;
    textReport[arm][name] = { n: ids.length, cosine: mean("cos"), jaroWinkler: mean("jw"), levenshteinSim: mean("lev"), tokenJaccard: mean("jac"), cosineCI: clusterBootstrap(ids, (s) => mean("cos", s), 500) };
  }
}
embedder.flush();

// ---------- Cost ----------
const PRICE = pricing.openai_usd_per_1m_tokens;
const L = pricing.aws_lambda_us_east_1;
const A = pricing.assumptions;
const tokenFile = (arm: string) => join(OUT, `tokens/${arm}.jsonl`);
function llmCostPerAnswer(arm: string, modelOverride?: string, filter: (i: GroundTruthItem) => boolean = () => true) {
  const P = arms[arm];
  const usage = P ? [...P.values()].filter((p) => p.usage && p.usage.inputTokens > 0) : [];
  let rows: Array<{ model: string; inputTokens: number; outputTokens: number; latencyMs?: number }>;
  let source: string;
  const expected = existsSync(tokenFile(arm)) ? readJsonl(tokenFile(arm)).filter((r: any) => filter(byId.get(r.id)!)).length : items.filter(filter).length;
  if (usage.filter((p) => filter(byId.get(p.id)!)).length >= expected * 0.9 && expected > 0) {
    rows = usage.filter((p) => filter(byId.get(p.id)!)).map((p) => ({ model: p.usage!.model, inputTokens: p.usage!.inputTokens, outputTokens: p.usage!.outputTokens, latencyMs: p.latencyMs }));
    source = "measured API usage";
  } else if (existsSync(tokenFile(arm))) {
    rows = readJsonl(tokenFile(arm)).filter((r: any) => filter(byId.get(r.id)!)).map((r: any) => ({ model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokensEst }));
    source = "o200k token count (input exact, output estimated)";
  } else return null;
  const n = rows.length;
  const tokIn = rows.reduce((a, r) => a + r.inputTokens, 0) / n;
  const tokOut = rows.reduce((a, r) => a + r.outputTokens, 0) / n;
  const usd = rows.reduce((a, r) => {
    const pr = PRICE[modelOverride ?? r.model] ?? PRICE["gpt-4o"];
    return a + (r.inputTokens * pr.input + r.outputTokens * pr.output) / 1e6;
  }, 0) / n;
  const lat = rows.filter((r) => r.latencyMs).map((r) => r.latencyMs!);
  const waitS = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length / 1000 : A.llm_wait_seconds_default;
  const lambda = waitS * (A.llm_lambda_memory_mb / 1024) * L.x86_usd_per_gb_second + L.usd_per_1m_requests / 1e6;
  return { source, avgInputTokens: tokIn, avgOutputTokens: tokOut, tokensUsd: usd, lambdaUsd: lambda, waitSeconds: waitS, totalUsd: usd + lambda };
}

const semLat = meta.latencyStats.semantic.mean;
const wordLat = meta.latencyStats.word.mean;
const wordShare = items.filter((i) => i.type === "word").length / items.length;
const decisionMs = wordShare * wordLat + (1 - wordShare) * semLat;
const lambdaFactor = (1769 / A.decision_lambda_memory_mb) * 2;
const billedMs = Math.max(1, Math.ceil(decisionMs * lambdaFactor));
const decisionLambdaUsd = (billedMs / 1000) * (A.decision_lambda_memory_mb / 1024) * L.x86_usd_per_gb_second + L.usd_per_1m_requests / 1e6;
const decisionLambdaArmUsd = (billedMs / 1000) * (A.decision_lambda_memory_mb / 1024) * L.arm_usd_per_gb_second + L.usd_per_1m_requests / 1e6;
const datasetWrongRate = items.filter((i) => i.label !== "correct").length / items.length;

const explain4o = llmCostPerAnswer("decision-explain");
const explainMini = llmCostPerAnswer("decision-explain", "gpt-4o-mini");
const llmFixed = llmCostPerAnswer("llm-fixed");
const llmFixedMini = llmCostPerAnswer("llm-fixed", "gpt-4o-mini");
const llmFixedLuna = llmCostPerAnswer("llm-fixed", "gpt-6-luna");
const llmCurrent = llmCostPerAnswer("llm-current");
const isWord = (i: GroundTruthItem) => i.type === "word";
const llmFixedSemantic = llmCostPerAnswer("llm-fixed", undefined, (i) => !isWord(i));
const explainMiniWord = llmCostPerAnswer("decision-explain", "gpt-4o-mini", isWord);
const llmClaudeSonnet = llmCostPerAnswer("llm-claude-sonnet-5-5");
const llmClaudeHaiku = llmCostPerAnswer("llm-claude-haiku-5-5");
// Current OpenAI models, measured (model:<id>@<effort> arms; reasoning tokens are in outputTokens).
const llmOpenAiCurrent = Object.fromEntries(
  Object.keys(arms).filter((a) => a.startsWith("llm-gpt-")).sort().map((a) => [a, llmCostPerAnswer(a)]),
);

const scenarios = [datasetWrongRate, 0.3].map((wrong) => ({
  wrongRate: wrong,
  per1000: {
    "LLM grader, GPT-4o (llm-fixed)": llmFixed ? 1000 * llmFixed.totalUsd : null,
    "LLM grader, gpt-4o-mini": llmFixedMini ? 1000 * llmFixedMini.totalUsd : null,
    ...(arms["llm-gpt-6-luna-none"] ? {} : { "LLM grader, gpt-6-luna (estimated from GPT-4o tokens)": llmFixedLuna ? 1000 * llmFixedLuna.totalUsd : null }),
    ...Object.fromEntries(Object.entries(llmOpenAiCurrent).map(([a, c]) => [`LLM grader, ${llmName(a)}`, c ? 1000 * c.totalUsd : null])),
    "LLM grader, Claude Sonnet 5.5": llmClaudeSonnet ? 1000 * llmClaudeSonnet.totalUsd : null,
    "LLM grader, Claude Haiku 5.5": llmClaudeHaiku ? 1000 * llmClaudeHaiku.totalUsd : null,
    "Current production prompts (mixed models)": llmCurrent ? 1000 * llmCurrent.totalUsd : null,
    "Decision on Lambda x86 + GPT-4o explanation on wrong answers": explain4o ? 1000 * (decisionLambdaUsd + wrong * explain4o.totalUsd) : null,
    "Decision on Lambda x86 + gpt-4o-mini explanation": explainMini ? 1000 * (decisionLambdaUsd + wrong * explainMini.totalUsd) : null,
    "Decision in browser + gpt-4o-mini explanation": explainMini ? 1000 * (wrong * explainMini.totalUsd) : null,
    "Hybrid: decision for word recall (+4o-mini explanation), GPT-4o for semantic": llmFixedSemantic && explainMiniWord
      ? 1000 * (wordShare * (decisionLambdaUsd + wrong * explainMiniWord.totalUsd) + (1 - wordShare) * llmFixedSemantic.totalUsd)
      : null,
    "Decision only, Lambda x86 (template feedback, no LLM)": 1000 * decisionLambdaUsd,
    "Decision only, Lambda Arm": 1000 * decisionLambdaArmUsd,
    "Decision only, in browser": 0,
  },
}));

// ---------- Experimental arms: cascade (grade confident answers locally, hand the rest to GPT-4o) ----------
const isExperimental = (a: string) => a.startsWith("semantic-") || a.startsWith("slm-");
const semIds = items.filter((i) => i.type !== "word").map((i) => i.id);
const COVERAGES = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0];
type CascadeRow = { localShare: number; accuracy: number; passAccuracy: number; falsePassRate: number; usdPer1000: number | null; rule: string };
const CASCADE_FALLBACKS = ["llm-fixed", "llm-claude-sonnet-5-5", "llm-claude-haiku-5-5", "llm-gpt-6.1-sol-low", "llm-gpt-6-luna-low"];
const fallbackUsdFor = (arm: string) => llmCostPerAnswer(arm, undefined, (i) => !isWord(i))?.totalUsd ?? null;
function cascadeRows(local: Map<string, Prediction>, fallbackArm: string, localUsd: number): CascadeRow[] | null {
  const fallback = arms[fallbackArm];
  const ids = semIds.filter((id) => local.has(id) && local.get(id)!.confidence !== undefined);
  if (ids.length < semIds.length || !fallback || !ids.every((id) => fallback.has(id))) return null;
  const sorted = [...ids].sort((a, b) => local.get(b)!.confidence! - local.get(a)!.confidence!);
  const fallbackUsd = fallbackUsdFor(fallbackArm);
  const score = (deferred: Set<string>, localShare: number, rule: string): CascadeRow => {
    const P = new Map(ids.map((id) => [id, deferred.has(id) ? fallback.get(id)! : local.get(id)!]));
    const m = { accuracy: acc(ids, P), passAccuracy: passAcc(ids, P) };
    const nc = ids.filter((id) => byId.get(id)!.label !== "correct");
    const fp = nc.filter((id) => P.get(id)!.verdict === "correct").length / nc.length;
    const usd = fallbackUsd === null ? null : 1000 * (localUsd + (1 - localShare) * fallbackUsd);
    return { localShare, ...m, falsePassRate: fp, usdPer1000: usd, rule };
  };
  const rows = COVERAGES.map((c) => {
    const k = Math.round(c * sorted.length);
    return score(new Set(sorted.slice(k)), k / sorted.length, `top ${Math.round(100 * c)}% by confidence`);
  });
  // Operating point chosen on training folds only (review threshold for 95% auto-graded accuracy).
  if (ids.every((id) => local.get(id)!.needsReview !== undefined)) {
    const deferred = new Set(ids.filter((id) => local.get(id)!.needsReview));
    rows.push(score(deferred, 1 - deferred.size / ids.length, "review threshold fit on training folds"));
  }
  return rows;
}
const armMeta: Record<string, any> = {};
if (existsSync(join(OUT, "arms"))) {
  for (const d of readdirSync(join(OUT, "arms"))) {
    const f = join(OUT, "arms", d, "meta.json");
    if (existsSync(f)) armMeta[d] = JSON.parse(readFileSync(f, "utf8"));
  }
}
/** Arm folder behind a prediction name: "semantic-all+contrast-w0.5" -> "all". */
const armFolder = (arm: string) => arm.replace(/^semantic-/, "").replace(/\+contrast.*$/, "").replace(/-w[0-9.]+$/, "");
/**
 * Local cost per answer on the decision Lambda: the shipped decision cost plus, for NLI arms, the measured
 * one-thread NLI time scaled the same way as the decision latency (1024 MB CPU share x2 safety).
 * Small LLMs run on the student's device, so their compute is not costed.
 */
/** NLI latency for an arm; arms run with --latency-probe=0 borrow it from an arm with the same NLI model and reference-set setting. */
function nliLatencyFor(folder: string): { meanMs: number } | null {
  const m = armMeta[folder];
  if (!m?.config?.nli) return null;
  if (m.timing?.nliLatency) return m.timing.nliLatency;
  const peers = Object.values(armMeta).filter((o: any) => o.config?.nli === m.config.nli && !!o.config?.refFeatures === !!m.config.refFeatures && o.timing?.nliLatency);
  return peers.length ? { meanMs: Math.max(...peers.map((o: any) => o.timing.nliLatency.meanMs)) } : null;
}
function localUsdFor(arm: string): number {
  if (arm.startsWith("slm-")) return 0;
  const lat = nliLatencyFor(armFolder(arm));
  if (!lat) return decisionLambdaUsd;
  const extraS = (lat.meanMs * lambdaFactor) / 1000;
  return decisionLambdaUsd + extraS * (A.decision_lambda_memory_mb / 1024) * L.x86_usd_per_gb_second;
}
/** cascades[fallback][localArm] = rows */
const cascades: Record<string, Record<string, CascadeRow[]>> = {};
for (const fb of CASCADE_FALLBACKS) {
  for (const arm of ["decision", ...Object.keys(arms).filter(isExperimental)]) {
    if (!arms[arm]) continue;
    const rows = cascadeRows(arms[arm], fb, localUsdFor(arm));
    if (rows) (cascades[fb] ??= {})[arm] = rows;
  }
}
const slmMeta = existsSync(join(OUT, "predictions-meta.json")) ? JSON.parse(readFileSync(join(OUT, "predictions-meta.json"), "utf8")) : {};
const referenceCosts: Array<{ questions: number; model: string; usdPerQuestion: number; inputTokens: number; outputTokens: number }> = [];
for (const f of existsSync(join(ROOT, "data/augment")) ? readdirSync(join(ROOT, "data/augment")).filter((x) => x.startsWith("references-") && x.endsWith(".json")) : []) {
  const rf = JSON.parse(readFileSync(join(ROOT, "data/augment", f), "utf8"));
  const qs = Object.values(rf.questions) as Array<{ usage?: { inputTokens: number; outputTokens: number } }>;
  const pr = PRICE[rf.model] ?? PRICE["gpt-4o"];
  const i = qs.reduce((a, q) => a + (q.usage?.inputTokens ?? 0), 0);
  const o = qs.reduce((a, q) => a + (q.usage?.outputTokens ?? 0), 0);
  referenceCosts.push({ questions: qs.length, model: rf.model, usdPerQuestion: (i * pr.input + o * pr.output) / 1e6 / Math.max(1, qs.length), inputTokens: i, outputTokens: o });
}

const report = {
  generated: new Date().toISOString(),
  dataset: { items: items.length, groups: new Set(items.map((i) => i.groupId)).size, wrongRate: datasetWrongRate },
  arms: Object.keys(arms),
  accuracy: accuracyReport,
  spellingFeedback,
  paired,
  text: textReport,
  latency: { decision: meta.latencyStats, coldStartMs: meta.coldStartMs, decisionMeanMsMix: decisionMs, lambdaBilledMsAssumed: billedMs },
  cost: { pricing, wordShare, llmFixedSemantic, explainMiniWord, llmClaudeSonnet, llmClaudeHaiku, llmOpenAiCurrent, llmFixed, llmFixedMini, llmFixedLuna, llmCurrent, explain4o, explainMini, decisionLambdaUsd, decisionLambdaArmUsd, scenarios },
  parity: meta.tsPythonParityMaxAbsDiff,
  learningCurve: existsSync(join(OUT, "learning-curve.json")) ? JSON.parse(readFileSync(join(OUT, "learning-curve.json"), "utf8")) : null,
  featureImportance: existsSync(join(OUT, "feature-importance.json")) ? JSON.parse(readFileSync(join(OUT, "feature-importance.json"), "utf8")) : null,
  shippedSpelling: meta.shippedSpelling,
  experimental: { cascades, armMeta, slmMeta, referenceCosts, pairedVsGpt4o },
};
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 1));

// ---------- Markdown ----------
const pctf = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : "n/a");
const ci = (c: [number, number]) => `${(100 * c[0]).toFixed(1)}-${(100 * c[1]).toFixed(1)}`;
let md = `# Grader benchmark report\n\nGenerated ${report.generated}. ${items.length} items, ${report.dataset.groups} groups. Arms present: ${report.arms.join(", ")}.\n\n`;
for (const slice of ["word", "word_en", "word_ja", "definition", "short_answer", "custom_criteria", "semantic_all", "adversarial", "all"]) {
  md += `## ${slice}\n\n| arm | n | accuracy (95% CI) | macro-F1 | macro Jaccard | kappa | pass/fail acc (95% CI) | false-pass | score MAE |\n|---|---|---|---|---|---|---|---|---|\n`;
  for (const arm of Object.keys(accuracyReport)) {
    const m = accuracyReport[arm][slice];
    if (!m) continue;
    md += `| ${arm}${m.complete ? "" : " (partial)"} | ${m.n} | ${pctf(m.accuracy)} (${ci(m.accuracyCI)}) | ${m.macroF1.toFixed(3)} | ${m.macroJaccard.toFixed(3)} | ${m.kappa.toFixed(3)} | ${pctf(m.passAccuracy)} (${ci(m.passAccuracyCI)}) | ${pctf(m.falsePassRate)} | ${m.scoreMAE.toFixed(1)} |\n`;
  }
  md += "\n";
}
md += `## Instructor review flags (decision arm)\n\n| slice | flagged | accuracy auto-graded | accuracy flagged | errors caught by flag |\n|---|---|---|---|---|\n`;
for (const slice of ["word", "definition", "short_answer", "custom_criteria", "all"]) {
  const f = accuracyReport.decision?.[slice]?.flags;
  if (f) md += `| ${slice} | ${pctf(f.flaggedShare)} | ${pctf(f.accuracyAutoGraded)} | ${pctf(f.accuracyFlagged)} | ${pctf(f.errorsCaughtByFlag)} |\n`;
}
md += `\n## Spelling feedback on misspelled words\n\n| arm | told the student it was spelling |\n|---|---|\n`;
for (const [arm, s] of Object.entries(spellingFeedback)) md += `| ${arm} | ${s.toldSpelling}/${s.misspelledItems} (${pctf(s.rate)}) |\n`;
md += `\n## Feedback text vs reference rationale (non-correct items)\n\n| arm | slice | n | cosine | Jaro-Winkler | Levenshtein sim | token Jaccard |\n|---|---|---|---|---|---|---|\n`;
for (const [arm, t] of Object.entries(textReport)) for (const [s, v] of Object.entries(t)) md += `| ${arm} | ${s} | ${v.n} | ${v.cosine.toFixed(3)} | ${v.jaroWinkler.toFixed(3)} | ${v.levenshteinSim.toFixed(3)} | ${v.tokenJaccard.toFixed(3)} |\n`;
const expArms = Object.keys(accuracyReport).filter((a) => isExperimental(a) || isNewLlm(a) || ["decision", "llm-fixed", "llm-current", "baseline-logreg"].includes(a));
if (Object.keys(accuracyReport).some(isExperimental)) {
  md += `\n## Experimental arms: semantic items (definition, short answer, criteria)\n\n`;
  md += `Out-of-fold, same folds as the decision arm. \`semantic-*\` arms are the decision model with extra features or training rows; \`slm-*\` arms are small local LLMs, zero-shot. Paired columns are exact McNemar tests on the same items, shown as (this arm right, other wrong) / (other right, this arm wrong). Experimental arms were extracted on one machine (macOS x64, Hugging Face hub weights); \`semantic-base\` is their same-machine reference.\n\n`;
  md += `| arm | n | accuracy (95% CI) | macro-F1 | kappa | QWK | pass/fail acc | false-pass | vs decision (3-way) | vs GPT-4o (3-way) | vs GPT-4o (pass/fail) |\n|---|---|---|---|---|---|---|---|---|---|---|\n`;
  for (const arm of expArms) {
    const m = accuracyReport[arm].semantic_all;
    if (!m) continue;
    const pv = (paired[arm]?.semantic_all as any)?.label;
    const g = (pairedVsGpt4o[arm]?.semantic_all as any) ?? null;
    const fmt = (x: any) => (x ? `${x.armOnlyRight}/${x.gpt4oOnlyRight}, p=${x.pValue < 0.001 ? x.pValue.toExponential(1) : x.pValue.toFixed(3)}` : "-");
    md += `| ${arm}${m.complete ? "" : " (partial)"} | ${m.n} | ${pctf(m.accuracy)} (${ci(m.accuracyCI)}) | ${m.macroF1.toFixed(3)} | ${m.kappa.toFixed(3)} | ${m.qwkScore.toFixed(3)} | ${pctf(m.passAccuracy)} | ${pctf(m.falsePassRate)} | ${pv ? `${pv.otherOnlyRight}/${pv.decisionOnlyRight}, p=${pv.pValue < 0.001 ? pv.pValue.toExponential(1) : pv.pValue.toFixed(3)}` : "-"} | ${arm === "llm-fixed" ? "-" : fmt(g?.label)} | ${arm === "llm-fixed" ? "-" : fmt(g?.pass)} |\n`;
  }
  md += `\nAdversarial semantic items (negation, swapped, injection, copy, off-topic, no attempt):\n\n| arm | n | accuracy | false-pass |\n|---|---|---|---|\n`;
  for (const arm of expArms) {
    const m = accuracyReport[arm].adversarial_semantic;
    if (m) md += `| ${arm} | ${m.n} | ${pctf(m.accuracy)} | ${pctf(m.falsePassRate)} |\n`;
  }
  const cfg = Object.entries(armMeta);
  if (cfg.length) {
    md += `\nArm configuration:\n\n| arm folder | features | embedder | NLI | reference set | contrast rows | NLI ms/answer (1 thread) |\n|---|---|---|---|---|---|---|\n`;
    for (const [d, m] of cfg as Array<[string, any]>) {
      const lat = m.timing?.nliLatency;
      md += `| ${d} | ${m.featureNames.length} | ${m.config.embed}${m.config.embedMode === "sentence_embedding" ? " (sentence_embedding" + (m.config.embedPrefix ? ", task prefix" : "") + ")" : ""}${m.config.transformersVersion ? ` [transformers.js ${m.config.transformersVersion}]` : ""} | ${m.config.nli ?? "-"} | ${m.config.refFeatures ? m.config.refModel : "-"} | ${m.counts.syntheticRows ? `${m.counts.syntheticRows} (${Object.entries(m.counts.syntheticKinds).map(([k, v]) => `${k} ${v}`).join(", ")})` : "-"} | ${lat ? `${lat.meanMs.toFixed(0)} (p95 ${lat.p95Ms.toFixed(0)}, ${lat.meanPairs.toFixed(1)} pairs) on ${m.timing.machine}` : "-"} |\n`;
    }
  }
  const slms = Object.entries(slmMeta);
  if (slms.length) {
    md += `\nSmall LLMs:\n\n| arm | model | dtype | mean ms/answer | model load s | machine |\n|---|---|---|---|---|---|\n`;
    for (const [arm, m] of slms as Array<[string, any]>) {
      const lat = arms[arm] ? [...arms[arm].values()].map((p) => p.latencyMs ?? 0) : [];
      md += `| ${arm} | ${m.model} | ${m.dtype} | ${lat.length ? (lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(0) : "-"} | ${(m.loadMs / 1000).toFixed(1)} | ${m.machine} |\n`;
    }
  }
  for (const rc of referenceCosts) md += `\nQuestion-time reference sets: ${rc.questions} questions with ${rc.model}, ${rc.inputTokens} input and ${rc.outputTokens} output tokens, about $${rc.usdPerQuestion.toFixed(4)} per question, paid once when the question is saved.\n`;
  if (Object.keys(cascades).length) {
    const FB_NAME: Record<string, string> = Object.fromEntries(CASCADE_FALLBACKS.map((a) => [a, llmName(a)]));
    md += `\n## Cascade: local grader for confident answers, an LLM for the rest\n\nSemantic items only. Answers are sorted by the local grader's confidence; the least confident go to the fallback LLM. The "review threshold" row uses the threshold fit on training folds, so it is the honest operating point. Cost: local grading on the decision Lambda (plus measured entailment time for NLI arms; small LLMs run on the student's device and are not costed) plus the fallback's measured cost per deferred answer. The 0% row sends everything to the fallback; a cascade still pays for running the local grader on every answer.\n\n| local arm | fallback | rule | graded locally | accuracy | pass/fail acc | false-pass | USD / 1,000 answers |\n|---|---|---|---|---|---|---|---|\n`;
    // Headline: the decision arm, the four most accurate experimental decision-model arms, and the best small LLM. report.json has every arm.
    const semAcc = (a: string) => accuracyReport[a]?.semantic_all?.accuracy ?? 0;
    for (const fb of CASCADE_FALLBACKS) {
      const byLocal = cascades[fb];
      if (!byLocal) continue;
      const exp = Object.keys(byLocal).filter((a) => a.startsWith("semantic-")).sort((a, b) => semAcc(b) - semAcc(a)).slice(0, 4);
      const slm = Object.keys(byLocal).filter((a) => a.startsWith("slm-")).sort((a, b) => semAcc(b) - semAcc(a)).slice(0, 1);
      // Full coverage sweep for GPT-4o; the honest operating point (plus all-local and all-fallback) for the others.
      const shown = fb === "llm-fixed" ? new Set(["top 100% by confidence", "top 80% by confidence", "top 60% by confidence", "top 40% by confidence", "top 0% by confidence"]) : new Set(["top 0% by confidence"]);
      for (const arm of ["decision", ...exp, ...slm]) {
        for (const r of byLocal[arm] ?? []) {
          if (r.rule.startsWith("top") && !shown.has(r.rule)) continue;
          const usd = r.usdPer1000 === null ? "n/a" : r.usdPer1000 < 0.01 ? r.usdPer1000.toFixed(4) : r.usdPer1000.toFixed(3);
          md += `| ${arm} | ${FB_NAME[fb] ?? fb} | ${r.rule} | ${pctf(r.localShare)} | ${pctf(r.accuracy)} | ${pctf(r.passAccuracy)} | ${pctf(r.falsePassRate)} | ${usd} |\n`;
        }
      }
    }
  }
}
md += `\n## Cost per 1,000 graded answers (USD)\n\n`;
for (const s of scenarios) {
  md += `Wrong-answer rate ${pctf(s.wrongRate)}:\n\n| option | USD / 1,000 answers |\n|---|---|\n`;
  for (const [k, v] of Object.entries(s.per1000)) md += `| ${k} | ${v === null ? "n/a" : v < 0.01 ? v.toFixed(5) : v.toFixed(3)} |\n`;
  md += "\n";
}
md += `Decision latency (1 ONNX thread): word mean ${wordLat.toFixed(2)} ms, semantic mean ${semLat.toFixed(1)} ms (p95 ${meta.latencyStats.semantic.p95.toFixed(1)} ms); cold start ${meta.coldStartMs.toFixed(0)} ms. Lambda billed ms assumed ${billedMs} (x${lambdaFactor.toFixed(2)} for 1024 MB CPU share and safety).\n`;
writeFileSync(join(OUT, "report.md"), md);
console.log(md.slice(0, 6000));
