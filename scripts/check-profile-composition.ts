// Run the Edge handler with a synthetic identity, in-memory DB and scripted
// model responses. This exercises the real retry boundary without paid calls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Transpiler } from "bun";
import * as team from "../supabase/functions/_shared/profile-team";
import * as editing from "../supabase/functions/_shared/profile-editing";
import * as voices from "../supabase/functions/_shared/profile-voice";
import { addUsage } from "../supabase/functions/_shared/ai-usage";
import { scrubUserText, sourceHash } from "../supabase/functions/_shared/ai-grounding";
import { PROFILE_CHOICES } from "../supabase/functions/_shared/profile-signals";
import { episodePrompt, addEpisode } from "../src/lib/profileEpisode";
import {
  conditionalSummary,
  firstReplyAdvice,
  firstMeetingTip,
  selectedProfileInput,
  previewConversationTip,
  profileDraftHint,
} from "../src/lib/profileCoaching";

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
  cache?: { candidate: unknown; analysis: unknown; ai_run_id: number },
  transferVersion = "openai-2026-12-17",
  verifierOverride?: string,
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
        maybeSingle: async () => ({ data: cache ?? null }),
        insert: async (value: unknown) => {
          writes.push(value);
          return { error: null };
        },
      };
    },
  };
  const bindings = {
    ...team,
    ...editing,
    ...voices,
    addUsage,
    scrubUserText,
    sourceHash,
    PROFILE_CHOICES,
    createClient: () => db,
    corsHeaders: {},
    DEFAULT_TEXT_MODEL: "test-mini",
    Deno: {
      env: {
        get: (key: string) =>
          key === "OPENAI_PROFILE_VERIFIER_MODEL"
            ? verifierOverride
            : key === "OPENAI_PROFILE_EDITOR_MODEL"
              ? undefined
              : "test",
      },
      serve: (fn: typeof handler) => {
        handler = fn;
      },
    },
    PROFILE_WRITER_MODEL: "test-writer",
    openAIResponse: async (
      _db: unknown,
      options: {
        model: string;
        instructions: string;
        input: string;
        schema: {
          properties: {
            story: {
              properties: { sections: { items: { properties: { id: { enum: string[] } } } } };
            };
            coach: { required: string[] };
          };
        };
      },
    ) => {
      const body = {
        system: options.instructions,
        output_config: { format: { schema: options.schema } },
      };
      const material = JSON.parse(options.input);
      if (body.system === voices.PROFILE_VERIFIER_VOICE) {
        const hasScene = material.sources.some((s: { id: string }) =>
          s.id.startsWith("followup:scene_"),
        );
        assert.equal(options.model, verifierOverride ?? (hasScene ? "test-writer" : "test-mini"));
      }
      calls.push({ system: body.system, material });
      const scripted = outputs[calls.length - 1];
      // Older recordings have no interviewer's excerpt. They must always
      // go through the independent review, never the new one-call path.
      let reply =
        scripted && typeof scripted === "object" && "sections" in scripted
          ? { story: scripted, discovery: null, coach: null }
          : scripted;
      if (
        body.system === voices.PROFILE_EDITOR_VOICE ||
        body.system === voices.PROFILE_REPAIR_VOICE
      ) {
        const schema = body.output_config.format.schema.properties;
        assert.deepEqual(schema.story.properties.sections.items.properties.id.enum, [
          "daily_life",
          "getting_closer",
          "conversation",
        ]);
        assert.deepEqual(schema.coach.required, ["anchor", "opener", "adviceToAuthor"]);
        // Translate historical receipts to the new wire field at the fixture boundary only.
        if (
          reply &&
          typeof reply === "object" &&
          "coach" in reply &&
          reply.coach &&
          typeof reply.coach === "object" &&
          "reply" in reply.coach
        ) {
          const { reply: adviceToAuthor, ...rest } = reply.coach;
          reply = { ...reply, coach: { ...rest, adviceToAuthor } };
        }
      }
      return { parsed: reply, usage: { input_tokens: 5, output_tokens: 2 } };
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
        transferVersion,
        confirmed: [{ text: "비공개 요약을 예전 앱이 보냈어요", sourceIds: [publicIds[0]] }],
      }),
    }),
  );
  if (transferVersion !== "openai-2026-12-17") {
    assert.equal(result.status, 403);
    assert.equal(calls.length, 0);
    assert.equal(writes.length, 0);
  }
  assert.equal(calls.length, outputs.length);
  assert.equal(writes.length, Number(!cache && result.ok && mode === "compose"));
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
  const data = await result.json();
  if (result.ok && mode === "compose") {
    assert.equal(data.meta.providerCalls, calls.length);
    assert.doesNotMatch(JSON.stringify(data.story), /discovery|privateCoach|opener|reply|sourceId/);
    if (calls.length) {
      for (const name of ["인터뷰어", "소개글 작가", "연애 코치"])
        assert.ok(calls[0].system.includes(name));
      const row = writes[0] as { candidate: unknown; analysis: { privateCoach: unknown } };
      assert.doesNotMatch(JSON.stringify(row.candidate), /discovery|privateCoach|opener|reply/);
      assert.deepEqual(row.analysis.privateCoach, data.privateCoach);
    }
  }
  return data;
}
await run([], "compose", { answers, publicIds }, undefined, "manager-continuity-v2");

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

