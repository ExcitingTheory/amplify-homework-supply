/**
 * Server-side grading of one answer, by the same rules the browser runs
 * (src/utils/grading/core.ts), with OpenAI for the steps that need a model.
 *
 * The browser sends only what the student gave and where in the unit it
 * belongs. What it is judged against comes from the published unit (cached
 * with its words, questions and files, see gradingDeps.ts). The verdict comes
 * back with a signed token (gradingSignature.ts) that the gradeAction Lambda
 * requires before it stores a verdict.
 *
 * Plain server module: the Server Action wrapper is submitAnswer.ts.
 */

import {
  CannotGradeHere,
  gradeByRules,
  GradingRequestError,
  toGradedAnswer,
  type GradedAnswer,
  type Graders,
  type GradingRequest,
  type UnitGradingData,
} from "@/utils/grading/core";
import {
  answerDigest,
  signVerdict,
  type GradingVerdict,
} from "@/utils/gradingSignature";

export type {
  AnswerInputMethod,
  GradedAnswer,
  QuestionRecord,
  WordRecord,
} from "@/utils/grading/core";
export { GradingRequestError } from "@/utils/grading/core";
export type SubmitAnswerRequest = GradingRequest;

export interface GradingCaller {
  sub: string;
  identityId?: string;
  groups: string[];
}

export type SubmitAnswerResult =
  | { ok: true; result: GradedAnswer; token: string }
  | { ok: false; error: string };

export interface GradingDeps {
  /** The published unit (and, for its owner, the draft) with its records. */
  loadUnitGradingData(unitId: string, caller: GradingCaller): Promise<UnitGradingData | null>;
  /** The model-backed graders (without authorizeUpload, added here). */
  graders: Omit<Graders, "authorizeUpload">;
  /** Checks a signed URL points at our storage and returns its object key. */
  storageKeyOfUrl(url: string): string | null;
  now(): number;
}

/** The caller's own upload, checked against its signed URL when there is one. */
function uploadAuthorizer(deps: GradingDeps, caller: GradingCaller) {
  return (path: unknown, url?: unknown): string => {
    if (!caller.identityId) {
      throw new GradingRequestError("Your storage identity is unknown");
    }
    const prefix = `private/${caller.identityId}/`;
    if (
      typeof path !== "string" ||
      !path.startsWith(prefix) ||
      path.split("/").some((part) => part === "." || part === "..")
    ) {
      throw new GradingRequestError("The file is not one of your uploads");
    }
    if (url !== undefined) {
      if (typeof url !== "string" || deps.storageKeyOfUrl(url) !== path) {
        throw new GradingRequestError("The file link does not match the upload");
      }
    }
    return path;
  };
}

export async function gradeSubmission(
  deps: GradingDeps,
  caller: GradingCaller,
  rawRequest: unknown,
): Promise<SubmitAnswerResult> {
  try {
    if (!caller?.sub) throw new GradingRequestError("Not signed in");
    const request = rawRequest as GradingRequest;
    const data =
      request && typeof request.unitId === "string"
        ? await deps.loadUnitGradingData(request.unitId, caller)
        : null;
    if (!data?.contents.length) throw new GradingRequestError("The unit could not be loaded");

    const graders: Graders = {
      ...deps.graders,
      authorizeUpload: uploadAuthorizer(deps, caller),
    };
    if (request?.answer?.inputMethod === "audio" && typeof request.answer.audioUrl !== "string") {
      throw new GradingRequestError("The recording link is missing");
    }
    const { graded, block, unitBlocks, mode } = await gradeByRules(data, request, graders);

    const payload: Omit<GradingVerdict, "v" | "iat" | "exp" | "nonce"> = {
      kind: "verdict",
      sub: caller.sub,
      unitId: request.unitId,
      blockRef: block.ref,
      blockType: block.type,
      questionKey: request.questionKey,
      questionCount: block.questionCount,
      unitBlockCount: unitBlocks.length,
      inputMethod: request.answer.inputMethod,
      correct: graded.correct,
      verdict: graded.verdict,
      score: graded.score,
      reason: graded.reason || undefined,
      needsReview: graded.needsReview,
      ...(mode ? { mode } : {}),
      ...(block.modes ? { modes: block.modes } : {}),
      ...(block.parentRef ? { parentBlockRef: block.parentRef } : {}),
      ...(block.parentQuestionKey ? { parentQuestionKey: block.parentQuestionKey } : {}),
      ...(block.slideBlockCounts?.[request.questionKey]
        ? { slideBlockCount: block.slideBlockCounts[request.questionKey] }
        : {}),
      ...(graded.digestOf
        ? { answerDigest: answerDigest(graded.digestOf.label, graded.digestOf.value) }
        : {}),
      ...(graded.audioPath ? { audioPath: graded.audioPath } : {}),
      ...(graded.imagePath ? { imagePath: graded.imagePath } : {}),
      ...(graded.transcript !== undefined ? { transcript: graded.transcript } : {}),
      ...(graded.selected !== undefined ? { selected: graded.selected } : {}),
      ...(graded.confidence !== undefined ? { confidence: graded.confidence } : {}),
    };
    return { ok: true, result: toGradedAnswer(graded), token: signVerdict(payload, deps.now()) };
  } catch (error) {
    if (error instanceof GradingRequestError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof CannotGradeHere) {
      return { ok: false, error: "Grading is not available for this answer" };
    }
    console.error("[gradeSubmission] Grading failed:", error);
    return { ok: false, error: "Grading failed" };
  }
}
