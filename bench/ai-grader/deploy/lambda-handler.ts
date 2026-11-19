/**
 * Lambda sketch for the decision grader (not wired into amplify/; backend
 * changes need sign-off). Bundle it like amplify/functions/embeddings:
 * NodejsFunction, Node 20, 1024 MB, ESM, onnxruntime-node external.
 *
 * Request:  { request: GradeRequest, explain?: boolean }
 * Response: GradeResult (UI-compatible: answer, reason, score) plus
 *           explanation fields when explain=true and the verdict is not correct.
 *
 * Model, lexicon, and embedder live in module scope so warm invocations
 * skip loading (~350 ms cold start measured in the benchmark).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createOpenAI } from "@ai-sdk/openai";
import { generateObject } from "ai";
import { z } from "zod";
import {
  buildExplanationPrompt,
  CachedEmbedder,
  createTransformersEmbedder,
  DecisionGrader,
  type GradeRequest,
  type GradeResult,
  type SemanticModelBundle,
} from "../src/grader";

let graderPromise: Promise<DecisionGrader> | null = null;

function loadGrader(): Promise<DecisionGrader> {
  graderPromise ??= (async () => {
    const dir = join(__dirname, "grader-assets");
    const model: SemanticModelBundle = JSON.parse(readFileSync(join(dir, "gbdt-semantic.json"), "utf8"));
    const spelling = JSON.parse(readFileSync(join(dir, "spelling-params.json"), "utf8"));
    const words = new Set(readFileSync(join(dir, "en-scowl60.txt"), "utf8").split("\n"));
    const embedder = new CachedEmbedder(await createTransformersEmbedder({ dtype: "q8" }));
    return new DecisionGrader({ embedder, semanticModel: model, lexicon: { has: (w) => words.has(w.toLowerCase()) }, spelling });
  })();
  return graderPromise;
}

const Explanation = z.object({ explanation: z.string(), agreesWithDecision: z.boolean() });

export const handler = async (event: { arguments?: { request: GradeRequest; explain?: boolean }; request?: GradeRequest; explain?: boolean }) => {
  const args = event.arguments ?? event;
  const req = args.request as GradeRequest;
  const grader = await loadGrader();
  const result: GradeResult & { explanation?: string; llmDisagrees?: boolean } = await grader.grade(req);

  if (args.explain && result.explanationNeeded && process.env.OPENAI_API_KEY) {
    try {
      const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
      const p = buildExplanationPrompt(req, result.verdict, result.reasons, { suggestion: result.spelling?.suggestion, confusedWith: result.confusedWith });
      const { object } = await generateObject({
        model: openai(process.env.EXPLAIN_MODEL ?? "gpt-4o-mini"),
        schema: Explanation,
        system: p.system,
        prompt: p.prompt,
        temperature: 0.2,
        maxOutputTokens: 150,
      });
      result.reason = object.explanation; // the template stays as the offline fallback
      result.explanation = object.explanation;
      if (!object.agreesWithDecision) {
        // Second opinion: the LLM never changes the grade, but disagreement goes to the instructor.
        result.llmDisagrees = true;
        result.needsReview = true;
        result.reviewReason = [result.reviewReason, "Explanation model disagreed with the decision"].filter(Boolean).join("; ");
      }
    } catch (e) {
      console.warn("[decision-grader] explanation failed, keeping template feedback", e);
    }
  }
  return result;
};