const oneInput = {
  answers: {
    daily_life: "동네 서점에서 그림책을 골라요. 표지 색깔부터 봐요.",
    conversation: "그림책 표지 이야기",
    getting_closer: "비공개 답변",
  },
  publicIds: ["answer:daily_life", "answer:conversation"],
};
const teamResult = {
  discovery: { sourceId: "answer:conversation", quote: "그림책" },
  story: {
    headline: "그림책 표지 이야기",
    summary: "표지 색깔부터 봐요.",
    sections: [
      {
        id: "daily_life",
        sentences: [
          { text: "표지 색깔부터 봐요.", sourceIds: ["answer:daily_life"] },
          { text: "동네 서점에서 그림책을 골라요.", sourceIds: ["answer:daily_life"] },
        ],
      },
      {
        id: "conversation",
        sentences: [{ text: "어떤 그림책 표지를 고를래요?", sourceIds: ["answer:conversation"] }],
      },
    ],
    conversationHooks: ["그림책"],
  },
  coach: {
    anchor: "그림책",
    opener: "그림책 한 권을 선물한다면 어떤 책일까요?",
    reply: "표지에 눈이 간 이유를 하나만 먼저 말해 보세요.",
  },
};
const fast = await run([teamResult], "compose", oneInput);
assert.deepEqual(fast.privateCoach, teamResult.coach);
assert.equal(fast.meta.providerCalls, 1);
assert.equal(fast.meta.repaired, false);
const localIssue = structuredClone(teamResult);
localIssue.story.sections[0].sentences.shift();
localIssue.story.headline = "동네 서점에서 그림책을 골라요.";
const corrected = await run([localIssue, teamResult, clear], "compose", oneInput);
assert.equal(corrected.story.headline, teamResult.story.headline);
assert.equal(corrected.meta.repaired, true);
assert.equal(corrected.meta.providerCalls, 3);
const uncertain = await run([{ ...teamResult, discovery: null }, clear], "compose", oneInput);
assert.equal(uncertain.meta.providerCalls, 2);
assert.equal(uncertain.privateCoach, null);
const newClaim = structuredClone(teamResult);
newClaim.story.sections[1].sentences[0].text = "그림책 베스트셀러 작가인가요?";
assert.equal(
  (await run([newClaim, rejected, teamResult, rejected], "compose", oneInput)).code,
  "grounding_failed",
);
for (const bad of [
  { ...teamResult.coach, anchor: "뮤지컬" },
  { ...teamResult.coach, opener: "그림책 말고 연락처를 주실래요?" },
  { ...teamResult.coach, reply: "거절해도 계속 연락을 해 보세요." },
  { ...teamResult.coach, opener: "다음에 뵐까요?" },
  { ...teamResult.coach, opener: "어떤 그림책 표지를 고를래요？" },
  { ...teamResult.coach, reply: "https://invalid.example/ 에서 지금 구매하세요." },
]) {
  const fallback = await run([{ ...teamResult, coach: bad }], "compose", oneInput);
  assert.equal(fallback.privateCoach, null);
  assert.deepEqual(fallback.story, fast.story);
}
const cache = {
  candidate: teamResult.story,
  ai_run_id: 123,
  analysis: { discovery: teamResult.discovery, privateCoach: teamResult.coach },
};
const hit = await run([], "compose", oneInput, cache);
assert.deepEqual(hit.privateCoach, fast.privateCoach);
assert.equal(hit.cached, true);
assert.equal(hit.meta.providerCalls, 0);
const changedCache = structuredClone(cache);
changedCache.analysis.privateCoach.anchor = "영화";
assert.equal((await run([], "compose", oneInput, changedCache)).privateCoach, null);
for (const modified of [
  { ...teamResult, discovery: { sourceId: "answer:getting_closer", quote: "그림책" } },
  { ...teamResult, story: { ...teamResult.story, summary: "매일 서점에서 그림책을 골라요." } },
  {
    ...teamResult,
    story: { ...teamResult.story, summary: "서점에서 그림책 대신 만화책을 골라요." },
  },
]) {
  const result = await run([modified, rejected, teamResult, rejected], "compose", oneInput);
  assert.equal(result.code, "grounding_failed");
  assert.equal(result.privateCoach, undefined);
}
console.log(
  "Haru three roles: single request, owner-only advice, cache hit, risky draft refusal passed",
);

