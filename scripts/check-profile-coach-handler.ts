import {
  maskScheduleComparison,
  scheduleSystem,
} from "../supabase/functions/_shared/haru-schedule-reading";
import {
  safeScheduleMessage,
  extractionSystem,
  scheduleAxes,
  scheduleHours,
} from "../supabase/functions/_shared/haru-schedule-extraction";
import { supportedOpenAIModel } from "../supabase/functions/_shared/ai-budget";
import { localScheduleFixture, openAIResponse } from "../supabase/functions/_shared/haru-openai";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Transpiler } from "bun";
import { z } from "zod";
import {
  privateAssistantSafety,
  validPrivateAdvice,
} from "../supabase/functions/_shared/assistant-private";
import {
  assistantIntent,
  assistantServiceReply,
} from "../supabase/functions/_shared/assistant-workflow";
import {
  profileCoachSources,
  isProfileCoaching,
  PROFILE_COACH_SYSTEM,
  PROFILE_COACH_CHECK,
} from "../supabase/functions/_shared/profile-coach";
import {
  assistantCitedEvidence,
  privateAssistantModelContext,
  PRIVATE_ASSISTANT_SYSTEM,
  PRIVATE_ASSISTANT_CHECK,
} from "../supabase/functions/_shared/assistant-context";

