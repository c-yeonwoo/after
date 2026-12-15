import { budgetedAnthropicFetch } from "../supabase/functions/_shared/ai-budget";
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
  } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const model: unknown[] = [];
  const hashInputs: unknown[] = [];
  let reads = 0;
  let handler!: (req: Request) => Promise<Response>;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "owner-only" } } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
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
            memory_source_ids: ["11111111-1111-4111-8111-111111111113"],
            memories: ["참고하지 않은 별도 취향"],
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
        return {
          usage: { input_tokens: 10, output_tokens: 5 },
          parsed_output:
            model.length === 1
              ? {
                  ...(options.temporary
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
      env: { get: () => "synthetic-key" },
      serve: (h: typeof handler) => {
        handler = h;
      },
    },
    Anthropic: FakeAI,
    budgetedAnthropicFetch,
    z,
    zodOutputFormat: () => ({}),
    createClient: () => db,
    corsHeaders: {},
    DEFAULT_TEXT_MODEL: "synthetic",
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
        ...(options.temporary
          ? { temporary: { question, history: options.temporary } }
          : { question }),
        ...(options.mixedPayload ? { question } : {}),
        revision: 1,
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
const cited = await invoke("그럼 다른 장점도 알려줘", { followup: true });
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