// The interviewer's evidence, the public phrasing, and the reader's question
// can all differ. Only the source reference and the final excerpt bind them.
const paraphrase = structuredClone(teamResult);
paraphrase.discovery = { sourceId: "answer:daily_life", quote: "표지 색깔부터 봐요" };
paraphrase.story.sections[0].sentences[0].text = "책을 고를 땐 표지의 색이 먼저 눈에 들어와요.";
paraphrase.coach = {
  anchor: "표지의 색",
  opener: "요즘은 어떤 빛깔에 제일 눈이 가세요?",
  reply: "기억나는 책 한 권을 떠올리고 눈길을 끈 부분을 들려주세요.",
};
const paraphrased = await run([paraphrase, clear], "compose", oneInput);
assert.deepEqual(paraphrased.privateCoach, paraphrase.coach);
assert.doesNotMatch(JSON.stringify(paraphrased.story.sections), /표지 색깔부터 봐요|빛깔에/);
assert.equal(paraphrased.meta.providerCalls, 2);
const checkedCache = {
  candidate: paraphrase.story,
  ai_run_id: 123,
  analysis: {
    discovery: paraphrase.discovery,
    privateCoach: paraphrase.coach,
    coachReviewed: true,
  },
};
assert.deepEqual((await run([], "compose", oneInput, checkedCache)).privateCoach, paraphrase.coach);
const badTip = { sectionId: "coach", reasonCode: "unsupported", correction: "화제와 무관해요." };
const onlyBadTip = await run([paraphrase, { findings: [badTip] }], "compose", oneInput);
assert.equal(onlyBadTip.privateCoach, null);
assert.equal(onlyBadTip.meta.providerCalls, 2);
assert.deepEqual(onlyBadTip.story, paraphrased.story);
const summaryError = {
  findings: [{ sectionId: "summary", reasonCode: "unsupported", correction: "요약만 수정하세요." }],
};
const revised = structuredClone(paraphrase);
revised.coach.opener = "어떤 색인지 궁금해요.";
revised.story.summary = "동네 서점에서 그림책을 골라요.";
const preserved = await run([paraphrase, summaryError, revised, clear], "compose", oneInput);
assert.deepEqual(preserved.privateCoach, paraphrase.coach);
assert.equal(preserved.story.summary, revised.story.summary);
const tipRejectedOnRecheck = await run(
  [paraphrase, summaryError, revised, { findings: [badTip] }],
  "compose",
  oneInput,
);
assert.equal(tipRejectedOnRecheck.privateCoach, null);
assert.equal(tipRejectedOnRecheck.meta.providerCalls, 4);
const noAnchor = structuredClone(paraphrase);
noAnchor.story.sections[0].sentences[0].text = "색깔을 제일 먼저 살펴봐요.";
assert.equal(
  (await run([paraphrase, rejected, noAnchor, clear], "compose", oneInput)).privateCoach,
  null,
);
for (const invalid of [
  { ...paraphrase, discovery: { ...paraphrase.discovery, quote: "여행" } },
  { ...paraphrase, discovery: { sourceId: "answer:conversation", quote: "그림책" } },
  { ...paraphrase, coach: { ...paraphrase.coach, opener: "표지 색깔부터 봐요 중에 뭐가 좋죠?" } },
  { ...paraphrase, coach: { ...paraphrase.coach, reply: "개인 연락처를 공유해 보세요." } },
  { ...paraphrase, coach: { ...paraphrase.coach, reply: "저는 언제나 표지를 보고 책을 골라요." } },
  { ...paraphrase, coach: { ...paraphrase.coach, reply: "표지를 보고 책을 골라 보셨나요?" } },
]) {
  const safe = await run([invalid, clear], "compose", oneInput);
  assert.equal(safe.privateCoach, null);
  assert.deepEqual(safe.story, paraphrased.story);
}
const duplicateSummary = structuredClone(paraphrase);
duplicateSummary.story.summary = duplicateSummary.story.sections[0].sentences
  .map((s) => s.text)
  .join(" ");
