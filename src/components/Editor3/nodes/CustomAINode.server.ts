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

export class CustomAINodeServer extends DecoratorNode<null> {
  __data: SerializedCustomAI;

  static getType(): string {
    return "custom-ai";
  }

  static clone(node: CustomAINodeServer): CustomAINodeServer {
    return new CustomAINodeServer(node.__data, node.__key);
  }

  static importJSON(data: SerializedCustomAI): CustomAINodeServer {
    const ids = data.ids ?? [];
    const inputMode = data.inputMode ?? "text";
    const criteria = data.criteria ?? "";
    const allowedInput = data.allowedInput ?? ["text"];
    return new CustomAINodeServer({
      ...data,
      ids,
      inputMode,
      criteria,
      allowedInput,
      format: data.format ?? "",
      responseBlockId: resolveResponseBlockId(data.responseBlockId, "custom-ai", {
        ids: data.ids,
        inputMode: data.inputMode,
        criteria: data.criteria,
        allowedInput: data.allowedInput,
      }),
    }).updateFromJSON(data);
  }

  constructor(data: SerializedCustomAI, key?: NodeKey) {
    super(key);
    this.__data = data;
  }

  exportJSON(): SerializedCustomAI {
    return { ...this.__data, ...super.exportJSON() };
  }

  createDOM(): HTMLElement {
    const element = document.createElement("div");
    element.setAttribute("data-lexical-custom-ai", this.__data.ids.join(","));
    element.setAttribute("data-lexical-custom-ai-input-mode", this.__data.inputMode);
    element.setAttribute("data-lexical-custom-ai-criteria", this.__data.criteria);
    element.setAttribute("data-lexical-custom-ai-allowed-input", JSON.stringify(this.__data.allowedInput));
    element.setAttribute("data-lexical-custom-ai-response-block-id", this.__data.responseBlockId ?? "");
    return element;
  }

  updateDOM(): false {
    return false;
  }

  decorate(): null {
    return null;
  }
}
