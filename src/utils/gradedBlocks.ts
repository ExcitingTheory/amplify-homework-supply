/**
 * Graded blocks in a unit's saved content.
 *
 * The browser and the server both need to name a graded block the same way:
 * the browser when it submits an answer, the server when it looks up that
 * block's expected answers in the published unit. Grade data is keyed by
 * whatever key the component uses (often the runtime Lexical node key), which
 * the server cannot know, so each block also gets a ref computed from its
 * saved fields alone.
 *
 * Pure module: safe in the browser, in Next server code and in Lambdas.
 */

import { resolveResponseBlockId } from "./responseBlockId";
import {
  isCallResponseScript,
  migrateCallResponseScript,
  type CallResponseScript,
} from "./callResponse/script";

/** Block types that count toward a unit's completion (see unitContext). */
export const GRADED_BLOCK_TYPES = [
  "quiz",
  "meaning-association",
  "answer",
  "custom-answer",
  "custom-ai",
  "call-response",
] as const;

export type GradedBlockType = (typeof GRADED_BLOCK_TYPES)[number];

export const MEANING_ASSOCIATION_MODES = ["learn", "easy", "hard"] as const;

type SerializedNode = Record<string, unknown> & {
  type?: unknown;
  children?: unknown;
};

const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const asStringArray = (value: unknown): string[] =>
  asArray(value).filter((item): item is string => typeof item === "string");

export function isGradedBlockType(type: unknown): type is GradedBlockType {
  return (
    typeof type === "string" &&
    (GRADED_BLOCK_TYPES as readonly string[]).includes(type)
  );
}

/**
 * Whether a vocabulary answer block shows the word and asks for its
 * definition (true) or shows the definition and asks for the word (false).
 *
 * Saved blocks hold this in more than one shape: a boolean from the editor's
 * prompt toggle and the chat tools, the string "translation" (the default new
 * blocks used to get, and one of the AI block tool's modes along with
 * "definition" and "phonetic"), or "true"/"false" from an HTML import. The
 * learner's view, the editor and grading must all read it the same way, or a
 * learner asked to define a word is graded on repeating it.
 */
export function asksForDefinition(requestDefinition: unknown): boolean {
  if (typeof requestDefinition === "string") {
    const value = requestDefinition.trim().toLowerCase();
    return value !== "" && value !== "false" && value !== "0";
  }
  return requestDefinition === true;
}

/** Meaning association modes as the node constructor defaults them. */
export function meaningAssociationModes(enabledModes: unknown): string[] {
  const modes = asStringArray(enabledModes).filter((mode) =>
    (MEANING_ASSOCIATION_MODES as readonly string[]).includes(mode),
  );
  return modes.length ? modes : [...MEANING_ASSOCIATION_MODES];
}

/** The call-response script of a saved node, or null when it is invalid. */
export function callResponseScript(node: SerializedNode): CallResponseScript | null {
  if (!("script" in node)) return null;
  const script = migrateCallResponseScript(node.script);
  return isCallResponseScript(script) ? script : null;
}

/**
 * Inputs for each block type's ref. These mirror the fields each node's
 * importJSON passes to resolveResponseBlockId, so a block that has no saved
 * responseBlockId gets the same legacy ref in the browser and on the server.
 */
