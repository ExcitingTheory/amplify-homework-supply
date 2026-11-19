/**
 * The benchmark's two fetch-based API clients, against a local mock server (no network, no keys).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { anthropicObject } from "../scripts/anthropic";
import { isResponsesModel, responsesObject } from "../scripts/openai-responses";

const Grade = z.object({ verdict: z.enum(["correct", "partial", "misspelled", "incorrect"]), score: z.number(), feedback: z.string() });
const grade = { verdict: "partial", score: 50, feedback: "Close." };

let server: Server;
let reply: (body: any, n: number) => { status: number; json: unknown };
const bodies: any[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw);
      bodies.push(body);
      const r = reply(body, bodies.length);
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.OPENAI_API_KEY = "test";
  process.env.ANTHROPIC_API_KEY = "test";
});
afterAll(() => server.close());

const message = (obj: unknown) => ({ type: "message", content: [{ type: "output_text", text: JSON.stringify(obj) }] });

describe("OpenAI Responses client", () => {
  it("routes only GPT-5/6 and o-series models", () => {
    expect(isResponsesModel("gpt-6.1-sol")).toBe(true);
    expect(isResponsesModel("gpt-6-luna")).toBe(true);
    expect(isResponsesModel("o3")).toBe(true);
    expect(isResponsesModel("gpt-4o")).toBe(false);
    expect(isResponsesModel("claude-haiku-5-5")).toBe(false);
  });

  it("sends a strict schema and effort, drops temperature when reasoning, raises the cap", async () => {
    bodies.length = 0;
    reply = () => ({ status: 200, json: { status: "completed", output: [{ type: "reasoning" }, message(grade)], usage: { input_tokens: 300, output_tokens: 60, output_tokens_details: { reasoning_tokens: 20 } } } });
    const r = await responsesObject({ model: "gpt-6.1-sol", system: "sys", prompt: "p", schema: Grade, maxOutputTokens: 300, temperature: 0, reasoningEffort: "low" });
    expect(r.object).toEqual(grade);
    expect(r.usage).toEqual({ inputTokens: 300, outputTokens: 60, reasoningTokens: 20 });
    const b = bodies[0];
    expect(b.text.format).toMatchObject({ type: "json_schema", strict: true });
    expect(b.text.format.schema.$schema).toBeUndefined();
    expect(b.reasoning).toEqual({ effort: "low" });
    expect(b.temperature).toBeUndefined();
    expect(b.max_output_tokens).toBe(4000);
    expect(b.instructions).toBe("sys");
  });

  it("keeps temperature at effort none, and retries without it if rejected", async () => {
    bodies.length = 0;
    reply = (_b, n) => (n === 1 ? { status: 400, json: { error: { message: "Unsupported parameter: 'temperature'" } } } : { status: 200, json: { status: "completed", output: [message(grade)], usage: { input_tokens: 10, output_tokens: 5 } } });
    const r = await responsesObject({ model: "gpt-6-luna", prompt: "p", schema: Grade, maxOutputTokens: 300, temperature: 0, reasoningEffort: "none" });
    expect(r.object).toEqual(grade);
    expect(bodies[0].temperature).toBe(0);
    expect(bodies[0].max_output_tokens).toBe(300);
    expect(bodies[1].temperature).toBeUndefined();
  });

  it("retries a truncated reply with a larger cap, sums usage, and takes the last message", async () => {
    bodies.length = 0;
    reply = (_b, n) =>
      n === 1
        ? { status: 200, json: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [], usage: { input_tokens: 10, output_tokens: 300 } } }
        : { status: 200, json: { status: "completed", output: [message({ ...grade, verdict: "incorrect" }), message(grade)], usage: { input_tokens: 10, output_tokens: 40 } } };
    const r = await responsesObject({ model: "gpt-6-luna", prompt: "p", schema: Grade, maxOutputTokens: 300 });
    expect(bodies[1].max_output_tokens).toBe(1200);
    expect(r.usage.inputTokens).toBe(20);
    expect(r.usage.outputTokens).toBe(340);
    expect(r.object.verdict).toBe("partial");
  });
});

describe("Anthropic client", () => {
  it("uses JSON outputs and retries a max_tokens stop with 4x the cap", async () => {
    bodies.length = 0;
    reply = (_b, n) =>
      n === 1
        ? { status: 200, json: { stop_reason: "max_tokens", content: [{ type: "text", text: '{"verdict":"par' }], usage: { input_tokens: 700, output_tokens: 300 } } }
        : { status: 200, json: { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(grade) }], usage: { input_tokens: 700, output_tokens: 90 } } };
    const r = await anthropicObject({ model: "claude-haiku-5-5", prompt: "p", schema: Grade, maxOutputTokens: 300, temperature: 0 });
    expect(r.object).toEqual(grade);
    expect(bodies[0].output_config.format.type).toBe("json_schema");
    expect(bodies[1].max_tokens).toBe(1200);
    expect(r.usage).toEqual({ inputTokens: 1400, outputTokens: 390 });
  });
});