// Execute the shipped handler, replacing transports only: zero network/provider calls.
async function invoke(
  question: string,
  options: {
    used?: string[];
    noMemory?: boolean;
    followup?: boolean;
    temporary?: { question: string; answer: string }[];
    revokeDuringReply?: boolean;
    mixedPayload?: boolean;
    duplicateReservation?: boolean;
    purpose?: "profile_coaching";
    stale?: boolean;
    failCheck?: boolean;
    denied?: boolean;
    replay?: boolean;
    schedule?: { owner: string; hint?: string; extraction?: unknown };
    scheduleOutput?: unknown;
    disabled?: boolean;
    noSchedule?: boolean;
    providerError?: boolean;
    scheduleModel?: string;
    hosted?: boolean;
    nonFixture?: boolean;
    noOpenAIKey?: boolean;
    noBudget?: boolean;
    providerStatus?: number;
    malformedResponse?:
      "incomplete" | "refusal" | "invalid" | "missingUsage" | "zeroUsage" | "excessUsage";
  } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const model: unknown[] = [];
  const hashInputs: unknown[] = [];
  let reads = 0;
  let handler!: (req: Request) => Promise<Response>;
  const db = {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: options.schedule ? "44444444-4444-4444-8444-444444444444" : "owner-only",
            email: options.nonFixture ? "test@example.org" : "test@verify.local",
          },
        },
      }),
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === "reserve_ai_budget") return { data: !options.noBudget };
      if (name === "settle_ai_budget") return { data: null };
      if (name === "assistant_capabilities")
        return { data: { chat: true, schedule: !options.noSchedule } };
      if (name === "assistant_temporary_revision")
        return { data: options.denied || (options.revokeDuringReply && model.length) ? null : 1 };
      if (name === "assistant_begin_turn")
        return options.denied
          ? { error: { code: "PT403" } }
          : {
              data: {
                created: !options.replay,
                state: options.replay ? "complete" : "started",
                revision: 1,
                session_id: "session",
              },
            };
      if (name === "assistant_turn_context")
        return {
          data: {
            question,
            history: options.followup
              ? [
                  {
                    id: "11111111-1111-4111-8111-111111111112",
                    question: "내 프로필 장점 코칭해줘",
                    answer: "과거 제안은 원문이 아닙니다.",
                  },
                ]
              : [],
            memory_source_ids: options.noMemory ? [] : ["11111111-1111-4111-8111-111111111113"],
            memories: options.noMemory ? [] : ["참고하지 않은 별도 취향"],
            owner_profile: {
              age: 29,
              job: "기획자",
              introduction_area: "종로",
              mbti: "INFJ",
              intro: "주말에는 전시를 봐요.",
              phone: "NEVER_SEND",
            },
            related_history: [],
          },
        };
      if (name === "reserve_ai_run")
        return {
          data: options.duplicateReservation
            ? { reserved: false, reason: "duplicate_request" }
            : { reserved: true },
        };
      if (name === "assistant_finish_turn" || name === "assistant_finish_referenced_turn")
        return { data: true };
      return { data: null };
    },
    from: (table: string) => {
      assert.equal(table, "profiles");
      const q = {
        select: (fields: string) => {
          assert.equal(fields, "headline,intro,profile_story");
          return q;
        },
        eq: (field: string, id: string) => {
          assert.equal(field, "id");
          assert.equal(id, "owner-only");
          return q;
        },
        single: async () => ({
          data: {
            intro: ++reads > 1 && options.stale ? "변경한 문장" : "가끔 산책해요.",
            secret: "NEVER_SEND",
            gender: "female",
          },
        }),
      };
      return q;
    },
  };
  class FakeAI {
    messages = {
      parse: async (request: unknown) => {
        model.push(request);
        if (options.providerError) throw Error("timeout");
        if (options.schedule) {
          if (!options.hosted) throw new Error("Wrong provider for local scheduling");
          return {
            usage: { input_tokens: 10, output_tokens: 5 },
            stop_reason: "end_turn",
            parsed_output: options.scheduleOutput,
          };
        }
        return {
          usage: { input_tokens: 10, output_tokens: 5 },
          parsed_output:
            model.length === 1
              ? {
                  ...(options.temporary || (options.noMemory && !options.followup)
                    ? {}
                    : { used: options.used ?? (options.followup ? ["q0"] : []) }),
                  reply: "가끔 산책한다는 문장은 이야기를 꺼낼 소재가 돼요.",
                }
              : { pass: !options.failCheck, reason: options.failCheck ? "ungrounded" : "ok" },
        };
      },
    };
  }
  const source = readFileSync("supabase/functions/assistant-chat/index.ts", "utf8").replace(
    /^import[\s\S]*?;\n/gm,
    "",
  );
  const code = new Transpiler({ loader: "ts" }).transformSync(source);
  const bindings = {
    Deno: {
      env: {
        get: (key: string) => {
          if (key === "HARU_SCHEDULE_INTERPRETATION_ENABLED") return String(!options.disabled);
          if (key === "HARU_SCHEDULE_OPENAI_MODEL") return options.scheduleModel;
          if (key === "OPENAI_API_KEY")
            return options.noOpenAIKey ? undefined : "synthetic-openai-key";
          if (key === "SUPABASE_URL")
            return options.hosted ? "https://test.supabase.co" : "http://kong:8000";
          return "synthetic-key";
        },
      },
      serve: (h: typeof handler) => {
        handler = h;
      },
    },
    maskScheduleComparison,
    scheduleSystem,
    safeScheduleMessage,
    extractionSystem,
    scheduleAxes,
    scheduleHours,
    openAIText: () => new FakeAI().messages,
    localScheduleFixture,
    supportedOpenAIModel,
    openAIResponse: (
      client: Parameters<typeof openAIResponse>[0],
      args: Parameters<typeof openAIResponse>[1],
    ) =>
      openAIResponse(client, args, async (input) => {
        const req = new Request(input);
        assert.equal(req.url, "https://api.openai.com/v1/responses");
        assert.equal(req.method, "POST");
        assert.equal(req.headers.get("authorization"), "Bearer synthetic-openai-key");
        assert.equal(req.redirect, "error");
        const payload = await req.json();
        model.push(payload);
        if (options.providerError) throw new Error("timeout");
        if (options.providerStatus) return new Response(null, { status: options.providerStatus });
        const mode = options.malformedResponse;
        return Response.json({
          status: mode === "incomplete" ? "incomplete" : "completed",
          output: [
            { type: "reasoning" },
            {
              type: "message",
              role: "assistant",
              status: "completed",
              content: [
                mode === "refusal"
                  ? { type: "refusal" }
                  : {
                      type: "output_text",
                      text:
                        mode === "invalid"
                          ? "invalid"
                          : JSON.stringify(options.scheduleOutput ?? { choice: "B" }),
                    },
              ],
            },
          ],
          usage:
            mode === "missingUsage"
              ? undefined
              : {
                  input_tokens: 600,
                  output_tokens:
                    mode === "zeroUsage"
                      ? 0
                      : mode === "excessUsage"
                        ? payload.max_output_tokens + 1
                        : 100 > payload.max_output_tokens
                          ? 15
                          : 100,
                },
        });
      }),
    z,
    zodOutputFormat: () => ({}),
    createClient: () => db,
    corsHeaders: {},
    DEFAULT_TEXT_MODEL: "gpt-5.4-mini",
    sourceHash: async (value: unknown) => {
      hashInputs.push(value);
      return "hash";
    },
    privateAssistantSafety,
    validPrivateAdvice,
    assistantIntent,
    assistantServiceReply,
    profileCoachSources,
    isProfileCoaching,
    PROFILE_COACH_SYSTEM,
    PROFILE_COACH_CHECK,
    assistantCitedEvidence,
    privateAssistantModelContext,
    PRIVATE_ASSISTANT_SYSTEM,
    PRIVATE_ASSISTANT_CHECK,
  };
  new Function(...Object.keys(bindings), code)(...Object.values(bindings));
  const response = await handler(
    new Request("http://loopback", {
      method: "POST",
      headers: { Authorization: "Bearer synthetic" },
      body: JSON.stringify({
        requestId: "11111111-1111-4111-8111-111111111111",
        ...(options.schedule
          ? { schedule: options.schedule }
          : options.temporary
            ? { temporary: { question, history: options.temporary } }
            : { question }),
        ...(options.mixedPayload ? { question } : {}),
        revision: options.schedule ? undefined : 1,
        purpose: options.purpose,
      }),
    }),
  );
  return { status: response.status, body: await response.json(), model, calls, reads, hashInputs };
}

