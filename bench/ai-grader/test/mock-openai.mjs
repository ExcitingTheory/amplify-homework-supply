// Minimal OpenAI-compatible mock (Responses + Chat Completions) for exercising
// scripts/run-llm.ts end to end without network or cost. Not an accuracy test.
// Simulates: one 429 (retry path), gpt-3.5-turbo retired (fallback path),
// fenced JSON on the free-text path, and usage accounting.
import { createServer } from "node:http";
const port = Number(process.argv[2] ?? 8787);
let first = true;
const counts = {};
function fill(schema, seed) {
  const out = {};
  for (const [k, v] of Object.entries(schema?.properties ?? {})) {
    if (v.enum) out[k] = v.enum[seed % v.enum.length];
    else if (v.type === "boolean") out[k] = seed % 3 !== 0;
    else if (v.type === "number" || v.type === "integer") out[k] = (seed * 37) % 101;
    else out[k] = "Mock feedback: check the spelling and compare with the key idea.";
  }
  return out;
}
createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const b = body ? JSON.parse(body) : {};
    counts[req.url] = (counts[req.url] ?? 0) + 1;
    const seed = body.length;
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (first) { first = false; return send(429, { error: { message: "Rate limit reached (mock)", type: "rate_limit", code: "rate_limit_exceeded" } }); }
    if (b.model === "gpt-3.5-turbo") return send(404, { error: { message: "The model `gpt-3.5-turbo` does not exist or you do not have access to it.", type: "invalid_request_error", code: "model_not_found" } });
    if (req.url.endsWith("/responses")) {
      const schema = b.text?.format?.schema;
      const text = JSON.stringify(fill(schema, seed));
      return send(200, { id: "resp_mock", object: "response", created_at: 1763000000, status: "completed", model: b.model, error: null, incomplete_details: null,
        output: [{ type: "message", id: "msg_mock", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }],
        usage: { input_tokens: Math.round(body.length / 4), output_tokens: 42, total_tokens: Math.round(body.length / 4) + 42, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } });
    }
    if (req.url.endsWith("/chat/completions")) {
      const schema = b.response_format?.json_schema?.schema;
      const content = schema ? JSON.stringify(fill(schema, seed)) : "```json\n" + JSON.stringify({ correct: seed % 2 === 0, score: 70, feedback: "Mock free-text JSON" }) + "\n```";
      return send(200, { id: "chatcmpl_mock", object: "chat.completion", created: 1763000000, model: b.model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: 40, total_tokens: Math.round(body.length / 4) + 40 } });
    }
    send(404, { error: { message: `mock: unknown route ${req.url}` } });
  });
}).listen(port, "127.0.0.1", () => console.log(`mock openai on ${port}`));
process.on("SIGTERM", () => { console.log(JSON.stringify(counts)); process.exit(0); });
