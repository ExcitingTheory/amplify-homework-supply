/**
 * Browser integration sketch (not wired in; production changes need sign-off).
 *
 * Replaces the keyword heuristic in src/offline/AIRouter.ts -> gradeAnswerHeuristic
 * with the decision grader, reusing the MiniLM model the app already ships
 * for offline search (src/offline/LocalEmbeddingModel.ts). Nothing new to download
 * except the GBDT JSON (~2.6 MB, ~0.3 MB gzipped) and the lexicon (~0.2 MB gzipped),
 * both cacheable by the service worker (src/sw.ts / Serwist).
 *
 * Suggested wiring in AIRouter.gradeAnswer():
 *   if (!online) return offlineDecisionGrader.grade(req)   // was gradeAnswerHeuristic
 *   online -> POST /api/grade-decision (Lambda) or grade in-browser and only call the
 *             explanation endpoint when result.explanationNeeded
 * Results carry needsReview; write it into Grade.data[nodeKey].review so the
 * instructor review drawer can filter on it (no schema change: Grade.data is JSON).
 */
import { embedBatch, loadModel } from "../../../src/offline/LocalEmbeddingModel";
import { CachedEmbedder, DecisionGrader, type Embedder, type Lexicon, type SemanticModelBundle, type SpellingParams } from "../src/grader";

const repoEmbedder: Embedder = {
  id: "Xenova/all-MiniLM-L6-v2@q8",
  async embed(texts) {
    await loadModel();
    const out = await embedBatch(texts);
    return out.map((r) => Float32Array.from(r.embedding));
  },
};

let grader: DecisionGrader | null = null;

export async function getOfflineDecisionGrader(): Promise<DecisionGrader> {
  if (grader) return grader;
  const [model, spelling, words] = await Promise.all([
    fetch("/grader/gbdt-semantic.json").then((r) => r.json() as Promise<SemanticModelBundle>),
    fetch("/grader/spelling-params.json").then((r) => r.json() as Promise<SpellingParams>),
    fetch("/grader/en-scowl60.txt").then((r) => r.text()),
  ]);
  const set = new Set(words.split("\n"));
  const lexicon: Lexicon = { has: (w) => set.has(w.toLowerCase()) };
  grader = new DecisionGrader({ embedder: new CachedEmbedder(repoEmbedder), semanticModel: model, lexicon, spelling });
  return grader;
}
