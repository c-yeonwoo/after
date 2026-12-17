import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { budgetedOpenAIResponse, type BudgetDb } from "../supabase/functions/_shared/ai-budget";
import {
  openAIResponse,
  openAIText,
  pairConsent,
  strictOutputSchema,
} from "../supabase/functions/_shared/haru-openai";
import { DEFAULT_TEXT_MODEL, PROFILE_WRITER_MODEL } from "../supabase/functions/_shared/ai-models";

const schema = z.object({ lines: z.array(z.string().min(2)).max(3), ok: z.boolean() });
const payload = {
  model: DEFAULT_TEXT_MODEL,
  key: "synthetic",
  maxTokens: 100,
  instructions: "자료",
  input: "안녕",
  schema: strictOutputSchema(schema.toJSONSchema()),
};
const calls: { name: string; args: Record<string, unknown> }[] = [];
const db: BudgetDb = {
  rpc: async (name, args) => {
    calls.push({ name, args });
    return { data: true, error: null };
  },
};
let providerCalls = 0;
const transport = async (input: RequestInfo | URL) => {
  providerCalls++;
  const req = new Request(input);
  assert.equal(req.url, "https://api.openai.com/v1/responses");
  assert.equal(req.redirect, "error");
  assert.equal(req.headers.get("authorization"), "Bearer synthetic");
  const body = await req.json();
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  assert.equal(body.text.format.schema.additionalProperties, false);
  assert.equal(body.tools, undefined);
  assert.equal(body.previous_response_id, undefined);
  return Response.json({
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: JSON.stringify({ lines: ["안녕"], ok: true }) }],
      },
    ],
    usage: { input_tokens: 50, output_tokens: 20 },
  });
};
for (const change of [
  { model: "unknown" },
  { model: "claude-sonnet-5-5" },
  { maxTokens: 513 },
  { key: "" },
  { input: "가".repeat(6000) },
  { schema: { type: "object" } },
]) {
  assert.equal(
    (await budgetedOpenAIResponse(db, { ...payload, ...change }, transport)).status,
    429,
  );
}
for (const result of [
  { data: false, error: null },
  { data: true, error: "DB failed" },
]) {
  assert.equal(
    (await budgetedOpenAIResponse({ rpc: async () => result }, payload, transport)).status,
    429,
  );
}
assert.equal(providerCalls, 0);
assert.equal(calls.length, 0);
for (const model of [DEFAULT_TEXT_MODEL, PROFILE_WRITER_MODEL]) {
  calls.length = 0;
  const result = await openAIResponse(
    db,
    { ...payload, model, purpose: "editor", maxTokens: 2400 },
    transport,
  );
  assert.deepEqual(result.parsed, { lines: ["안녕"], ok: true });
  assert.deepEqual(
    calls.map((c) => c.name),
    ["reserve_ai_budget", "settle_ai_budget"],
  );
  assert.equal(calls[0].args.p_id, calls[1].args.p_id);
  assert.ok(Number(calls[0].args.p_krw) > Number(calls[1].args.p_krw));
}
for (const failure of [
  async () => {
    throw new Error("timeout");
  },
  async () => new Response(null, { status: 500 }),
  async () => Response.json({ usage: { input_tokens: 1, output_tokens: -1 } }),
  async () => Response.json({ usage: { input_tokens: 1, output_tokens: 2000 } }),
]) {
  calls.length = 0;
  await assert.rejects(() => openAIResponse(db, payload, failure));
  assert.deepEqual(
    calls.map((c) => c.name),
    ["reserve_ai_budget"],
  );
}
let rev: string | null = null;
const pairDb: BudgetDb = { rpc: async () => ({ data: rev, error: null }) };
assert.equal(await pairConsent(pairDb, "A", "B"), null);
rev = "1:2";
const pair = await pairConsent(pairDb, "A", "B");
assert.ok(pair && (await pair.current()));
rev = "1:3";
assert.equal(await pair.current(), false);
const request = {
  model: DEFAULT_TEXT_MODEL,
  system: "상담",
  maxTokens: 100,
  schema,
  messages: [{ role: "user" as const, content: "질문" }],
};
calls.length = 0;
await assert.rejects(
  () => openAIText(db, "synthetic", 1000, pair.current).parse(request),
  /consent_changed/,
);
assert.equal(calls.length, 0);
assert.throws(
  () => strictOutputSchema(z.object({ x: z.string().optional() }).toJSONSchema()),
  /optional_output_field/,
);
for (const fn of [
  "assistant-chat",
  "compose-profile",
  "compose-profile-v3",
  "compose-pair-brief",
  "introduce-member",
  "prepare-conversation",
  "revise-profile",
]) {
  const source = readFileSync("supabase/functions/" + fn + "/index.ts", "utf8");
  assert.match(source, /OPENAI_API_KEY/);
  assert.doesNotMatch(source, /ANTHROPIC_API_KEY|api\.anthropic|@anthropic-ai/);
  if (["compose-pair-brief", "introduce-member", "prepare-conversation"].includes(fn))
    assert.match(source, /await pairConsent\(/);
}
console.log(
  "OpenAI Responses · seven handlers, strict schemas, consent revisions and budget failures PASS",
);