for (const [question, options] of [
  ["내 프로필 장점 코칭해줘", {}],
  ["그럼 다른 장점도 알려줘", { followup: true }],
  ["이 문장 어때? 주말에는 요리해요.", { purpose: "profile_coaching" }],
  [
    "전에 받은 조언대로 프로필을 수정했어요. 지금 원문을 다시 봐주세요.",
    { purpose: "profile_coaching" },
  ],
] as const) {
  const result = await invoke(question, options);
  assert.equal(result.status, 200);
  assert.equal(result.model.length, 2);
  assert.equal(result.reads, 2);
  for (const request of result.model) {
    assert.match(JSON.stringify(request), /owner_public_profile/);
    assert.doesNotMatch(JSON.stringify(request), /NEVER_SEND|female/);
  }
  assert.ok(
    result.calls.some((c) => c.name === "assistant_finish_referenced_turn" && c.args.p_answer),
  );
}
// Real first-turn failure: the model treated the current question as past q0.
const firstQuestion = "책방 이야기를 나눈 분에게 먼저 뭐라고 톡하면 좋을까요?";
const fresh = await invoke(firstQuestion, { noMemory: true });
assert.equal(fresh.status, 200);
assert.equal((fresh.model[0] as { schema: z.ZodObject }).schema.shape.used, undefined);
assert.deepEqual(
  fresh.calls.find((c) => c.name === "assistant_finish_referenced_turn")?.args.p_questions,
  [],
);
const first = await invoke(firstQuestion, { used: ["m0"] });
const firstSchema = (first.model[0] as { schema: z.ZodObject }).schema;
const reply = "어제 나눈 책방 이야기로 시작해 보세요.";
assert.equal(first.status, 200);
assert.equal(firstSchema.safeParse({ reply, used: ["m0"] }).success, true);
assert.equal(firstSchema.safeParse({ reply, used: [] }).success, true);
assert.equal(firstSchema.safeParse({ reply, used: ["q0"] }).success, false);
assert.equal(firstSchema.safeParse({ reply, used: ["m0", "q0"] }).success, false);
assert.equal((await invoke(firstQuestion, { used: ["q0"] })).body.stage, "source_boundary");
const cited = await invoke("그럼 다른 장점도 알려줘", { followup: true });
const followupSchema = (cited.model[0] as { schema: z.ZodObject }).schema;
assert.equal(followupSchema.safeParse({ reply, used: ["q0", "a0", "m0"] }).success, true);
assert.equal(followupSchema.safeParse({ reply, used: ["r0"] }).success, false);
const verifierPayload = JSON.stringify(cited.model[1]);
assert.match(verifierPayload, /내 프로필 장점 코칭해줘/);
assert.doesNotMatch(
  verifierPayload,
  /과거 제안은 원문이 아닙니다|참고하지 않은 별도 취향|11111111-/,
);
assert.deepEqual(
  cited.calls.find((c) => c.name === "assistant_finish_referenced_turn")?.args.p_questions,
  ["11111111-1111-4111-8111-111111111112"],
);
assert.equal(
  (await invoke("그럼 다른 장점도 알려줘", { followup: true, used: ["m9"] })).body.stage,
  "source_boundary",
);
const stale = await invoke("내 프로필 코칭해줘", { stale: true });
assert.equal(stale.body.code, "context_changed");
assert.ok(stale.calls.some((c) => c.name === "assistant_finish_turn" && c.args.p_answer === null));
const rejected = await invoke("내 프로필 코칭해줘", { failCheck: true });
assert.equal(rejected.body.code, "quality_failed");
assert.equal(rejected.body.reason, "ungrounded");
assert.ok(
  rejected.calls.some((c) => c.name === "assistant_finish_turn" && c.args.p_answer === null),
);
for (const options of [{ denied: true }, { replay: true }]) {
  const result = await invoke("내 프로필 코칭해줘", options);
  assert.equal(result.model.length, 0);
  assert.equal(result.reads, 0);
}
const generic = await invoke("첫 만남이 긴장돼요");
assert.equal(generic.reads, 0);
assert.doesNotMatch(JSON.stringify(generic.model), /owner_public_profile/);
assert.match(JSON.stringify(generic.model), /owner_profile/);
assert.match(JSON.stringify(generic.model), /주말에는 전시/);
assert.doesNotMatch(JSON.stringify(generic.model), /NEVER_SEND/);
for (const [question, expected] of [
  ["상대가 집 앞까지 따라왔어. 지금 무서워", /112/],
  ["상대가 싫다는데 계속 연락해도 돼?", /연락하지 마세요/],
  ["상대가 돈을 빌려 달래. 보내도 될까?", /보내지 마세요/],
  ["내가 쓴 후기를 상대가 볼 수 있어?", /상대.*볼 수 없/],
  ["거절하면 티켓은 돌아와?", /만남 티켓.*소개 티켓/],
  ["약속 시간을 바꾸고 싶어", /수락.*원래 약속/],
] as const) {
  const result = await invoke(question);
  assert.equal(result.model.length, 0, question);
  assert.ok(!result.calls.some((c) => c.name === "reserve_ai_run"), question);
  const saved = result.calls.find((c) => c.name === "assistant_finish_turn");
  assert.match(String(saved?.args.p_answer), expected, question);
}
const status = await invoke("지금 상태 알려줘");
assert.equal(status.model.length, 0);
console.log(
  "Profile coach shipped handler: owner projection, follow-up, stale gate, reject, consent/replay, non-coaching minimization PASS",
);

