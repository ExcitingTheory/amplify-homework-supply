import { JSON_SCHEMA, load } from "js-yaml";

const BLOCK_TYPES = new Set([
  "quiz", "answer", "meaning", "custom-answer", "call-response", "word",
  "playlist", "conversation-playlist", "pdf", "image", "file", "youtube",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toBlockCode(value: unknown): string {
  if (!isRecord(value) || typeof value.type !== "string" || !BLOCK_TYPES.has(value.type)) {
    throw new Error("YAML lesson blocks require a supported type");
  }
  if (Object.keys(value).some((key) => !["type", "refs", "direction", "prompt", "input"].includes(key))) {
    throw new Error("Unsupported YAML lesson block field");
  }
  if (
    !Array.isArray(value.refs) || value.refs.length === 0 ||
    !value.refs.every((ref) => typeof ref === "string" && /^[\w-]+$/.test(ref))
  ) {
    throw new Error("YAML lesson blocks require a non-empty refs list");
  }
  const options: string[] = [];
  for (const key of ["direction", "prompt", "input"]) {
    if (value[key] === undefined) continue;
    if (!["answer", "custom-answer"].includes(value.type)) {
      throw new Error("YAML options are only supported on answer blocks");
    }
    const entries = Array.isArray(value[key]) ? value[key] : [value[key]];
    const allowed = key === "direction"
      ? value.type === "answer"
        ? ["word-to-definition", "definition-to-word"]
        : ["question-to-answer", "answer-to-question"]
      : key === "input"
        ? ["text", "audio", "writing"]
        : value.type === "answer"
          ? ["text", "audio"]
          : ["text", "audio", "phrase", "definition", "pronunciation"];
    if (
      entries.length === 0 ||
      !entries.every((entry) => typeof entry === "string" && allowed.includes(entry)) ||
      (key === "direction" && entries.length !== 1)
    ) {
      throw new Error(`Invalid YAML lesson block ${key}`);
    }
    options.push(`${key}=${entries.join(",")}`);
  }
  return `:::${value.type}[${value.refs.join(",")}]${options.length ? `{${options.join(";")}}` : ""}`;
}

/**
 * Only complete YAML fences are interpreted. Other fenced examples and partial
 * streaming documents remain literal code rather than becoming broken blocks.
 */
export function normalizeSuggestionYaml(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const output: string[] = [];
  let converted = false;
  for (let index = 0; index < lines.length; index++) {
    const opening = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if (!opening) {
      output.push(lines[index]);
      continue;
    }
    const closing = new RegExp(`^[ \\t]{0,3}${opening[1][0]}{${opening[1].length},}[ \\t]*$`);
    let end = index + 1;
    while (end < lines.length && !closing.test(lines[end])) end++;
    const source = lines.slice(index, Math.min(end + 1, lines.length)).join("\n");
    if (end === lines.length || !/^(yaml|yml)$/i.test(opening[2].trim())) {
      output.push(source);
    } else {
      const content = lines.slice(index + 1, end).join("\n");
      try {
        const parsed: unknown = load(content, { schema: JSON_SCHEMA });
        const blocks = Array.isArray(parsed) ? parsed : [parsed];
        if (blocks.length === 0) throw new Error("YAML lesson block list must not be empty");
        output.push(blocks.map(toBlockCode).join("\n\n"));
        converted = true;
      } catch (error) {
        console.error("[SuggestionYaml] Invalid YAML lesson block:", error);
        output.push(source);
      }
    }
    index = end;
  }
  return converted ? output.join("\n") : markdown;
}
