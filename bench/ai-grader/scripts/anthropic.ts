/**
 * Minimal Anthropic Messages API client for the benchmark (no SDK dependency).
 * Structured output uses JSON outputs (output_config.format with a JSON schema,
 * https://platform.claude.com/docs/en/build-with-claude/structured-outputs):
 * the reply is a JSON object in the text content block. (Claude 5.5 models
 * reject a forced tool_choice, so the tool-call trick does not work there.)
 *
 * Reads ANTHROPIC_API_KEY. ANTHROPIC_BASE_URL points it elsewhere (a proxy or a local mock).
 */
import { zodSchema } from "ai";
import type { z } from "zod";

export const isAnthropicModel = (model: string) => model.startsWith("claude-");

export interface AnthropicObjectResult {
  object: any;
  usage: { inputTokens: number; outputTokens: number };
}

function jsonSchemaFor(schema: z.ZodTypeAny): Record<string, unknown> {
  const s = { ...(zodSchema(schema as any).jsonSchema as Record<string, unknown>) };
  delete s.$schema;
  return s;
}

export async function anthropicObject(opts: {
  model: string;
  system?: string;
  prompt: string;
  schema: z.ZodTypeAny;
  maxOutputTokens: number;
  temperature?: number;
  /** Unused since the switch to JSON outputs; kept so callers need not change. */
  toolName?: string;
}): Promise<AnthropicObjectResult> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("Set ANTHROPIC_API_KEY");
  const base = (process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com").replace(/\/$/, "");
  const body: Record<string, unknown> = {
    model: opts.model,
    max_tokens: opts.maxOutputTokens,
    ...(opts.system ? { system: opts.system } : {}),
    messages: [{ role: "user", content: opts.prompt }],
    output_config: { format: { type: "json_schema", schema: jsonSchemaFor(opts.schema) } },
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
  };
  const send = async (b: Record<string, unknown>) =>
    fetch(`${base}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(b),
    });
  let current: Record<string, unknown> = body;
  let res = await send(body);
  if (res.status === 400 && "temperature" in body) {
    // Some models reject a sampling temperature; retry once without it.
    const text = await res.text();
    if (/temperature/i.test(text)) {
      const { temperature: _t, ...rest } = body;
      current = rest;
      res = await send(rest);
    } else {
      throw new Error(`Anthropic 400: ${text.slice(0, 300)}`);
    }
  }
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let json: any = await res.json();
  if (json.stop_reason === "max_tokens") {
    // A reply that runs past the cap is cut mid-JSON. Retry once with room to finish; usage counts both calls.
    const first = json.usage ?? {};
    const res2 = await send({ ...current, max_tokens: opts.maxOutputTokens * 4 });
    if (!res2.ok) throw new Error(`Anthropic ${res2.status}: ${(await res2.text()).slice(0, 300)}`);
    json = await res2.json();
    json.usage = { input_tokens: (json.usage?.input_tokens ?? 0) + (first.input_tokens ?? 0), output_tokens: (json.usage?.output_tokens ?? 0) + (first.output_tokens ?? 0) };
  }
  const text = (json.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  let object: any = null;
  try {
    object = JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) object = JSON.parse(m[0]);
  }
  if (object === null) throw new Error(`Anthropic: no JSON in reply (stop_reason ${json.stop_reason}): ${text.slice(0, 200)}`);
  return {
    object,
    usage: { inputTokens: json.usage?.input_tokens ?? 0, outputTokens: json.usage?.output_tokens ?? 0 },
  };
}