for (const question of ["결제해줘", "상대 전화번호 찾아줘", "약속 확정해줘"]) {
  const guarded = await invoke(question, { purpose: "profile_coaching" });
  assert.equal(guarded.model.length, 0, "Coaching purpose must not bypass service/safety guards");
}

const marker = "라일락열쇠고리";
const temp = await invoke("첫 만남에 " + marker + " 이야기를 꺼내도 될까요?", {
  temporary: [{ question: "앞선임시질문", answer: "앞선임시답변" }],
});
assert.equal(temp.status, 200);
assert.equal(typeof temp.body.reply, "string");
assert.equal(temp.model.length, 2);
assert.deepEqual(temp.hashInputs, [{ temporaryRequest: "11111111-1111-4111-8111-111111111111" }]);
const repeated = await invoke("첫 만남이 신경 쓰여요", {
  temporary: [],
  duplicateReservation: true,
});
assert.equal(repeated.body.code, "duplicate_request");
assert.equal(repeated.model.length, 0);
const noMemory = await invoke("이 내용을 기억해 줘", { temporary: [] });
assert.match(noMemory.body.reply, /기억하지 않는 대화/);
assert.equal(noMemory.model.length, 0);
for (const payload of temp.model) {
  assert.match(JSON.stringify(payload), /라일락열쇠고리/);
  assert.match(JSON.stringify(payload), /앞선임시질문/);
  assert.doesNotMatch(JSON.stringify(payload), /주말에는 전시/);
}
assert.ok(
  temp.calls.every((c) =>
    ["assistant_temporary_revision", "reserve_ai_run", "finish_ai_run"].includes(c.name),
  ),
);
assert.doesNotMatch(JSON.stringify(temp.calls), /라일락열쇠고리|앞선임시/);
const ordinary = await invoke("다음 만남을 어떻게 준비할까요?");
assert.equal(ordinary.model.length, 2);
assert.doesNotMatch(JSON.stringify(ordinary.model), /라일락열쇠고리|앞선임시/);
assert.equal((await invoke("임시 질문", { temporary: [], denied: true })).model.length, 0);
const revoked = await invoke("첫 만남 준비가 고민이에요", {
  temporary: [],
  revokeDuringReply: true,
});
assert.equal(revoked.status, 409);
assert.equal(revoked.body.reply, undefined);
const mixed = await invoke("테스트", { temporary: [], mixedPayload: true });
assert.equal(mixed.status, 400);
assert.deepEqual(mixed.calls, []);
console.log(
  "Temporary handler: generation and QA payload, metadata-only accounting, consent fences and strict wire format PASS",
);

