import { createCommand, type NodeKey } from "lexical";

export interface PromptAICompletionPayload {
  prompt: string;
  nodeKey: NodeKey;
  onError?: () => void;
}

export const PROMPT_AI_COMPLETION_COMMAND =
  createCommand<PromptAICompletionPayload>("PROMPT_AI_COMPLETION_COMMAND");
