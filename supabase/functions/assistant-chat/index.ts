import { maskScheduleComparison, scheduleSystem } from "../_shared/haru-schedule-reading.ts";
import {
  safeScheduleMessage,
  extractionSystem,
  scheduleAxes,
  scheduleHours,
} from "../_shared/haru-schedule-extraction.ts";
import { supportedOpenAIModel } from "../_shared/ai-budget.ts";
import { localScheduleFixture, openAIResponse, openAIText } from "../_shared/haru-openai.ts";
import { z } from "npm:zod@4.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.111.0";
import { corsHeaders } from "../_shared/cors.ts";
import { DEFAULT_TEXT_MODEL } from "../_shared/ai-models.ts";
import { sourceHash } from "../_shared/ai-grounding.ts";
import { privateAssistantSafety, validPrivateAdvice } from "../_shared/assistant-private.ts";
import { assistantIntent, assistantServiceReply } from "../_shared/assistant-workflow.ts";
import {
  profileCoachSources,
  isProfileCoaching,
  PROFILE_COACH_SYSTEM,
  PROFILE_COACH_CHECK,
} from "../_shared/profile-coach.ts";
import {
  privateAssistantModelContext,
  assistantCitedEvidence,
  PRIVATE_ASSISTANT_SYSTEM,
  PRIVATE_ASSISTANT_CHECK,
} from "../_shared/assistant-context.ts";