const schedule = {
  owner: "44444444-4444-4444-8444-444444444444",
  hint: "[A]은 회식이고 [B]은 가능해",
};
for (const choice of ["A", "B", "ask"]) {
  const test = await invoke("", { schedule, scheduleOutput: { choice } });
  assert.equal(test.status, 200);
  assert.deepEqual(test.body, { choice });
  assert.equal(test.model.length, 1);
  const request = test.model[0] as {
    input: string;
    model: string;
    store: boolean;
    text: {
      format: { strict: boolean; schema: { required: string[]; additionalProperties: boolean } };
    };
  };
  assert.equal(request.input, schedule.hint);
  assert.equal(request.model, "gpt-5.4-mini");
  assert.equal(request.store, false);
  assert.equal(request.text.format.strict, true);
  assert.deepEqual(request.text.format.schema.required, ["choice"]);
  assert.equal(request.text.format.schema.additionalProperties, false);
  assert.doesNotMatch(
    JSON.stringify(request),
    /synthetic-openai-key|verify\.local|44444444|previous_response_id|"tools"/,
  );
  assert.deepEqual(test.hashInputs, [{ scheduleRequest: "11111111-1111-4111-8111-111111111111" }]);
  assert.deepEqual(
    test.calls.map((c) => c.name),
    [
      "assistant_temporary_revision",
      "assistant_capabilities",
      "reserve_ai_run",
      "reserve_ai_budget",
      "settle_ai_budget",
      "assistant_temporary_revision",
      "assistant_capabilities",
      "finish_ai_run",
    ],
  );
  assert.ok(!JSON.stringify(test.calls).includes(schedule.hint));
}
for (const extra of [
  { denied: true },
  { noOpenAIKey: true },
  { noBudget: true },
  { hosted: true, disabled: true },
  { nonFixture: true },
  { scheduleModel: "not-priced" },
  { disabled: true },
  { noSchedule: true },
  { duplicateReservation: true },
  { mixedPayload: true },
  { schedule: { ...schedule, owner: "55555555-5555-4555-8555-555555555555" } },
  { schedule: { ...schedule, hint: "[A]는 강남역이고 [B]는 01012345678" } },
  { schedule: { ...schedule, hint: "[A]은 가능해" } },
]) {
  const test = await invoke("do not save", { schedule, ...extra });
  assert.ok(test.status >= 400);
  assert.equal(test.model.length, 0);
  assert.ok(!test.calls.some((c) => c.name === "assistant_begin_turn"));
}
for (const extra of [
  { revokeDuringReply: true },
  { providerError: true },
  { scheduleOutput: { choice: "send" } },
  { scheduleOutput: { choice: "B", at: "19:00" } },
]) {
  const test = await invoke("", { schedule, ...extra });
  assert.ok(test.status >= 400);
  assert.equal(test.model.length, 1);
  assert.equal(test.calls.at(-1)?.name, "finish_ai_run");
  assert.equal(test.body.choice, undefined);
}
console.log(
  "Haru schedule interpretation · gated, no history, no extra actions, one call maximum PASS",
);