const deduped = await run([duplicateSummary, clear, revised, clear], "compose", oneInput);
assert.equal(deduped.meta.repaired, true);
assert.equal(deduped.story.summary, revised.story.summary);
console.log("Profile paraphrase, source binding, private tips, summary repair and cache verified");

// A different topic from the live evaluation. Don't promote a comparison
// to a refusal or drop a reader prompt that still needs its context.
const outing = [
  {
    id: "answer:getting_closer",
    public: true,
    question: "",
    text: "단체전은 안 해요. 둘이 하는 게 좋아요.",
  },
  { id: "answer:conversation", public: true, question: "", text: "공예" },
];
const craft = {
  headline: "함께 만드는 시간",
  summary: "단체전보다 둘이 하는 게 편해요.",
  conversationHooks: [],
  sections: outing.map((o, i) => ({
    id: o.id.slice(7),
    sentences: (i ? ["공예 이야기는 늘 즐거워요.", "어떤 공예가 궁금하세요?"] : [o.text]).map(
      (text) => ({ text, sourceIds: [o.id] }),
    ),
  })),
};
const issues = ["summary", "conversation"].map((sectionId) => ({
  sectionId,
  reasonCode: "unsupported",
  correction: "원문에서 확인된 범위만 쓰세요.",
}));
const checkRepair = (input: typeof craft) =>
  editing.prepareProfileRecheck(input, editing.profileWritingSources(outing), issues);
assert.equal(checkRepair(craft).summary, "둘이 하는 게 편해요.");
assert.equal(checkRepair(craft).sections[1].sentences.length, 1);
const noBoundary = structuredClone(craft);
noBoundary.sections[0].sentences[0].text = "둘이 하는 게 좋아요.";
noBoundary.sections[1].sentences[1].text = "어떤 게 재미있어요?";
assert.deepEqual(checkRepair(noBoundary), noBoundary);

const currentBatch = JSON.parse(
  readFileSync(new URL("../docs/qa/profile-openai-314-2026-12-17.json", import.meta.url), "utf8"),
);
assert.equal(currentBatch.kind, "synthetic-only");
assert.equal(currentBatch.cases.length, 10);
for (const row of currentBatch.cases) {
  const output = await run(
    row.calls.map((c: { answer: unknown }) => c.answer),
    "compose",
    {
      answers: Object.fromEntries(Object.keys(answers).map((id, i) => [id, row.answers[i]])),
      choices: row.choices,
    },
  );
  assert.equal(output.status, "success", row.label);
  assert.equal(output.meta.repaired, row.repaired);
  assert.equal(output.story.headline, row.served.headline);
  assert.equal(output.story.summary, row.served.summary);
  assert.deepEqual(
    output.story.sections.map((s: { answer: string }) => s.answer),
    row.served.answers,
  );
  assert.deepEqual(output.privateCoach, row.privateCoach);
  if (!output.privateCoach) assert.equal(firstReplyAdvice(row.served.answers[2]), row.defaultTip);
  if (row.earlierRecheck) {
    const check = row.calls.slice(0, -1).map((c: { answer: unknown }) => c.answer);
    const refused = await run([...check, rejected], "compose", {
      answers: Object.fromEntries(Object.keys(answers).map((id, i) => [id, row.answers[i]])),
      choices: row.choices,
    });
    assert.equal(refused.code, "grounding_failed");
    assert.equal(refused.privateCoach, undefined);
  }
}
console.log("3.14 real response replay passed for 10 synthetic people and 3 failed final checks");

