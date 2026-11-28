import { DecoratorNode, type NodeKey, type SerializedLexicalNode } from "lexical";
import { resolveResponseBlockId } from "../../../utils/responseBlockId";

type SerializedCustomAI = SerializedLexicalNode & {
  ids: string[];
  inputMode: string;
  criteria: string;
  allowedInput: string[];
  format: string;
  responseBlockId?: string;
};

/**
 * Server copy of the AI-graded exercise node (CustomAIPlugin's CustomAINode).
 *
 * The collaboration binding copies a node's `__` fields to and from the shared
 * document by name, and creates nodes with `new Klass()`. So the fields here
 * must have the same names and defaults as the browser node, or the server
 * projection (and the seed it builds from a draft) drops the exercise's
 * questions, criteria and input settings.
 */
export class CustomAINodeServer extends DecoratorNode<null> {
  __ids: string[];
  __inputMode: string;
  __criteria: string;
  __allowedInput: string[];
  __format: string;
  __responseBlockId: string;

  static getType(): string {
    return "custom-ai";
  }

  static clone(node: CustomAINodeServer): CustomAINodeServer {
    return new CustomAINodeServer(
      node.__ids,
      node.__inputMode,
      node.__criteria,
      node.__allowedInput,
      node.__format,
      node.__key,
      node.__responseBlockId,
    );
  }

  static importJSON(data: SerializedCustomAI): CustomAINodeServer {
    return new CustomAINodeServer(
      data.ids ?? [],
      data.inputMode ?? "text",
      data.criteria ?? "",
      data.allowedInput ?? ["text"],
      data.format ?? "",
      undefined,
      resolveResponseBlockId(data.responseBlockId, "custom-ai", {
        ids: data.ids,
        inputMode: data.inputMode,
        criteria: data.criteria,
        allowedInput: data.allowedInput,
      }),
    ).updateFromJSON(data);
  }

  constructor(
    ids: string[] = [],
    inputMode: string = "text",
    criteria: string = "",
    allowedInput: string[] = ["text"],
    format: string = "",
    key?: NodeKey,
    responseBlockId: string = "",
  ) {
    super(key);
    this.__ids = ids;
    this.__inputMode = inputMode;
    this.__criteria = criteria;
    this.__allowedInput = allowedInput;
    this.__format = format;
    this.__responseBlockId = responseBlockId;
  }

  exportJSON(): SerializedCustomAI {
    return {
      ...super.exportJSON(),
      type: "custom-ai",
      version: 1,
      ids: [...(this.__ids ?? [])],
      inputMode: this.__inputMode,
      criteria: this.__criteria,
      allowedInput: [...(this.__allowedInput ?? [])],
      format: this.__format,
      responseBlockId: this.__responseBlockId,
    };
  }

  createDOM(): HTMLElement {
    const element = document.createElement("div");
    element.setAttribute("data-lexical-custom-ai", this.__ids.join(","));
    element.setAttribute("data-lexical-custom-ai-input-mode", this.__inputMode);
    element.setAttribute("data-lexical-custom-ai-criteria", this.__criteria);
    element.setAttribute("data-lexical-custom-ai-allowed-input", JSON.stringify(this.__allowedInput));
    element.setAttribute("data-lexical-custom-ai-response-block-id", this.__responseBlockId);
    return element;
  }

  updateDOM(): false {
    return false;
  }

  decorate(): null {
    return null;
  }
}
