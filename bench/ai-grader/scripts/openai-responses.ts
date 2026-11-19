/**
 * Minimal OpenAI Responses API client for the benchmark (no SDK dependency).
 * Used for the GPT-5.x/GPT-6.x models, which are reasoning models: the pinned
 * @ai-sdk/openai predates them and would send a temperature they may reject.
 *
 * Structured output uses text.format with a strict JSON schema
 * (https://developers.openai.com/api/docs/guides/structured-outputs).
 * Reasoning effort is passed as reasoning.effort; GPT-6 Luna accepts "none",
 * GPT-6.1 Sol's lowest is "low" (https://developers.openai.com/docs/guides/model-guidance).
 * Reasoning tokens are billed as output tokens and are included in usage.outputTokens.
 *
 * Reads OPENAI_API_KEY. OPENAI_BASE_URL points it elsewhere (a proxy or a local mock).
 */
import { zodSchema } from "ai";
import type { z } from "zod";

/** Models that go through this client instead of the AI SDK (GPT-4o stays on the SDK so earlier runs reproduce). */
export const isResponsesModel = (model: string) => /^(gpt-5|gpt-6|o\d)/.test(model);

export interface ResponsesObjectResult {
  object: any;
  usage: { inputTokens: number; outputTokens: number; reasoningTokens: number };
}

function jsonSchemaFor(schema: z.ZodTypeAny): Record<string, unknown> {
  const s = { ...(zodSchema(schema as any).jsonSchema as Record<string, unknown>) };
  delete s.$schema;
  return s;
}

export async function responsesObject(opts: {
  model: string;
  system?: string;
  prompt: string;
  schema: z.ZodTypeAny;
  maxOutputTokens: number;
  temperature?: number;
  reasoningEffort?: string;
}): Promise<ResponsesObjectResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("Set OPENAI_API_KEY");
  const base = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const reasoning = opts.reasoningEffort && opts.reasoningEffort !== "none";
  // Reasoning tokens count against max_output_tokens, so a 300-token answer cap is far too small for them.
  const cap = reasoning ? Math.max(opts.maxOutputTokens, 4000) : opts.maxOutputTokens;
  const body: Record<string, unknown> = {
    model: opts.model,
    ...(opts.system ? { instructions: opts.system } : {}),
    input: opts.prompt,
    text: { format: { type: "json_schema", name: "grade", strict: true, schema: jsonSchemaFor(opts.schema) } },
    max_output_tokens: cap,
    store: false,
    ...(opts.reasoningEffort ? { reasoning: { effort: opts.reasoningEffort } } : {}),
    ...(opts.temperature !== undefined && !reasoning ? { temperature: opts.temperature } : {}),
  };
  const send = async (b: Record<string, unknown>) =>
    fetch(`${base}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(b),
    });
  let current: Record<string, unknown> = body;
  let res = await send(body);
  if (res.status === 400 && "temperature" in body) {
    const text = await res.text();
    if (/temperature/i.test(text)) {
      const { temperature: _t, ...rest } = body;
      current = rest;
      res = await send(rest);
    } else {
      throw new Error(`OpenAI 400: ${text.slice(0, 300)}`);
    }
  }
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let json: any = await res.json();
  const usageOf = (j: any) => ({
    inputTokens: j.usage?.input_tokens ?? 0,
    outputTokens: j.usage?.output_tokens ?? 0,
    reasoningTokens: j.usage?.output_tokens_details?.reasoning_tokens ?? 0,
  });
  let usage = usageOf(json);
  if (json.status === "incomplete" && json.incomplete_details?.reason === "max_output_tokens") {
    // Cut off mid-reply: retry once with room to finish; usage counts both calls.
    const res2 = await send({ ...current, max_output_tokens: cap * 4 });
    if (!res2.ok) throw new Error(`OpenAI ${res2.status}: ${(await res2.text()).slice(0, 300)}`);
    json = await res2.json();
    const u2 = usageOf(json);
    usage = { inputTokens: usage.inputTokens + u2.inputTokens, outputTokens: usage.outputTokens + u2.outputTokens, reasoningTokens: usage.reasoningTokens + u2.reasoningTokens };
  }
  // Take the last message item: the model can occasionally emit more than one.
  const messages = (json.output ?? []).filter((o: any) => o.type === "message");
  const texts = messages.map((m: any) => (m.content ?? []).filter((c: any) => c.type === "output_text").map((c: any) => c.text).join(""));
  let object: any = null;
  for (const text of texts.reverse()) {
    try {
      object = JSON.parse(text);
      break;
    } catch {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) {
        try {
          object = JSON.parse(m[0]);
          break;
        } catch {
          /* try the next message */
        }
      }
    }
  }
  if (object === null) throw new Error(`OpenAI: no JSON in reply (status ${json.status}): ${JSON.stringify(json.output ?? []).slice(0, 200)}`);
  return { object, usage };
}