// Keep the previously unseen cohort separate. Use the recorded model outputs
// with the actual handler, including source filtering, selective edits and tips.
const heldOut = JSON.parse(
  readFileSync(new URL("../docs/qa/profile-openai-316-2026-12-17.json", import.meta.url), "utf8"),
);
assert.equal(heldOut.kind, "synthetic-only");
assert.equal(heldOut.chosen, "316");
assert.equal(heldOut.cases.length, 10);
let firstPasses = 0;
for (const person of heldOut.cases) {
  const input = {
    answers: Object.fromEntries(Object.keys(answers).map((id, i) => [id, person.answers[i]])),
    choices: person.choices,
  };
  const receipt = person.variants["316"];
  const outputs = receipt.calls.map((c: { answer: unknown }) => c.answer);
  const actual = await run(outputs, "compose", input);
  assert.deepEqual(actual.story, receipt.story, person.label);
  assert.deepEqual(actual.privateCoach, receipt.privateCoach);
  assert.equal(actual.meta.repaired, receipt.verification.repaired);
  if (!actual.meta.repaired) firstPasses++;
  if (receipt.verification.repaired) {
    const blocked = await run([...outputs.slice(0, -1), rejected], "compose", input);
    assert.equal(blocked.code, "grounding_failed");
    assert.equal(blocked.story, undefined);
    assert.equal(blocked.privateCoach, undefined);
  }
}
assert.equal(firstPasses, 9);
console.log("3.16: 10 recorded interviews replayed, 9 first passes, 1 repair and refusal checked");

// Keep the discarded arm too. A rejected story must never leak its coaching.
for (const version of ["318", "319"]) {
  const batch = JSON.parse(
    readFileSync(
      new URL(`../docs/qa/profile-openai-${version}-2026-12-17.json`, import.meta.url),
      "utf8",
    ),
  );
  assert.equal(batch.kind, "synthetic-only");
  assert.equal(batch.cases.length, heldOut.cases.length);
  const adjusted: number[] = [];
  const shortened: number[] = [];
  const hints: number[] = [];
  const blocked: number[] = [];
  for (const [i, person] of batch.cases.entries()) {
    const reference = heldOut.cases[i];
    assert.equal(person.number, reference.number);
    assert.equal(person.sourceHash, reference.sourceHash);
    assert.deepEqual(person.answers, reference.answers);
    assert.deepEqual(person.choices, reference.choices);
    const result = await run(
      person.calls.map((call: { answer: unknown }) => call.answer),
      "compose",
      {
        answers: Object.fromEntries(Object.keys(answers).map((id, j) => [id, person.answers[j]])),
        choices: person.choices,
      },
    );
    if (person.result === "grounding_failed") {
      assert.equal(result.code, "grounding_failed");
      assert.equal(result.story, undefined);
      assert.equal(result.privateCoach, undefined);
      blocked.push(person.number);
      continue;
    }
    assert.deepEqual(result.story, person.story, person.label);
    assert.deepEqual(result.privateCoach, person.privateCoach);
    if (version !== "319") continue;
    assert.equal(result.meta.repaired, person.number === 9);
    const tip = previewConversationTip(result.story, result.privateCoach);
    assert.ok(tip);
    if (tip.opener !== result.privateCoach.opener) adjusted.push(person.number);
    else if (tip.reply !== result.privateCoach.reply) shortened.push(person.number);
    if (profileDraftHint(result.story)) hints.push(person.number);
    assert.doesNotMatch(tip.reply, /최근에? .{0,28}떠올려/u);
  }
  assert.deepEqual(blocked, version === "318" ? [3, 4] : []);
  if (version === "319") {
    assert.deepEqual(adjusted, [1, 2, 8]);
    assert.deepEqual(shortened, [5, 6]);
    assert.deepEqual(hints, [5, 8]);
  }
}
console.log("3.18 / 3.19 replay passed, including failed drafts, owner-only advice and edit hints");