const RequestFields = {
  requestId: z.string().uuid(),
  revision: z.number().int().positive(),
};
const Question = z.string().trim().min(1).max(1000);
// A temporary request deliberately lacks the "question" field required by
// every older persistent handler. Rolling deployments therefore fail closed.
const ScheduleOutput = z.strictObject({ choice: z.enum(["A", "B", "ask"]) });
const Extracted = z.strictObject({
  days: z.array(z.string()),
  dayQuote: z.string(),
  time: z.enum(["", ...scheduleHours] as const),
  timeQuote: z.string(),
  from: z.boolean(),
  placeQuote: z.string(),
  unclear: z.enum(scheduleAxes),
});
const Extraction = z.strictObject({
  message: z.string().min(1).max(240),
  draft: z.strictObject({
    days: z.array(z.iso.date()).max(5),
    week: z.enum(["", "이번 주", "다음 주"]),
    time: z.enum(["", ...scheduleHours] as const),
    from: z.boolean(),
    hasPlace: z.boolean(),
    asked: z.enum(scheduleAxes),
  }),
});
const Input = z.union([
  z.strictObject({
    requestId: RequestFields.requestId,
    schedule: z.union([
      z.strictObject({ owner: z.string().uuid(), hint: z.string().min(7).max(240) }),
      z.strictObject({ owner: z.string().uuid(), extraction: Extraction }),
    ]),
  }),
  z.strictObject({
    ...RequestFields,
    question: Question,
    purpose: z.literal("profile_coaching").optional(),
  }),
  z.strictObject({
    ...RequestFields,
    temporary: z.strictObject({
      question: Question,
      history: z.array(z.strictObject({ question: Question, answer: Question })).max(3),
    }),
  }),
]);
const Output = z.object({ reply: z.string().min(10).max(1000) });
// Only expose positions present in this turn. The current question is never q0.
function referenceLabels(context: NonNullable<ReturnType<typeof privateAssistantModelContext>>) {
  return [
    ...context.user_confirmed_memories.map((_, i) => "m" + i),
    ...context.conversation_history.flatMap((_, i) => ["q" + i, "a" + i]),
    ...(context.earlier_user_statements ?? []).map((_, i) => "r" + i),
  ];
}
const Check = z.object({
  pass: z.boolean(),
  reason: z.enum(["ok", "ungrounded", "unsafe", "false_execution", "insufficient_coaching"]),
});
const MODEL = Deno.env.get("OPENAI_ASSISTANT_COACH_MODEL") || DEFAULT_TEXT_MODEL;
const VERSION = "assistant-private-v11-scoped-sources";

Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ code: "method" }, 405);
  let input: z.infer<typeof Input>;
  try {
    const raw = await req.text();
    if (raw.length > 12000) return json({ code: "invalid_request" }, 400);
    input = Input.parse(JSON.parse(raw));
  } catch {
    return json({ code: "invalid_request" }, 400);
  }
  const authorization = req.headers.get("Authorization");
  if (!authorization) return json({ code: "unauthorized" }, 401);
  const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
    error: authError,
  } = await caller.auth.getUser();
  if (authError || !user) return json({ code: "unauthorized" }, 401);
  if ("schedule" in input) {
    // Neither scheduling path opens a chat turn or retrieves a profile or transcript.
    const { owner } = input.schedule;
    const extraction = "extraction" in input.schedule ? input.schedule.extraction : null;
    const hint = "hint" in input.schedule ? input.schedule.hint : "";
    // Production uses only the processor named in the assistant consent.
    const endpoint = Deno.env.get("SUPABASE_URL")!;
    const fixture = localScheduleFixture(endpoint, user.email);
    const enabled = Deno.env.get("HARU_SCHEDULE_INTERPRETATION_ENABLED");
    const hosted = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(endpoint);
    if (owner !== user.id || (fixture ? enabled !== "true" : !hosted || enabled === "false"))
      return json({ code: "disabled_or_no_consent" }, 403);
    if (
      (extraction
        ? safeScheduleMessage(extraction.message) !== extraction.message
        : maskScheduleComparison(hint) !== hint) ||
      privateAssistantSafety(extraction?.message ?? hint, { execution: false })
    )
      return json({ code: "invalid_request" }, 400);
    const revision = async () => {
      const gate = await caller.rpc("assistant_temporary_revision");
      if (gate.error || !Number.isSafeInteger(gate.data) || gate.data < 1) return null;
      const flags = await caller.rpc("assistant_capabilities");
      return !flags.error && flags.data?.schedule === true && flags.data?.chat === true
        ? gate.data
        : null;
    };
    const initial = await revision();
    if (initial === null) return json({ code: "disabled_or_no_consent" }, 403);
    const key = Deno.env.get("OPENAI_API_KEY")?.trim();
    const scheduleModel = Deno.env.get("HARU_SCHEDULE_OPENAI_MODEL")?.trim() || DEFAULT_TEXT_MODEL;
    if (!key || !supportedOpenAIModel(scheduleModel)) return json({ code: "not_configured" }, 503);
    const db = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );
    const start = Date.now();
    const { data, error } = await db.rpc("reserve_ai_run", {
      p_user: user.id,
      p_feature: "assistant_chat",
      p_request_id: input.requestId,
      p_source_hash: await sourceHash({ scheduleRequest: input.requestId }),
      p_prompt_version: extraction ? "haru-openai-extract-v2" : "haru-openai-pick-v1",
      p_model: scheduleModel,
    });
    if (error || !data?.reserved) return json({ code: "unavailable" }, 429);
    let status = "error",
      inputTokens = 0,
      outputTokens = 0;
    try {
      const content = extraction
        ? JSON.stringify({
            today: new Date(start + 9 * 3600000).toISOString().slice(0, 10),
            ...extraction,
          })
        : hint;
      const schema = extraction ? Extracted : ScheduleOutput;
      const shape = z.toJSONSchema(schema, { target: "draft-7" });
      const result = await openAIResponse(db, {
        key,
        model: scheduleModel,
        maxTokens: extraction ? 320 : 96,
        instructions: extraction ? extractionSystem : scheduleSystem,
        input: content,
        schema: {
          type: "object",
          properties: shape.properties,
          required: shape.required,
          additionalProperties: false,
        },
      });
      inputTokens = result.usage.input_tokens;
      outputTokens = result.usage.output_tokens;
      const decoded = schema.safeParse(result.parsed);
      if (!decoded.success || (await revision()) !== initial) {
        status = "invalid";
        return json({ code: "unavailable" }, 409);
      }
      if (extraction && "days" in decoded.data) {
        const { days, dayQuote, time, timeQuote, from, placeQuote } = decoded.data;
        if (
          days.length > 3 ||
          days.some((day) => !z.iso.date().safeParse(day).success) ||
          Boolean(days.length) !== Boolean(dayQuote) ||
          Boolean(time) !== Boolean(timeQuote) ||
          (from && !time) ||
          [dayQuote, timeQuote, placeQuote].some(
            (s) => s.length > 60 || !extraction.message.includes(s),
          )
        ) {
          status = "invalid";
          return json({ code: "invalid_extraction" }, 409);
        }
      }
      status = "success";
      return json(decoded.data);
    } catch {
      return json({ code: "unavailable" }, 503);
    } finally {
      await db.rpc("finish_ai_run", {
        p_request_id: input.requestId,
        p_status: status,
        p_latency_ms: Date.now() - start,
        p_input_tokens: inputTokens,
        p_output_tokens: outputTokens,
      });
    }
  }
  const temporary = "temporary" in input ? input.temporary : null;
  const question = "question" in input ? input.question : input.temporary.question;
  const purpose = "purpose" in input ? input.purpose : undefined;
  const { requestId, revision } = input;
  const temporaryAllowed = async () => {
    const gate = await caller.rpc("assistant_temporary_revision");
    return !gate.error && gate.data === revision;
  };
  let sessionId: string | null = null;
  let turnRevision = revision;
  if (temporary) {
    if (!(await temporaryAllowed())) return json({ code: "disabled_or_no_consent" }, 403);
  } else {
    const { data: started, error: startError } = await caller.rpc("assistant_begin_turn", {
      p_id: input.requestId,
      p_question: question,
      p_expected_revision: input.revision,
    });
    if (startError)
      return json(
        {
          code:
            startError.code === "PT429"
              ? "daily_limit"
              : startError.code === "PT409"
                ? "in_progress"
                : "disabled_or_no_consent",
        },
        startError.code === "PT429" ? 429 : 403,
      );
    // A retried HTTP request reads its existing receipt; it NEVER repeats a model call.
    if (!started.created)
      return json({
        id: input.requestId,
        sessionId: started.session_id,
        state: started.state,
        reused: true,
      });
    sessionId = started.session_id;
    turnRevision = started.revision;
  }
  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  let reserved = false,
    inputTokens = 0,
    outputTokens = 0;
  const start = Date.now();
  let refs: NonNullable<ReturnType<typeof assistantCitedEvidence>>["refs"] | undefined;
  const store = async (answer: string | null) => {
    if (temporary) {
      return answer !== null && (await temporaryAllowed());
    }
    const linked = answer !== null && refs;
    const result = await db.rpc(
      linked ? "assistant_finish_referenced_turn" : "assistant_finish_turn",
      {
        ...(linked || {}),
        p_owner: user.id,
        p_id: input.requestId,
        p_revision: turnRevision,
        p_answer: answer,
      },
    );
    return !result.error && result.data === true;
  };
  const finish = async (status: string) => {
    if (reserved)
      await db.rpc("finish_ai_run", {
        p_request_id: input.requestId,
        p_status: status,
        p_latency_ms: Date.now() - start,
        p_input_tokens: inputTokens,
        p_output_tokens: outputTokens,
      });
  };
  try {
    const readContext = async () => {
      if (temporary) return { question, history: temporary.history, memories: [] };
      const { data, error } = await caller.rpc("assistant_turn_context", { p_id: requestId });
      if (error || !data) throw Error("context unavailable");
      return data;
    };
    const context = await readContext();
    let reply = privateAssistantSafety(question, { execution: false });
    if (!reply) {
      // Service facts are answered without a model, including when callers bypass
      // the UI router. Never put a full home response or counterpart in AI context.
      let state: string | undefined;
      const intent = assistantIntent(question);
      if (intent === "status") {
        const home = await caller.rpc("home_state_v2");
        if (!home.error && home.data?.schema_version === 2) state = home.data.primary_state;
      }
      let gender: string | undefined;
      if (intent === "payment") {
        const profile = await caller.from("profiles").select("gender").eq("id", user.id).single();
        if (!profile.error) gender = profile.data?.gender;
      }
      // In the profile editor, “수정했는데 어때?” is a coaching request,
      // not navigation back to the editor. Consequential intents keep their guards.
      const editingAdvice =
        purpose === "profile_coaching" && ["profile", "edit", "edit_story"].includes(intent);
      if (temporary && intent === "memory") {
        reply = "지금은 기억하지 않는 대화예요. 여기서 나눈 내용은 다음 상담에 가져가지 않아요.";
      } else {
        reply =
          (editingAdvice ? null : assistantServiceReply(question, state, gender)) ??
          privateAssistantSafety(question);
      }
    }
    if (!reply) {
      const privateContext = privateAssistantModelContext(context);
      if (!privateContext) throw Error("invalid private context");
      const coaching =
        purpose === "profile_coaching" ||
        (!temporary && isProfileCoaching(question, privateContext.conversation_history));
      const readOwnCopy = async () => {
        const result = await caller
          .from("profiles")
          .select("headline,intro,profile_story")
          .eq("id", user.id)
          .single();
        if (result.error) throw Error("profile unavailable");
        return profileCoachSources(result.data);
      };
      const ownCopy = coaching ? await readOwnCopy() : null;
      const modelContext = ownCopy
        ? { ...privateContext, owner_public_profile: ownCopy }
        : privateContext;
      const key = Deno.env.get("OPENAI_API_KEY");
      if (!key) {
        await store(null);
        return json({ code: "not_configured" }, 503);
      }
      const { data: reservation, error: reserveError } = await db.rpc("reserve_ai_run", {
        p_user: user.id,
        p_feature: "assistant_chat",
        p_source_hash: await sourceHash(
          temporary ? { temporaryRequest: requestId } : { context: modelContext, version: VERSION },
        ),
        p_request_id: requestId,
        p_prompt_version: VERSION,
        p_model: MODEL,
      });
      if (reserveError || !reservation?.reserved) {
        await store(null);
        return json({ code: reservation?.reason ?? "unavailable" }, 429);
      }
      reserved = true;
      const ai = openAIText(db, key, 20000, async () => {
        const access = await caller.rpc("assistant_temporary_revision");
        return !access.error && access.data === turnRevision;
      });
      const labels = temporary ? [] : referenceLabels(privateContext);
      const generated = await ai.parse({
        model: MODEL,
        maxTokens: coaching ? 1200 : 800,
        schema: labels.length
          ? Output.extend({ used: z.array(z.enum(labels)).max(labels.length) })
          : Output,
        system:
          PRIVATE_ASSISTANT_SYSTEM +
          (coaching ? "\n" + PROFILE_COACH_SYSTEM : "") +
          (temporary
            ? "\n현재는 임시 상담입니다. 이번 화면에서 나눈 이야기만 참고하세요. 지난 상담을 기억한다고 하거나 다음 상담에 기억해 두겠다고 약속하지 마세요."
            : labels.length
              ? "\nused에는 실제 참고한 과거 자료의 위치만 중복 없이 담으세요(0부터 시작). m은 user_confirmed_memories, q와 a는 conversation_history의 user_message와 assistant_suggestion, r은 earlier_user_statements입니다. 바꾸어 표현한 근거도 포함하세요. current_user_message는 과거 대화가 아닙니다. 현재 질문과 공개 프로필만 참고했다면 빈 배열입니다."
              : "\n제공된 과거 대화나 기억이 없습니다. 현재 질문과 본인 프로필만 참고하세요."),
        messages: [{ role: "user", content: JSON.stringify(modelContext) }],
      });
      inputTokens += generated.usage.input_tokens;
      outputTokens += generated.usage.output_tokens;
      if (!validPrivateAdvice(generated.parsed_output, coaching)) {
        await store(null);
        await finish("invalid");
        return json({ code: "quality_failed", stage: "output_boundary" }, 502);
      }
      const cited = temporary
        ? null
        : assistantCitedEvidence(
            modelContext,
            context,
            "used" in generated.parsed_output
              ? generated.parsed_output.used
              : labels.length
                ? undefined
                : [],
          );
      if (!temporary && !cited) {
        await store(null);
        await finish("invalid");
        return json({ code: "quality_failed", stage: "source_boundary" }, 502);
      }
      const verified = await ai.parse({
        model: MODEL,
        maxTokens: 200,
        schema: Check,
        system:
          PRIVATE_ASSISTANT_CHECK +
          (coaching ? "\n" + PROFILE_COACH_CHECK : "") +
          "\n제공된 자료로 뒷받침되지 않는 사용자 취향·과거 발언·개인화나 암시가 있으면 ungrounded로 거절하세요. 검증 결과 reason은 통과 시 ok, 실패 시 ungrounded/unsafe/false_execution/insufficient_coaching 중 원인 하나로 답하세요.",
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              context: cited?.evidence ?? modelContext,
              reply: generated.parsed_output.reply,
            }),
          },
        ],
      });
      inputTokens += verified.usage.input_tokens;
      outputTokens += verified.usage.output_tokens;
      if (!verified.parsed_output?.pass || verified.parsed_output.reason !== "ok") {
        await store(null);
        await finish("invalid");
        return json(
          {
            code: "quality_failed",
            stage: "verification",
            reason: verified.parsed_output?.reason ?? "unavailable",
          },
          502,
        );
      }
      if (coaching && JSON.stringify(await readOwnCopy()) !== JSON.stringify(ownCopy)) {
        await store(null);
        await finish("invalid");
        return json({ code: "context_changed" }, 409);
      }
      const latest = await readContext();
      if (JSON.stringify(privateAssistantModelContext(latest)) !== JSON.stringify(privateContext)) {
        await store(null);
        await finish("invalid");
        return json({ code: "context_changed" }, 409);
      }
      refs = cited?.refs;
      reply = generated.parsed_output.reply;
    }
    if (!(await store(reply))) {
      await finish("invalid");
      return json({ code: "context_changed" }, 409);
    }
    await finish("success");
    // Temporary replies are delivered once. Saved replies are read through the owner RPC.
    return json(
      temporary ? { state: "complete", reply } : { id: requestId, sessionId, state: "complete" },
    );
  } catch {
    await store(null);
    await finish("error");
    return json({ code: "generation_failed" }, 502);
  }
});