export const blockRefs = {
  answer: (fields: Record<string, unknown>) =>
    resolveResponseBlockId(fields.responseBlockId, "answer", {
      wordIDs: fields.wordIDs,
      requestDefinition: fields.requestDefinition,
      allowedInput: fields.allowedInput,
      promptMethod: fields.promptMethod,
    }),
  customAnswer: (fields: Record<string, unknown>) =>
    resolveResponseBlockId(fields.responseBlockId, "custom-answer", {
      ids: fields.ids,
      allowedInput: fields.allowedInput,
      promptMethod: fields.promptMethod,
      direction: fields.direction,
    }),
  customAI: (fields: Record<string, unknown>) =>
    resolveResponseBlockId(fields.responseBlockId, "custom-ai", {
      ids: fields.ids,
      inputMode: fields.inputMode,
      criteria: fields.criteria,
      allowedInput: fields.allowedInput,
    }),
  quiz: (data: unknown) => resolveResponseBlockId(undefined, "quiz", data ?? []),
  meaningAssociation: (fields: Record<string, unknown>) =>
    resolveResponseBlockId(undefined, "meaning-association", {
      wordIDs: asStringArray(fields.wordIDs),
      enabledModes: meaningAssociationModes(fields.enabledModes),
    }),
  callResponse: (scriptId: unknown) =>
    resolveResponseBlockId(undefined, "call-response", String(scriptId ?? "")),
};

/** The ref of a saved graded node, or null for any other node. */
export function blockRefForNode(node: SerializedNode): string | null {
  switch (node.type) {
    case "answer":
      return blockRefs.answer(node);
    case "custom-answer":
      return blockRefs.customAnswer(node);
    case "custom-ai":
      return blockRefs.customAI(node);
    case "quiz":
      return blockRefs.quiz(node.data);
    case "meaning-association":
      return blockRefs.meaningAssociation(node);
    case "call-response": {
      const script = callResponseScript(node);
      return script ? blockRefs.callResponse(script.id) : null;
    }
    default:
      return null;
  }
}

export interface GradedBlockInfo {
  ref: string;
  type: GradedBlockType;
  node: SerializedNode;
  /** Keys of the block's questions (word, question, option or cue IDs). */
  questionKeys: string[];
  /** How many questions must be answered for the block to be complete. */
  questionCount: number;
  /** Meaning association modes that make up the block. */
  modes?: string[];
  /**
   * For a block on a graded call-response slide: the call-response block it
   * sits in. Such blocks do not count toward the unit; they are scored with
   * their cue (parentQuestionKey) inside the call-response block.
   */
  parentRef?: string;
  parentQuestionKey?: string;
  /** For a call-response block: graded blocks on each response cue's slide. */
  slideBlockCounts?: Record<string, number>;
}

function quizOptions(node: SerializedNode): Record<string, unknown>[] {
  return asArray(node.data).filter(
    (option): option is Record<string, unknown> =>
      !!option && typeof option === "object",
  );
}

/**
 * A quiz with no option marked correct. There is nothing to pick, so it can
 * never be completed and does not count toward the unit.
 */
export function isQuizWithoutAnswer(node: SerializedNode): boolean {
  return (
    node.type === "quiz" &&
    !quizOptions(node).some((option) => option.correct === true)
  );
}

/** What a graded node asks, as the server grades it. */
export function describeGradedBlock(node: SerializedNode): GradedBlockInfo | null {
  const ref = blockRefForNode(node);
  if (!ref || !isGradedBlockType(node.type)) return null;
  switch (node.type) {
    case "answer": {
      const keys = asStringArray(node.wordIDs);
      return { ref, type: node.type, node, questionKeys: keys, questionCount: keys.length };
    }
    case "custom-answer":
    case "custom-ai": {
      const keys = asStringArray(node.ids);
      return { ref, type: node.type, node, questionKeys: keys, questionCount: keys.length };
    }
    case "quiz": {
      const options = quizOptions(node);
      const keys = options.map((_, index) => String(index));
      // The quiz component locks after as many picks as there are correct
      // options, and scores against that number.
      const correct = options.filter((option) => option.correct === true).length;
      return { ref, type: node.type, node, questionKeys: keys, questionCount: correct };
    }
    case "meaning-association": {
      const keys = asStringArray(node.wordIDs);
      return {
        ref,
        type: node.type,
        node,
        questionKeys: keys,
        questionCount: keys.length,
        modes: meaningAssociationModes(node.enabledModes),
      };
    }
    case "call-response": {
      const script = callResponseScript(node);
      const cues = (script?.cues ?? []).filter((cue) => cue.kind === "response");
      const keys = cues.map((cue) => cue.id);
      const slideBlockCounts: Record<string, number> = {};
      for (const cue of cues) {
        const blocks = gradedSlideBlocks(cue);
        if (blocks.length) slideBlockCounts[cue.id] = blocks.length;
      }
      return {
        ref,
        type: node.type,
        node,
        questionKeys: keys,
        questionCount: keys.length,
        ...(Object.keys(slideBlockCounts).length ? { slideBlockCounts } : {}),
      };
    }
    default:
      return null;
  }
}

