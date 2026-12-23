import { getServerClient } from "@/utils/amplifyServerClient";
import { requireAdmin } from "../_components/requireAdmin";
import QuestionListClient from "./QuestionListClient";

const QUESTION_SELECTION_SET = [
  "id",
  "prompt",
  "answer",
  "hint",
  "choices",
  "audio",
  "answerAudio",
  "generated",
  "model",
  "difficulty",
  "owner",
  "createdAt",
  "updatedAt",
  "moderation.*",
  "embedding.*",
] as const;

/**
 * Admin question-list maintenance. Authenticates server-side (Admins
 * only) and pre-fetches the full question bank, delegating all interactivity
 * (filtering, search, bulk delete, refresh) to the client component.
 */
export default async function QuestionListMaintenancePage() {
  await requireAdmin("/admin/questions");

  let initialQuestions: unknown = [];
  try {
    const client = getServerClient();
    const allQuestions: unknown[] = [];
    let nextToken: string | null = null;
    do {
      const {
        data,
        nextToken: token,
      }: { data: unknown[]; nextToken: string | null } = await (
        client as any
      ).models.Question.list({
        limit: 500,
        nextToken,
        selectionSet: QUESTION_SELECTION_SET,
      });
      for (const item of data || []) {
        if (item) allQuestions.push(item);
      }
      nextToken = token || null;
    } while (nextToken);
    initialQuestions = JSON.parse(JSON.stringify(allQuestions));
  } catch (err) {
    console.error("[AdminQuestions RSC] Pre-fetch error:", err);
  }

  return <QuestionListClient initialQuestions={initialQuestions as never} />;
}