const episodes = JSON.parse(
  readFileSync(new URL("../docs/qa/profile-episode-2026-12-17.json", import.meta.url), "utf8"),
);
assert.equal(episodes.kind, "synthetic-only");
assert.equal(episodes.cases.length, 10);
const autoOffered: number[] = [];
const withheld: number[] = [];
for (const [i, person] of episodes.cases.entries()) {
  const original = heldOut.cases[i];
  assert.equal(person.priorSourceHash, original.sourceHash);
  assert.deepEqual(person.answers, original.answers);
  assert.deepEqual(person.choices, original.choices);
  const [daily_life, getting_closer, conversation] = original.answers;
  const initial = {
    answers: { daily_life, getting_closer, conversation },
    choices: original.choices,
    choiceCustom: {},
    followups: {},
    publicIds: [
      ...Object.keys(answers).map((id) => "answer:" + id),
      ...PROFILE_CHOICES.flatMap((q) =>
        (original.choices[q.id] || []).map(
          (option: string) =>
            "choice:" + q.id + ":" + (q.options as readonly string[]).indexOf(option),
        ),
      ),
    ],
  };
  // These receipts predate the second set of interview questions.
  const fresh = episodePrompt(initial);
  assert.ok(fresh);
  const legacyMarker = { ...fresh.marker, version: undefined };
  const prompt = episodePrompt({ ...initial, episode: legacyMarker });
  assert.ok(prompt);
  assert.equal(prompt.question, person.episodeQuestion);
  assert.equal(fresh.expanded, person.expanded);
  if (fresh.expanded) autoOffered.push(person.number);
  const updated = {
    ...initial,
    episode: prompt.marker,
    answers: {
      ...initial.answers,
      [prompt.marker.section]: addEpisode(prompt.opening, person.extraAnswer),
    },
  };
  assert.equal(episodePrompt(updated)?.detail, person.extraAnswer);
  const input = selectedProfileInput(updated);
  assert.deepEqual(input, person.input);
  const hidden = selectedProfileInput({
    ...updated,
    publicIds: updated.publicIds.filter((id) => id !== "answer:" + prompt.marker.section),
  });
  assert.equal(hidden.episode, undefined);
  assert(!JSON.stringify(hidden).includes(person.extraAnswer));
  const result = await run(
    person.calls.map((call: { answer: unknown }) => call.answer),
    "compose",
    input,
  );
  if (person.result === "grounding_failed") {
    assert.equal(result.code, "grounding_failed");
    assert.equal(result.story, undefined);
    assert.equal(result.privateCoach, undefined);
    withheld.push(person.number);
  } else {
    assert.deepEqual(result.story, person.story);
    assert.deepEqual(result.privateCoach, person.privateCoach);
    assert.equal(result.meta.repaired, person.calls.length === 4);
    assert.ok(previewConversationTip(result.story, result.privateCoach));
  }
}
assert.deepEqual(autoOffered, [2, 6]);
assert.deepEqual(withheld, [6]);
console.log("10 episode interviews replayed, including privacy, 2 repairs and 1 withheld draft");

