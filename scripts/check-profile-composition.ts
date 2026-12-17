// Run the Edge handler with a synthetic identity, in-memory DB and scripted
// model responses. This exercises the real retry boundary without paid calls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Transpiler } from "bun";
import * as editing from "../supabase/functions/_shared/profile-editing";
import * as voices from "../supabase/functions/_shared/profile-voice";
import { addUsage } from "../supabase/functions/_shared/ai-usage";
import { scrubUserText, sourceHash } from "../supabase/functions/_shared/ai-grounding";
import { PROFILE_CHOICES } from "../supabase/functions/_shared/profile-signals";

const source = readFileSync(
  new URL("../supabase/functions/compose-profile-v3/index.ts", import.meta.url),
  "utf8",
).replace(/^import[\s\S]*?;\n/gm, "");
const code = new Transpiler({ loader: "ts" }).transformSync(source);
const answers = {
  daily_life: "아직 악기는 못 다뤄요. 다음에 피아노를 배워 보고 싶어요.",
  getting_closer: "서점에 들른 뒤에 산책을 하면서 이야기를 나누고 싶어요.",
  conversation: "비공개 답변",
};
const publicIds = ["answer:daily_life", "answer:getting_closer"];
const makeDraft = (text: string) => ({
  headline: "서점에 들렀다가 같이 걷고 싶어요",
  summary: "언젠가 피아노를 배워 보고 싶어요.",
  sections: [text, answers.getting_closer].map((sentence, i) => ({
    id: publicIds[i].slice(7),
    sentences: [{ text: sentence, sourceIds: [publicIds[i]] }],
  })),
  conversationHooks: ["피아노"],
});
const copy = makeDraft(answers.daily_life);
const edited = makeDraft("지금은 다룰 줄 아는 악기가 없지만, 나중에 피아노를 배워 보고 싶어요.");
const clear = { findings: [] };
const rejected = {
  findings: [
    {
      sectionId: "daily_life",
      reasonCode: "meaning_changed",
      correction: "부정이 빠졌어요.",
    },
  ],
};

async function run(
  outputs: unknown[],
  mode = "compose",
  input: Record<string, unknown> = { answers, publicIds },
) {
  let handler!: (req: Request) => Promise<Response>;
  const writes: unknown[] = [];
  const calls: { system: string; material: { sources: unknown[]; findings?: unknown[] } }[] = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "test" } } }) },
    rpc: async () => ({ data: { reserved: true, run_id: 123 } }),
    from(table: string) {
      assert.equal(table, "profile_generation_versions");
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        maybeSingle: async () => ({ data: null }),
        insert: async (value: unknown) => {
          writes.push(value);
          return { error: null };
        },
      };
    },
  };
  const bindings = {
    ...editing,
    ...voices,
    addUsage,
    scrubUserText,
    sourceHash,
    PROFILE_CHOICES,
    createClient: () => db,
    corsHeaders: {},
    DEFAULT_TEXT_MODEL: "test",
    Deno: {
      env: { get: () => "test" },
      serve: (fn: typeof handler) => {
        handler = fn;
      },
    },
    budgetedAnthropicFetch: () => async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      const material = JSON.parse(body.messages[0].content);
      calls.push({ system: body.system, material });
      const reply = outputs[calls.length - 1];
      return Response.json({
        content: [{ type: "text", text: JSON.stringify(reply) }],
        usage: { input_tokens: 5, output_tokens: 2 },
      });
    },
  };
  new Function(...Object.keys(bindings), code)(...Object.values(bindings));
  const result = await handler(
    new Request("http://localhost/compose-profile-v3", {
      method: "POST",
      headers: { Authorization: "Bearer synthetic" },
      body: JSON.stringify({
        mode,
        ...input,
        confirmed: [{ text: "비공개 요약을 예전 앱이 보냈어요", sourceIds: [publicIds[0]] }],
      }),
    }),
  );
  assert.equal(calls.length, outputs.length);
  assert.equal(writes.length, Number(result.ok && mode === "compose"));
  if (mode === "compose") {
    assert.doesNotMatch(JSON.stringify({ calls, writes }), /비공개 답변|비공개 요약/);
    for (const call of calls) {
      assert.deepEqual(call.material.sources, calls[0].material.sources);
      assert.doesNotMatch(JSON.stringify(call.material.sources), /choice:(?:planning|contact):/);
    }
    if (calls.length === 4) {
      assert.equal(calls[2].system, voices.PROFILE_REPAIR_VOICE);
      assert.ok(calls[2].material.findings?.length);
      assert.equal(calls[3].system, voices.PROFILE_VERIFIER_VOICE);
    }
  }
  return result.json();
}

const invalidQuestion = await run(
  [{ facts: [], followupIds: ["choice:care:3", "series"], contradictions: [] }],
  "analyze",
);
assert.deepEqual(invalidQuestion.analysis.followupIds, ["series"]);
const analysis = await run(
  [
    {
      facts: [{ text: "아직 악기는 못 다뤄요.", sourceIds: [publicIds[0]] }],
      followupIds: [],
      contradictions: [],
    },
  ],
  "analyze",
);
assert.equal(analysis.analysis.summary[0].text, answers.daily_life);
assert.equal((await run([edited, clear])).status, "success");
assert.equal((await run([copy, clear, edited, clear])).status, "success");
assert.equal((await run([edited, rejected, edited, rejected])).code, "grounding_failed");
assert.equal((await run([edited, rejected, copy, clear])).code, "grounding_failed");
console.log(
  "Profile generation: confirmation, public sources, one repair and final refusal passed",
);

// Replay the recorded model responses. These exercise the handler without
// sending anything over the network. A passing replay is not a style score.
const dataset = JSON.parse(
  readFileSync(new URL("../docs/qa/profile-editor-10-2026-12-17.json", import.meta.url), "utf8"),
);
assert.equal(dataset.kind, "synthetic-only");
assert.equal(dataset.cases.length, 10);
for (const person of dataset.cases) {
  const input = {
    answers: Object.fromEntries(Object.keys(answers).map((id, i) => [id, person.answers[i]])),
    choices: person.choices,
  };
  const [first, ...remaining] = person.final.calls;
  const analyzed = await run([first.analysis], "analyze", input);
  assert.equal(analyzed.status, "success");
  assert.ok(analyzed.analysis.followupIds.length <= 1);
  const out = await run(
    remaining.map(
      (item: { candidate?: unknown; findings?: unknown }) =>
        item.candidate ?? { findings: item.findings },
    ),
    "compose",
    input,
  );
  const expected = person.final.served;
  if (!expected) {
    assert.equal(out.code, "grounding_failed");
    assert.equal(out.story, undefined);
    continue;
  }
  assert.equal(out.status, "success");
  assert.equal(out.story.headline, expected.headline);
  assert.equal(out.story.summary, expected.summary);
  assert.deepEqual(
    out.story.sections.map((s: { answer: string }) => s.answer),
    expected.answers,
  );
  assert.deepEqual(out.story.conversationHooks, expected.hooks);
  assert.equal((expected.answers.join(" ").match(/[?？]/gu) ?? []).length, 1);
}
assert.equal(
  (
    await run([], "compose", {
      answers: { daily_life: "그냥요", getting_closer: "몰겠음", conversation: "암거나" },
    })
  ).status,
  "needs_input",
);
assert.equal(
  (
    await run([], "compose", {
      choices: { planning: ["며칠 전에 정하기"] },
      publicIds: ["choice:planning:0"],
    })
  ).status,
  "needs_input",
);
console.log(
  "10 synthetic profile interviews replayed offline, including final refusal and privacy checks",
);
