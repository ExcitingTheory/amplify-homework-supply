"use server";

/**
 * Feedback Summary Server Action
 *
 * Replaces the openai Lambda's summarizeFeedback operation.
 * Generates a concise summary of student feedback/performance.
 */

import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { sanitizeInput } from "@/utils/promptSecurity";

function getOpenAI() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY not configured");
  return createOpenAI({ apiKey });
}

/**
 * Summarize grade feedback for a completed assignment.
 * Accepts the same YAML-formatted data the Lambda uses.
 */
export async function summarizeFeedback(params: {
  assignmentData: string;
  gradeData: string;
}): Promise<string> {
  const openai = getOpenAI();
  const assignmentData = sanitizeInput(params.assignmentData);
  const gradeData = sanitizeInput(params.gradeData);

  const { text } = await generateText({
    model: openai("gpt-4o-mini"),
    system: `You are a skilled, encouraging tutor on an elearning platform.
Your job is to summarize a student's performance on an assignment and provide constructive feedback.
Be concise, warm, and specific. Highlight strengths first, then suggest improvements.
Respond with JSON: { "overall": string, "strengths": string[], "improvements": string[] }`,
    prompt: `Here is the assignment and grade data in YAML format:

---
# Assignment
${assignmentData}

---
# Student Grade
${gradeData}
---

Summarize the student's performance. Identify what they did well and where they can improve.`,
    temperature: 0.4,
    maxOutputTokens: 500,
  });

  return text;
}

/**
 * Summarizes a student's own grade, read from the backend rather than from
 * the browser, and signs the summary so the gradeAction backend will store it
 * as Grade.feedback (see src/utils/gradingSignature.ts).
 */
export async function summarizeGradeForSave(params: {
  gradeId: string;
}): Promise<{ feedback: string; token: string } | null> {
  const { getGradingCaller } = await import("./gradingDeps");
  const { getServerClient } = await import("@/utils/amplifyServerClient");
  const { exactDigest, signSummary } = await import("@/utils/gradingSignature");
  const yaml = (await import("js-yaml")).default;

  const caller = await getGradingCaller();
  if (!caller || typeof params?.gradeId !== "string") return null;
  const client = getServerClient() as any;
  const { data: grade } = await client.models.Grade.get(
    { id: params.gradeId },
    { selectionSet: ["id", "owner", "unitID", "data", "complete"] },
  );
  const owner = typeof grade?.owner === "string" ? grade.owner : "";
  if (!grade || (owner !== caller.sub && !owner.startsWith(`${caller.sub}::`))) {
    return null;
  }
  const { data: unit } = await client.models.Unit.get(
    { id: grade.unitID },
    { selectionSet: ["id", "name", "description"] },
  );

  let gradeData: Record<string, any> = {};
  try {
    gradeData =
      typeof grade.data === "string" ? JSON.parse(grade.data) : grade.data || {};
  } catch {
    gradeData = {};
  }
  const blocks: Record<string, unknown> = {};
  for (const [blockId, block] of Object.entries(gradeData)) {
    blocks[blockId] = {
      complete: !!block?.complete,
      accuracy: block?.accuracy ?? null,
      ...(block?.userAnswer && { userAnswer: String(block.userAnswer).slice(0, 200) }),
      ...(typeof block?.feedback === "string" && {
        aiFeedback: block.feedback.slice(0, 200),
      }),
    };
  }

  const text = await summarizeFeedback({
    assignmentData: yaml.dump({
      name: unit?.name || "",
      description: unit?.description || "",
    }),
    gradeData: yaml.dump({ blocks }),
  });
  if (!text) return null;
  let feedback: string;
  try {
    feedback = JSON.stringify(JSON.parse(String(text).match(/\{[\s\S]*\}/)?.[0] ?? ""));
  } catch {
    feedback = JSON.stringify({ overall: text });
  }
  const token = signSummary({
    kind: "summary",
    sub: caller.sub,
    gradeId: grade.id,
    digest: exactDigest(feedback),
  });
  return { feedback, token };
}