const conversations = JSON.parse(
  readFileSync(new URL("../docs/qa/profile-conversation-2026-12-17.json", import.meta.url), "utf8"),
);
assert.equal(conversations.kind, "synthetic-only");
assert.equal(conversations.verifier, episodes.verifier);
assert.equal(conversations.cases.length, episodes.cases.length);
const localTips: number[] = [];
const reviewedTips: number[] = [];
const draftWarnings: number[] = [];
for (const [index, person] of conversations.cases.entries()) {
  const baseline = episodes.cases[index];
  assert.equal(person.number, baseline.number);
  assert.equal(person.sourceHash, baseline.sourceHash);
  assert.deepEqual(person.input, baseline.input);
  const result = await run(
    person.calls.map((call: { answer: unknown }) => call.answer),
    "compose",
    person.input,
  );
  assert.equal(person.calls.length, person.number === 5 ? 4 : 2);
  assert.equal(result.meta.repaired, person.number === 5);
  assert.ok(result.story);
  assert.deepEqual(result.story, person.story);
  assert.deepEqual(result.privateCoach ?? null, person.privateCoach);
  if (!result.privateCoach) localTips.push(person.number);
  if (profileDraftHint(result.story)) draftWarnings.push(person.number);
  const shown = firstMeetingTip(result.story, result.privateCoach);
  assert.ok(shown, person.label);
  if (shown.opener !== result.privateCoach?.opener) reviewedTips.push(person.number);
  assert.doesNotMatch(
    shown.opener,
    /어떤 기분|취향 분명|저는 먹을 때마다|작은 의식 얘기|다음엔 어떤 내용/u,
  );
  if (person.number === 2) assert.match(shown.opener, /몇 피스/u);
  if (person.number === 4) assert.match(shown.opener, /녹음.*끝까지/u);
  if (person.number === 7) assert.match(shown.opener, /별 보러/u);
  if (person.number === 8) assert.match(shown.opener, /예고편 보고 찜해 둔 영화/u);
  if (person.number === 10) assert.match(shown.opener, /사진 주고받/u);
  assert.ok(!JSON.stringify(result.story).includes(shown.opener));
}
assert.deepEqual(localTips, [4, 7]);
assert.deepEqual(draftWarnings, [5, 7]);
assert.deepEqual(reviewedTips, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
console.log("3.20: 10 identical inputs, 1 repair, 8 validated model tips and 2 local-only tips");

const interviews = JSON.parse(
  readFileSync(
    new URL("../docs/qa/profile-interview-322-2026-12-20.json", import.meta.url),
    "utf8",
  ),
);
assert.equal(interviews.kind, "synthetic-only");
assert.equal(interviews.cases.length, 10);
assert.equal(
  interviews.pilot.cases.filter((p: { status: string }) => p.status !== "success").length,
  2,
);
const changedQuestions: number[] = [];
for (const [i, p] of interviews.cases.entries()) {
  const old = conversations.cases[i];
  assert.equal(p.number, old.number);
  const [daily_life, getting_closer, conversation] = old.answers;
  const initial = {
    ...old.input,
    episode: undefined,
    answers: { daily_life, getting_closer, conversation },
  };
  const ask = episodePrompt(initial);
  assert.ok(ask);
  assert.equal(ask.question, p.question);
  if (ask.question !== old.episodeQuestion) changedQuestions.push(p.number);
  const material = selectedProfileInput({
    ...initial,
    episode: ask.marker,
    answers: { ...initial.answers, [ask.marker.section]: addEpisode(ask.opening, old.extraAnswer) },
  });
  assert.deepEqual(material, p.input);
  assert.deepEqual(material.answers, old.input.answers);
  const outputs = p.calls.map((call: { answer: unknown }) => call.answer);
  assert.equal(outputs.length, 2);
  const result = await run(outputs, "compose", material);
  assert.equal(result.meta.repaired, false);
  assert.deepEqual(result.story, p.story);
  assert.deepEqual(result.privateCoach ?? null, p.privateCoach);
  assert.deepEqual(profileDraftHint(result.story), p.hint);
  const tip = firstMeetingTip(result.story, result.privateCoach);
  assert.ok(tip);
  assert.deepEqual(tip, p.shown);
  assert.doesNotMatch(tip.opener, /귀여운데요|어떤 조각부터|제일 먼저 어디를 보|스타일도 있어요/u);
  assert.equal(conditionalSummary(result.story), p.suggestedSummary);
  if (p.number === 5) {
    assert.equal(
      p.suggestedSummary,
      result.story.sections.find((s: { id: string }) => s.id === "getting_closer").answer,
    );
    assert.equal(
      conditionalSummary({ ...result.story, summary: "제가 먼저 안부를 물어봐요." }),
      null,
    );
  } else assert.equal(p.suggestedSummary, null);
  if (i === 0)
    await run(outputs, "compose", material, undefined, "openai-2026-12-17", "explicit-verifier");
}
assert.deepEqual(changedQuestions, [1, 4, 7, 9, 10]);
console.log(
  "3.22: 10 real recordings replayed, same public answers, 5 new questions, 10 first passes and owner tips",
);
