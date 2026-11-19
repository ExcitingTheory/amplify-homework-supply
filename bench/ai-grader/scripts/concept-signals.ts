/**
 * Per-key-idea coverage signals for "what is the student missing?" (no LLM).
 *
 * For every open-ended answer and every key idea in its Claude answer key (concept + synonyms):
 *   - lexical: the concept or a synonym appears (content words, typo-tolerant), as in conceptRecall
 *   - emb: best EmbeddingGemma cosine between the idea's forms and the answer (whole answer and each clause)
 *   - entail / contra: best entailment probability, and the matching contradiction probability, that the answer
 *     implies the idea (premise = answer, hypothesis = form), with nli-deberta-v3-xsmall
 * Syntactic signals are computed separately (scripts/concept_syntax.py, spaCy).
 *
 *   npx tsx scripts/concept-signals.ts   -> out/concepts/signals.jsonl
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clauses } from "../src/grader/text";
import { conceptRecall, type ReferenceFile } from "../src/grader/references";
import { CachedNli, createTransformersNli } from "../src/grader/nli";
import { createBenchEmbedder, ensureDir, loadEnglishDataset, OUT, ROOT } from "./lib";

const REFS = "data/augment/references-claude-sonnet-5-5.json";
const refs: ReferenceFile = JSON.parse(readFileSync(join(ROOT, REFS), "utf8"));
const items = loadEnglishDataset().filter((i) => i.type !== "word");
const embed = await createBenchEmbedder("q4", "onnx-community/embeddinggemma-300m-ONNX", "task: sentence similarity | query: ", "sentence_embedding");
const nli = new CachedNli(await createTransformersNli({ modelId: "Xenova/nli-deberta-v3-xsmall", dtype: "q8" }), 1e9);

const cos = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

const rows: string[] = [];
let n = 0;
for (const it of items) {
  const set = refs.questions[it.groupId]?.set;
  if (!set) continue;
  const answer = it.studentAnswer.trim();
  const parts = [answer, ...clauses(answer, "en").filter((c) => c && c !== answer)];
  const partVecs = await embed.embed(parts);
  const concepts = [];
  for (const c of set.concepts) {
    const forms = [c.concept, ...c.synonyms].filter(Boolean);
    const formVecs = await embed.embed(forms);
    let emb = -1;
    for (const f of formVecs) for (const p of partVecs) emb = Math.max(emb, cos(f, p));
    const scores = answer ? await nli.score(forms.map((f) => [answer, f] as [string, string])) : forms.map(() => ({ entailment: 0, neutral: 1, contradiction: 0 }));
    const best = scores.reduce((a, s) => (s.entailment > a.entailment ? s : a), scores[0]);
    concepts.push({
      concept: c.concept,
      lexical: conceptRecall(answer, [c], "en"),
      emb: +emb.toFixed(4),
      entail: +best.entailment.toFixed(4),
      contra: +Math.max(...scores.map((s) => s.contradiction)).toFixed(4),
    });
  }
  const [refVec] = await embed.embed([it.expected]);
  const [ref] = answer ? await nli.score([[answer, it.expected]]) : [{ entailment: 0, neutral: 1, contradiction: 0 }];
  rows.push(JSON.stringify({ id: it.id, groupId: it.groupId, type: it.type, label: it.label, tag: it.tag, refEmb: +cos(partVecs[0], refVec).toFixed(4), refEntail: +ref.entailment.toFixed(4), refContra: +ref.contradiction.toFixed(4), concepts }));
  if (++n % 50 === 0) console.log(`  ${n}/${items.length}`);
}
embed.flush();
const out = join(ensureDir(join(OUT, "concepts")), "signals.jsonl");
writeFileSync(out, rows.join("\n") + "\n");
console.log(`${rows.length} answers -> ${out}`);
