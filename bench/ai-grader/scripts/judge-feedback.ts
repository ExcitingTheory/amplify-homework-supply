/**
 * Judges grader feedback: for answers labeled correct or partial that the grader passed, does the feedback name
 * what the answer actually lacks (and say nothing is missing when nothing is), without inventing problems?
 *
 *   ANTHROPIC_API_KEY=... npx tsx scripts/judge-feedback.ts --arm=llm-favor-gpt-6-luna-low [--judge=claude-sonnet-5-5]
 *
 * Resumable: out/feedback-judge/<arm>.jsonl. Summary: out/feedback-judge/<arm>-summary.json.
 * Caveat: the judge is a Claude model, and the labels were written with Claude's help.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { anthropicObject } from "./anthropic";
import { ensureDir, loadDataset, OUT, type GroundTruthItem } from "./lib";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.length ? v.join("=") : "true"];
    }),
);
const ARM = args.arm ?? "llm-favor-gpt-6-luna-low";
const JUDGE = args.judge ?? "claude-sonnet-5-5";
const CONCURRENCY = Number(args.concurrency ?? 6);

const Verdict = z.object({
  names_real_gap: z.boolean(),
  invents_problem: z.boolean(),
  note: z.string(),
});

const gt = new Map(loadDataset().map((i) => [i.id, i] as const));
const preds = readFileSync(join(OUT, "predictions", `${ARM}.jsonl`), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const todoAll = preds.filter((p) => {
  const g = gt.get(p.id);
  return g && g.type !== "word" && (g.label === "correct" || g.label === "partial") && (p.verdict === "correct" || p.verdict === "partial");
});
const dir = ensureDir(join(OUT, "feedback-judge"));
const path = join(dir, `${ARM}.jsonl`);
const done = new Set(existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id) : []);
const todo = todoAll.filter((p) => !done.has(p.id));
console.log(`${ARM}: ${todoAll.length} passed answers labeled correct/partial, ${todo.length} to judge with ${JUDGE}`);

function prompt(g: GroundTruthItem, p: any): string {
  const task =
    g.type === "definition"
      ? `Vocabulary word: "${g.prompt}"\nReference definition: "${g.expected}"`
      : `Question: "${g.prompt}"\nReference answer: "${g.expected}"${g.criteria ? `\nInstructor criteria: ${g.criteria}` : ""}`;
  const missing: string[] = Array.isArray(p.extra?.raw?.missing) ? p.extra.raw.missing : [];
  return `${task}
Student answer: <<<${g.studentAnswer}>>>
Teacher's label: ${g.label}${g.tag ? ` (${g.tag})` : ""}${g.label === "correct" ? " - nothing required is missing" : " - on target but something required is missing or imprecise"}

Feedback the grader gave the student:
${missing.length ? `Missing: ${missing.map((m) => `"${m}"`).join("; ")}\n` : ""}"${p.feedback ?? ""}"

Judge the feedback against the reference${g.criteria ? " and criteria" : ""}:
- names_real_gap: true if the feedback names what this answer actually lacks or states imprecisely. If the teacher's label says nothing required is missing, true only if the feedback does not claim anything required is missing (an optional tip is fine).
- invents_problem: true if the feedback says something required is missing or wrong when the reference does not require it, or calls a correct statement wrong.
- note: one short sentence explaining the call.`;
}

let i = 0;
let cost = { in: 0, out: 0 };
async function worker() {
  for (;;) {
    const p = todo[i++];
    if (!p) return;
    const g = gt.get(p.id)!;
    const r = await anthropicObject({ model: JUDGE, system: "You check feedback that an automatic grader gave students. Be strict and literal.", prompt: prompt(g, p), schema: Verdict, maxOutputTokens: 200, temperature: 0, toolName: "judge" });
    cost.in += r.usage.inputTokens;
    cost.out += r.usage.outputTokens;
    appendFileSync(path, JSON.stringify({ id: p.id, label: g.label, type: g.type, missingCount: (p.extra?.raw?.missing ?? []).length, ...r.object }) + "\n");
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

const rows = readFileSync(path, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const by = (label: string) => rows.filter((r) => r.label === label);
const pct = (xs: any[], f: (r: any) => boolean) => (xs.length ? +((100 * xs.filter(f).length) / xs.length).toFixed(1) : null);
const summary = {
  arm: ARM,
  judge: JUDGE,
  partial: { n: by("partial").length, namesRealGap: pct(by("partial"), (r) => r.names_real_gap), inventsProblem: pct(by("partial"), (r) => r.invents_problem) },
  correct: { n: by("correct").length, saysNothingMissing: pct(by("correct"), (r) => r.names_real_gap), inventsProblem: pct(by("correct"), (r) => r.invents_problem), listsMissing: pct(by("correct"), (r) => r.missingCount > 0) },
  judgeTokens: cost,
};
writeFileSync(join(dir, `${ARM}-summary.json`), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary));