function childNodes(node: SerializedNode): SerializedNode[] {
  return asArray(node.children).filter(
    (child): child is SerializedNode => !!child && typeof child === "object",
  );
}

/**
 * Every graded block in saved Lexical content, in document order, the way
 * unitContext's gradedBlockKeys walks it (node children only).
 */
export function collectGradedBlocks(content: unknown): GradedBlockInfo[] {
  let parsed: unknown = content;
  if (typeof content === "string") {
    try {
      parsed = JSON.parse(content);
    } catch {
      return [];
    }
  }
  const root =
    parsed && typeof parsed === "object"
      ? ((parsed as Record<string, unknown>).root as SerializedNode | undefined)
      : undefined;
  if (!root) return [];
  const blocks: GradedBlockInfo[] = [];
  const walk = (nodes: SerializedNode[]) => {
    for (const node of nodes) {
      const info = describeGradedBlock(node);
      if (info) blocks.push(info);
      walk(childNodes(node));
    }
  };
  walk(childNodes(root));
  return blocks;
}

type ScriptCue = CallResponseScript["cues"][number];

/**
 * Graded blocks on one cue's slide. Only response cues grade their slides
 * (the player shows other cues' slides ungraded); call-response blocks on a
 * slide are not graded there.
 */
function gradedSlideBlocks(cue: ScriptCue): GradedBlockInfo[] {
  const slide = cue.slide;
  if (cue.kind !== "response" || slide?.type !== "lexical" || slide.graded !== true) {
    return [];
  }
  return collectGradedBlocks(slide.state).filter((block) => block.type !== "call-response");
}

/** Graded blocks on a call-response block's graded slides, with their cue. */
function slideBlocks(parent: GradedBlockInfo): GradedBlockInfo[] {
  if (parent.type !== "call-response") return [];
  const script = callResponseScript(parent.node);
  const out: GradedBlockInfo[] = [];
  for (const cue of script?.cues ?? []) {
    for (const block of gradedSlideBlocks(cue)) {
      out.push({ ...block, parentRef: parent.ref, parentQuestionKey: cue.id });
    }
  }
  return out;
}

/**
 * The block with this ref, looking first at the unit's own graded blocks and
 * then at blocks on call-response graded slides. `unitBlocks` is what counts
 * toward the unit's completion.
 */
export function findGradedBlock(
  content: unknown,
  ref: string,
): { block: GradedBlockInfo | undefined; unitBlocks: GradedBlockInfo[] } {
  const unitBlocks = collectGradedBlocks(content);
  let block = unitBlocks.find((candidate) => candidate.ref === ref);
  if (!block) {
    for (const parent of unitBlocks) {
      block = slideBlocks(parent).find((candidate) => candidate.ref === ref);
      if (block) break;
    }
  }
  return {
    block,
    unitBlocks: unitBlocks.filter(({ node }) => !isQuizWithoutAnswer(node)),
  };
}

/** A question key the backend accepts (GradeResponse ids join keys with ":"). */
export function isValidQuestionKey(key: unknown): key is string {
  return (
    typeof key === "string" &&
    key.length > 0 &&
    key.length <= 200 &&
    !key.includes(":")
  );
}

/** Question key of one meaning association target in one mode. */
export function meaningAssociationQuestionKey(mode: string, wordId: string): string {
  return `${mode}-${wordId}`;
}
