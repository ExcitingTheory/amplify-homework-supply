/**
 * Report for the translated multilingual set (out/ml/report.md, out/ml/report.json).
 *
 * Every arm in out/ml/predictions is scored per language on the same translated items. The
 * "English" column is the same arm's English prediction for the source items (out/predictions),
 * so each row reads as: how much accuracy does this grader lose outside English?
 * 95% CIs: cluster bootstrap over questions. Paired tests: exact McNemar against GPT-4o and
 * Claude Haiku on the same items.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDir, loadEnglishDataset, readJsonl, ROOT, type GroundTruthItem, type Prediction } from "./lib";

const ML_OUT = join(ROOT, "out/ml");
const ml: GroundTruthItem[] = readFileSync(join(ROOT, "data/multilingual/ground-truth-ml.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const byId = new Map<string, GroundTruthItem>([...ml, ...loadEnglishDataset()].map((i) => [i.id, i]));
const LANGS = ["ja", "zh", "es", "fr", "de"];
const pricing = JSON.parse(readFileSync(join(ROOT, "data/pricing.json"), "utf8")).openai_usd_per_1m_tokens;

const load = (dir: string) => {
  const arms: Record<string, Map<string, Prediction>> = {};
  if (!existsSync(dir)) return arms;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
    const rows = readJsonl<Prediction>(join(dir, f));
    if (rows.length) arms[f.replace(/\.jsonl$/, "")] = new Map(rows.map((r) => [r.id, r]));
  }
  return arms;
};
const mlArms = load(join(ML_OUT, "predictions"));
const enArms = load(join(ROOT, "out/predictions"));

let seed = 1;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const right = (P: Map<string, Prediction>, id: string) => P.get(id)!.verdict === byId.get(id)!.label;
const acc = (ids: string[], P: Map<string, Prediction>) => ids.filter((id) => right(P, id)).length / ids.length;
const passAcc = (ids: string[], P: Map<string, Prediction>) => ids.filter((id) => (P.get(id)!.verdict === "correct") === (byId.get(id)!.label === "correct")).length / ids.length;
const falsePass = (ids: string[], P: Map<string, Prediction>) => {
  const nc = ids.filter((id) => byId.get(id)!.label !== "correct");
  return nc.filter((id) => P.get(id)!.verdict === "correct").length / Math.max(1, nc.length);
};
function ci(ids: string[], P: Map<string, Prediction>, reps = 1000): [number, number] {
  seed = 7;
  for (const id of ids) for (const ch of id) seed = (Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0) & 0x7fffffff;
  const groups = new Map<string, string[]>();
  for (const id of ids) groups.set(byId.get(id)!.groupId, [...(groups.get(byId.get(id)!.groupId) ?? []), id]);
  const keys = [...groups.keys()];
  const vals: number[] = [];
  for (let r = 0; r < reps; r++) {
    const s: string[] = [];
    for (let i = 0; i < keys.length; i++) s.push(...groups.get(keys[Math.floor(rnd() * keys.length)])!);
    vals.push(acc(s, P));
  }
  vals.sort((a, b) => a - b);
  return [vals[Math.floor(0.025 * reps)], vals[Math.floor(0.975 * reps)]];
}
function mcnemar(ids: string[], A: Map<string, Prediction>, B: Map<string, Prediction>) {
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
  return { armOnlyRight: b, otherOnlyRight: c, pValue: n === 0 ? 1 : Math.min(1, 2 * cdf) };
}

const allIds0 = ml.map((i) => i.id);
const baseIds = [...new Set(ml.map((i) => i.baseId!))];
// Some runs can stop early (e.g. an API credit limit). Every arm is scored on the items all arms covered,
// so the comparison stays paired; arms that cover less than half the set are reported separately.
const covered = Object.entries(mlArms).filter(([, P]) => allIds0.filter((id) => P.has(id)).length >= allIds0.length / 2);
const allIds = allIds0.filter((id) => covered.every(([, P]) => P.has(id)));
const report: Record<string, any> = { items: ml.length, scoredItems: allIds.length, baseItems: baseIds.length, languages: LANGS, arms: {} };
for (const [arm, P] of Object.entries(mlArms)) {
  const ids = allIds.filter((id) => P.has(id));
  if (ids.length < 10) continue;
  const en = enArms[arm];
  const coveredBase = new Set(ids.map((id) => byId.get(id)!.baseId!));
  const enIds = en ? baseIds.filter((id) => en.has(id) && coveredBase.has(id)) : [];
  const perLang: Record<string, any> = {};
  for (const lang of LANGS) {
    const li = ids.filter((id) => byId.get(id)!.lang === lang);
    if (li.length) perLang[lang] = { n: li.length, accuracy: acc(li, P), passAccuracy: passAcc(li, P), falsePassRate: falsePass(li, P) };
  }
  const usage = [...P.values()].filter((p) => p.usage && p.usage.inputTokens > 0);
  let usdPer1000: number | null = null;
  if (usage.length >= ids.length * 0.9) {
    usdPer1000 = (1000 * usage.reduce((a, p) => a + (p.usage!.inputTokens * (pricing[p.usage!.model]?.input ?? 2.5) + p.usage!.outputTokens * (pricing[p.usage!.model]?.output ?? 10)) / 1e6, 0)) / usage.length;
  }
  report.arms[arm] = {
    complete: ids.length === allIds.length,
    n: ids.length,
    accuracy: acc(ids, P),
    accuracyCI: ci(ids, P),
    passAccuracy: passAcc(ids, P),
    falsePassRate: falsePass(ids, P),
    english: enIds.length ? { n: enIds.length, accuracy: acc(enIds, en!), falsePassRate: falsePass(enIds, en!) } : null,
    perLang,
    vsGpt4o: mlArms["llm-fixed"] && arm !== "llm-fixed" ? mcnemar(ids.filter((id) => mlArms["llm-fixed"].has(id)), P, mlArms["llm-fixed"]) : null,
    vsHaiku: mlArms["llm-claude-haiku-5-5"] && arm !== "llm-claude-haiku-5-5" ? mcnemar(ids.filter((id) => mlArms["llm-claude-haiku-5-5"].has(id)), P, mlArms["llm-claude-haiku-5-5"]) : null,
    usdPer1000,
  };
}
ensureDir(ML_OUT);
writeFileSync(join(ML_OUT, "report.json"), JSON.stringify(report, null, 1));

const pct = (x: number | undefined) => (x === undefined || !Number.isFinite(x) ? "-" : `${(100 * x).toFixed(1)}%`);
const p = (m: any) => (m ? `${m.armOnlyRight}/${m.otherOnlyRight}, p=${m.pValue < 0.001 ? m.pValue.toExponential(1) : m.pValue.toFixed(3)}` : "-");
const order = Object.entries(report.arms).sort((a: any, b: any) => b[1].accuracy - a[1].accuracy);
const scoredTypes = new Map<string, number>();
for (const id of allIds) scoredTypes.set(byId.get(id)!.type, (scoredTypes.get(byId.get(id)!.type) ?? 0) + 1);
let md = `# Multilingual benchmark\n\n${ml.length} translated open-ended items (${baseIds.length} English source items x ${LANGS.length} languages: ${LANGS.join(", ")}). Labels are the English labels. Every arm is scored on the ${allIds.length} items all arms covered (${[...scoredTypes].map(([t, n]) => `${t} ${n}`).join(", ")}). English column: the same grader on the same source items.\n\n`;
md += `| arm | English | all translated (95% CI) | ${LANGS.join(" | ")} | pass/fail | false-pass | vs GPT-4o | vs Claude Haiku | USD / 1,000 |\n|---|---|---|${LANGS.map(() => "---").join("|")}|---|---|---|---|---|\n`;
for (const [arm, m] of order as Array<[string, any]>) {
  md += `| ${arm} | ${m.english ? pct(m.english.accuracy) : "-"} | ${pct(m.accuracy)} (${(100 * m.accuracyCI[0]).toFixed(1)}-${(100 * m.accuracyCI[1]).toFixed(1)}) | ${LANGS.map((l) => pct(m.perLang[l]?.accuracy)).join(" | ")} | ${pct(m.passAccuracy)} | ${pct(m.falsePassRate)} | ${p(m.vsGpt4o)} | ${p(m.vsHaiku)} | ${m.usdPer1000 === null ? "-" : m.usdPer1000.toFixed(3)} |\n`;
}
writeFileSync(join(ML_OUT, "report.md"), md);
console.log(md);