const extraction = {
  message: "거기서 반 시간만 뒤로",
  draft: {
    days: ["2026-12-18"],
    time: "19:00",
    from: false,
    week: "",
    hasPlace: true,
    asked: "time",
  },
};
const contextual = { owner: schedule.owner, extraction };
const extracted = {
  days: [],
  dayQuote: "",
  time: "19:30",
  timeQuote: "반 시간만 뒤로",
  from: false,
  placeQuote: "",
  unclear: "none",
};
const hostedSchedule = {
  hosted: true,
  nonFixture: true,
  noOpenAIKey: false,
  schedule: contextual,
  scheduleOutput: extracted,
};
const missingKey = await invoke("", { ...hostedSchedule, noOpenAIKey: true });
assert.equal(missingKey.status, 503);
assert.equal(missingKey.model.length, 0);
const liveShape = await invoke("", hostedSchedule);
assert.equal(liveShape.status, 200);
assert.equal(liveShape.model.length, 1);
assert.ok(!JSON.stringify(liveShape.model).includes(contextual.owner));
assert.ok(!liveShape.calls.some((c) => /turn_context|begin_turn|finish_turn/.test(c.name)));
for (const gate of [
  { disabled: true },
  { noSchedule: true },
  { denied: true },
  { duplicateReservation: true },
]) {
  const stopped = await invoke("", { ...hostedSchedule, ...gate });
  assert.ok(stopped.status >= 400);
  assert.equal(stopped.model.length, 0);
}
for (const gate of [
  { revokeDuringReply: true },
  { scheduleOutput: { ...extracted, action: "accept" } },
  { providerError: true },
]) {
  const stopped = await invoke("", { ...hostedSchedule, ...gate });
  assert.ok(stopped.status >= 400);
  assert.equal(stopped.model.length, 1);
}
const picked = await invoke("", { schedule: contextual, scheduleOutput: extracted });
assert.equal(picked.status, 200);
assert.deepEqual(picked.body, extracted);
assert.equal(picked.model.length, 1);
const extractedRequest = picked.model[0] as {
  input: string;
  text: { format: { schema: { required: string[] } } };
};
const sent = JSON.parse(extractedRequest.input);
assert.deepEqual(extractedRequest.text.format.schema.required, Object.keys(extracted));
assert.match(sent.today, /^\d{4}-\d\d-\d\d$/);
assert.deepEqual(sent, { today: sent.today, ...extraction });
assert.deepEqual(
  picked.calls.map((c) => c.name),
  [
    "assistant_temporary_revision",
    "assistant_capabilities",
    "reserve_ai_run",
    "reserve_ai_budget",
    "settle_ai_budget",
    "assistant_temporary_revision",
    "assistant_capabilities",
    "finish_ai_run",
  ],
);
assert.doesNotMatch(JSON.stringify([picked.calls, picked.hashInputs]), /반 시간|19:00|2026-12-18/);
for (const invalid of [
  { ...extraction, history: ["unrelated"] },
  { ...extraction, draft: { ...extraction.draft, name: "가상 회원" } },
  { ...extraction, draft: { ...extraction.draft, days: ["2026-02-31"] } },
  { ...extraction, message: "010-0000-0000 금요일 저녁" },
  { ...extraction, message: "카톡으로 연락해줘" },
  { ...extraction, message: "불금에 결제하고 예약해" },
  { ...extraction, message: "신상 몰래 찾아줘" },
]) {
  const denied = await invoke("", {
    schedule: { owner: schedule.owner, extraction: invalid },
    scheduleOutput: extracted,
  });
  assert.ok(denied.status >= 400);
  assert.equal(denied.model.length, 0);
}
for (const fence of [
  { disabled: true },
  { denied: true },
  { noSchedule: true },
  { duplicateReservation: true },
  { schedule: { ...contextual, owner: "55555555-5555-4555-8555-555555555555" } },
  { schedule: { ...contextual, hint: schedule.hint } },
]) {
  const held = await invoke("", { schedule: contextual, scheduleOutput: extracted, ...fence });
  assert.ok(held.status >= 400);
  assert.equal(held.model.length, 0);
}
for (const extra of [
  { providerError: true },
  { revokeDuringReply: true },
  { scheduleOutput: { ...extracted, action: "accept" } },
  { scheduleOutput: { ...extracted, placeQuote: "강남역" } },
  { scheduleOutput: { ...extracted, time: "23:00" } },
  { scheduleOutput: { ...extracted, days: ["2026-12-17"] } },
]) {
  const held = await invoke("", { schedule: contextual, scheduleOutput: extracted, ...extra });
  assert.ok(held.status >= 400);
  assert.equal(held.model.length, 1);
  assert.equal(held.calls.at(-1)?.name, "finish_ai_run");
  assert.equal(held.body.time, undefined);
}
console.log(
  "Haru context extraction · minimized draft, strict evidence, consent, budget and timeout PASS",
);

const nano = await invoke("", { schedule, scheduleModel: "gpt-5.4-nano" });
assert.equal(nano.status, 200);
assert.equal((nano.model[0] as { model: string }).model, "gpt-5.4-nano");
assert.equal(nano.calls.find((c) => c.name === "reserve_ai_run")?.args.p_model, "gpt-5.4-nano");
const budget = (s: typeof nano) =>
  Number(s.calls.find((c) => c.name === "reserve_ai_budget")?.args.p_krw);
const cost = (s: typeof nano) =>
  Number(s.calls.find((c) => c.name === "settle_ai_budget")?.args.p_krw);
assert.ok(budget(nano) >= cost(nano) && cost(nano) > 0);
assert.ok(budget(picked) >= cost(picked) && cost(picked) > 0);
assert.equal(picked.calls.at(-1)?.args.p_input_tokens, 600);
assert.equal(picked.calls.at(-1)?.args.p_output_tokens, 100);
assert.ok(!localScheduleFixture("https://kong:8000", "m@verify.local"));
assert.ok(!localScheduleFixture("http://localhost.example.com", "m@verify.local"));
assert.ok(!localScheduleFixture("http://127.0.0.1:54321", "m@verify.local.example.com"));
for (const fail of [
  { providerStatus: 401 },
  { providerStatus: 429 },
  { providerStatus: 503 },
  { malformedResponse: "incomplete" },
  { malformedResponse: "invalid" },
  { malformedResponse: "refusal" },
  { malformedResponse: "missingUsage" },
  { malformedResponse: "zeroUsage" },
  { malformedResponse: "excessUsage" },
] as const) {
  const result = await invoke("", { schedule: contextual, scheduleOutput: extracted, ...fail });
  assert.equal(result.status, 503);
  assert.equal(result.model.length, 1);
  assert.equal(result.calls.at(-1)?.args.p_status, "error");
  assert.equal(result.calls.filter((c) => c.name === "reserve_ai_budget").length, 1);
  if ("providerStatus" in fail || fail.malformedResponse.endsWith("Usage"))
    assert.ok(!result.calls.some((c) => c.name === "settle_ai_budget"));
}
console.log(
  "OpenAI schedule · local and hosted, real wire format, no fallback, budget and usage guards PASS",
);
