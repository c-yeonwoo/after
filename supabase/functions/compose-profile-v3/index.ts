import { type BudgetDb } from "../_shared/ai-budget.ts";
import { openAIResponse, OpenAIError } from "../_shared/haru-openai.ts";
import { PROFILE_CHOICES } from "../_shared/profile-signals.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { scrubUserText, sourceHash } from "../_shared/ai-grounding.ts";
import {
  PROFILE_EDITOR_VOICE,
  PROFILE_REPAIR_VOICE,
  PROFILE_SOURCE_CONTEXT,
  PROFILE_VERIFIER_VOICE,
} from "../_shared/profile-voice.ts";
import {
  PROFILE_ISSUES,
  applyProfileRepair,
  prepareProfileRecheck,
  type ProfileSection,
  profileReview,
  profileUnderstanding,
  profileWritingSources,
  trimExtraQuestions,
} from "../_shared/profile-editing.ts";
import {
  checkedProfileAdvice,
  needsProfileReview,
  verifiedDiscovery,
} from "../_shared/profile-team.ts";
import { DEFAULT_TEXT_MODEL, PROFILE_WRITER_MODEL } from "../_shared/ai-models.ts";
import { addUsage, type ModelUsage } from "../_shared/ai-usage.ts";

const URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const API_KEY = Deno.env.get("OPENAI_API_KEY");
const ANALYSIS_MODEL = Deno.env.get("OPENAI_PROFILE_ANALYSIS_MODEL") || DEFAULT_TEXT_MODEL;
const EDITOR_MODEL = Deno.env.get("OPENAI_PROFILE_EDITOR_MODEL") || PROFILE_WRITER_MODEL;
const VERIFIER_OVERRIDE = Deno.env.get("OPENAI_PROFILE_VERIFIER_MODEL");
const VERSION = "profile-story-v3-22";
const SECTION_IDS = ["daily_life", "getting_closer", "conversation"] as const;
const QUESTION_IDS = ["walk", "series", "conversation", "food", "music", "weekend"] as const;
const QUESTIONS: Record<string, string> = {
  daily_life: "퇴근 후에는 어떻게 보내세요?",
  getting_closer: "어떤 만남에서 편해지나요?",
  conversation: "만나면 어떤 이야기를 나누고 싶나요?",
};
// Input questions have no version in the request. Existing v3 and migrated v2
// answers can predate the current scene prompts; these are topic labels, not quotes.
const ANSWER_SOURCE_CONTEXT: Record<string, string> = {
  daily_life: "일상·여가에 관한 주관식 원문 (실제로 물은 질문과 시점은 확인되지 않음)",
  getting_closer:
    "사람과 편해지는 경험·선호에 관한 주관식 원문 (실제로 물은 질문과 시점은 확인되지 않음)",
  conversation: "대화 소재에 관한 주관식 원문 (실제로 물은 질문과 시점은 확인되지 않음)",
};
const CHOICE_QUESTION_TEXT: Record<string, string> = Object.fromEntries(
  PROFILE_CHOICES.map((question) => [question.id, question.title]),
);
const FOLLOWUP_QUESTION_TEXT: Record<string, string> = {
  walk: "걷는 시간은 어떤 점이 좋아요?",
  series: "최근 기억에 남은 영화나 드라마가 있나요?",
  conversation: "어떤 이야기가 나오면 편해지나요?",
  food: "요즘 자주 먹는 저녁 메뉴가 있나요?",
  music: "요즘 자주 듣는 음악이 있나요?",
  weekend: "쉬는 날 가장 편한 시간은 언제인가요?",
};
const CHOICES: Record<string, readonly string[]> = Object.fromEntries(
  PROFILE_CHOICES.map((question) => [question.id, question.options]),
);

type Source = { id: string; question: string; text: string; public: boolean };
type Input = {
  transferVersion?: string;
  mode: "analyze" | "compose";
  episode?: { section: string; rhythm?: string; version?: 2 };
  answers?: Record<string, string>;
  choices?: Record<string, string[]>;
  choiceCustom?: Record<string, string>;
  followups?: Record<string, string>;
  publicIds?: string[];
  smoking?: string;
  drinking?: string;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function objectSchema(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const string = { type: "string" };
const strings = { type: "array", items: string };
const factSchema = objectSchema({ text: string, sourceIds: strings });
const analysisSchema = objectSchema({
  facts: { type: "array", items: factSchema },
  contradictions: strings,
  followupIds: strings,
});
const sentenceSchema = objectSchema({ text: string, sourceIds: strings });
const sectionSchema = objectSchema({
  id: { type: "string", enum: SECTION_IDS },
  sentences: { type: "array", items: sentenceSchema },
});
const storySchema = objectSchema({
  sections: { type: "array", items: sectionSchema },
  headline: string,
  summary: string,
  conversationHooks: strings,
});
const teamSchema = objectSchema({
  discovery: objectSchema({ sourceId: string, quote: string }),
  story: storySchema,
  coach: objectSchema({
    anchor: string,
    opener: string,
    adviceToAuthor: {
      type: "string",
      description: "작성자가 답할 때 참고할 조언. 답장 대필 금지.",
    },
  }),
});
const verificationSchema = objectSchema({
  findings: {
    type: "array",
    items: objectSchema({
      sectionId: string,
      reasonCode: { type: "string", enum: PROFILE_ISSUES },
      correction: string,
    }),
  },
});

class ProviderError extends Error {
  constructor(
    public code: string,
    public status: number,
    public providerType: string,
    public providerRequestId: string,
  ) {
    super(code);
  }
}

function errorCode(status: number, type: string): string {
  if (status === 401 || status === 403) return "config_error";
  if (type === "budget_exhausted") return "budget_exhausted";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 404) return "provider_request_invalid";
  if (status >= 500 || type === "overloaded_error") return "provider_unavailable";
  return "provider_unavailable";
}

async function ask(
  model: string,
  system: string,
  material: unknown,
  schema: unknown,
  timeout: number,
  db: BudgetDb,
) {
  try {
    const result = await openAIResponse(db, {
      model,
      key: API_KEY!,
      instructions: system,
      input: JSON.stringify(material),
      schema: schema as Record<string, unknown>,
      timeoutMs: timeout,
      maxTokens: 2400,
      purpose: "editor",
    });
    return {
      value: result.parsed as {
        facts?: unknown;
        contradictions?: unknown;
        followupIds?: unknown;
        summary?: unknown;
        story?: Parameters<typeof needsProfileReview>[0];
        discovery?: unknown;
        coach?: { anchor: unknown; opener: unknown; adviceToAuthor?: unknown; reply?: unknown };
      },
      usage: result.usage,
    };
  } catch (error) {
    if (!(error instanceof OpenAIError)) throw error;
    const code = error.reason === "refusal" ? "refused" : errorCode(error.status, error.reason);
    throw new ProviderError(code, error.status, error.reason, "");
  }
}

function sources(input: Input): Source[] {
  const output: Source[] = [];
  for (const id of SECTION_IDS) {
    const text = scrubUserText(input.answers?.[id], 300);
    if (text)
      output.push({
        id: `answer:${id}`,
        question: ANSWER_SOURCE_CONTEXT[id],
        text,
        public: input.publicIds?.includes(`answer:${id}`) ?? true,
      });
  }
  for (const [id, options] of Object.entries(CHOICES)) {
    const picked = Array.isArray(input.choices?.[id]) ? input.choices![id].slice(0, 3) : [];
    for (const option of picked) {
      if (options.includes(option))
        output.push({
          id: `choice:${id}:${options.indexOf(option)}`,
          question: CHOICE_QUESTION_TEXT[id],
          text: option,
          public:
            input.publicIds?.includes(`choice:${id}:${options.indexOf(option)}`) ??
            !["contact", "planning"].includes(id),
        });
    }
    const custom = scrubUserText(input.choiceCustom?.[id], 100);
    if (custom)
      output.push({
        id: `choice:${id}:custom`,
        question: CHOICE_QUESTION_TEXT[id],
        text: custom,
        public:
          input.publicIds?.includes(`choice:${id}:custom`) ?? !["contact", "planning"].includes(id),
      });
  }
  for (const id of QUESTION_IDS) {
    const text = scrubUserText(input.followups?.[id], 300);
    if (text)
      output.push({
        id: `followup:${id}`,
        question: FOLLOWUP_QUESTION_TEXT[id],
        text,
        public: input.publicIds?.includes(`followup:${id}`) ?? true,
      });
  }
  return output;
}

function validFacts(
  value: unknown,
  sourceIds: Set<string>,
): value is { text: string; sourceIds: string[] }[] {
  return (
    Array.isArray(value) &&
    value.length <= 20 &&
    value.every(
      (item) =>
        item &&
        typeof item.text === "string" &&
        item.text.length <= 160 &&
        Array.isArray(item.sourceIds) &&
        item.sourceIds.length > 0 &&
        item.sourceIds.every((id: unknown) => typeof id === "string" && sourceIds.has(id)),
    )
  );
}

function validStory(value: unknown, sourceIds: Set<string>) {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (
    typeof v.headline !== "string" ||
    v.headline.trim().length < 3 ||
    v.headline.length > 35 ||
    /^(음|모름|몰라요|없어요|그냥)[.。!…\s]*$/u.test(v.headline.trim()) ||
    typeof v.summary !== "string" ||
    v.summary.trim().length < 5 ||
    v.summary.length > 300 ||
    !Array.isArray(v.sections) ||
    v.sections.length < 1 ||
    v.sections.length > 3 ||
    !Array.isArray(v.conversationHooks) ||
    v.conversationHooks.length > 2 ||
    v.conversationHooks.some((hook) => typeof hook !== "string" || hook.length > 100)
  )
    return false;
  const ids = new Set<string>();
  let total = 0;
  for (const section of v.sections) {
    if (
      !section ||
      !SECTION_IDS.includes(section.id) ||
      ids.has(section.id) ||
      !validFacts(section.sentences, sourceIds) ||
      section.sentences.length < 1 ||
      section.sentences.length > 3
    )
      return false;
    ids.add(section.id);
    const sectionLength = section.sentences.reduce(
      (sum: number, sentence: { text: string }) => sum + sentence.text.length,
      0,
    );
    if (sectionLength > 238) return false;
    total += sectionLength;
    if (section.sentences.some((s: { text: string }) => s.text.trim().length < 5)) return false;
  }
  const all = JSON.stringify(value);
  return (
    total <= 900 &&
    !/\[(연락처|이메일|링크)\]|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?82[- .]?)?0?1[016789][-. ]?\d{3,4}[-. ]?\d{4}|https?:\/\/\S+/i.test(
      all,
    )
  );
}

function logInvalidStory(stage: string, value: unknown, sourceIds: Set<string>, requestId: string) {
  const candidate = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const sections = Array.isArray(candidate.sections) ? candidate.sections : [];
  console.warn(
    JSON.stringify({
      event: "profile_v3_invalid_story",
      stage,
      requestId,
      headlineLength: typeof candidate.headline === "string" ? candidate.headline.length : null,
      summaryLength: typeof candidate.summary === "string" ? candidate.summary.length : null,
      sections: sections.map((section: unknown) => {
        const item =
          section && typeof section === "object" ? (section as Record<string, unknown>) : {};
        const sentences = Array.isArray(item.sentences) ? item.sentences : [];
        return {
          id: SECTION_IDS.includes(item.id as (typeof SECTION_IDS)[number]) ? item.id : "unknown",
          sentenceLengths: sentences.map((sentence: unknown) =>
            sentence &&
            typeof sentence === "object" &&
            typeof (sentence as Record<string, unknown>).text === "string"
              ? ((sentence as Record<string, unknown>).text as string).length
              : null,
          ),
          unknownSources: sentences.reduce((count: number, sentence: unknown) => {
            const ids =
              sentence && typeof sentence === "object"
                ? (sentence as Record<string, unknown>).sourceIds
                : null;
            return (
              count +
              (Array.isArray(ids)
                ? ids.filter((id: unknown) => typeof id !== "string" || !sourceIds.has(id)).length
                : 1)
            );
          }, 0),
        };
      }),
      hookLengths: Array.isArray(candidate.conversationHooks)
        ? candidate.conversationHooks.map((hook: unknown) =>
            typeof hook === "string" ? hook.length : null,
          )
        : null,
      contactPattern:
        /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?82[- .]?)?0?1[016789][-. ]?\d{3,4}[-. ]?\d{4}|https?:\/\/\S+/i.test(
          JSON.stringify(value),
        ),
    }),
  );
}

function publicStory(raw: Record<string, unknown>) {
  return {
    version: 3,
    headline: (raw.headline as string).trim(),
    summary: (raw.summary as string).trim(),
    sections: (raw.sections as { id: string; sentences: { text: string }[] }[]).map((s) => ({
      id: s.id,
      questionId: `${s.id}_v1`,
      questionVersion: 1,
      question: QUESTIONS[s.id],
      answer: s.sentences.map((sentence) => sentence.text.trim()).join(" "),
    })),
    conversationHooks: (raw.conversationHooks as string[]).slice(0, 2),
    publishedRevision: 0,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ status: "error", code: "invalid_request" }, 405);
  const auth = req.headers.get("Authorization");
  if (!auth) return json({ status: "error", code: "auth_required" }, 401);
  const caller = createClient(URL, ANON, { global: { headers: { Authorization: auth } } });
  const {
    data: { user },
    error,
  } = await caller.auth.getUser();
  if (error || !user) return json({ status: "error", code: "auth_required" }, 401);
  if (!API_KEY || !SERVICE) return json({ status: "error", code: "config_error" }, 503);
  let input: Input;
  try {
    input = await req.json();
  } catch {
    return json({ status: "error", code: "invalid_request" }, 400);
  }
  if (!input || !["analyze", "compose"].includes(input.mode))
    return json({ status: "error", code: "invalid_request" }, 400);
  if (input.transferVersion !== "openai-2026-12-17")
    return json({ status: "error", code: "consent_required" }, 403);
  const material = sources(input);
  if (!material.length || JSON.stringify(input).length > 16000)
    return json({ status: "needs_input", questionIds: ["daily_life"] }, 422);
  const publicSources = profileWritingSources(material, input.episode);
  const publicIds = new Set(publicSources.map((s) => s.id));
  if (input.mode === "compose" && !publicSources.length)
    return json({ status: "needs_input", questionIds: ["daily_life"] }, 422);
  // Short follow-ups depend on both a reconstructed question and its answer.
  // Choose once from approved sources. Use the same model for the hash and both reviews.
  const verifierModel =
    VERIFIER_OVERRIDE ||
    (input.mode === "compose" && publicSources.some((s) => s.id.startsWith("followup:scene_"))
      ? PROFILE_WRITER_MODEL
      : DEFAULT_TEXT_MODEL);
  const ids = new Set(material.map((source) => source.id));
  const hash = await sourceHash({
    material: input.mode === "compose" ? publicSources : material,
    version: VERSION,
    models: { analysis: ANALYSIS_MODEL, editor: EDITOR_MODEL, verifier: verifierModel },
    mode: input.mode,
  });
  const requestId = crypto.randomUUID();
  const db = createClient(URL, SERVICE);
  if (input.mode === "compose") {
    const { data: cached } = await db
      .from("profile_generation_versions")
      .select("candidate,ai_run_id,analysis")
      .eq("user_id", user.id)
      .eq("source_hash", hash)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (cached?.ai_run_id && validStory(cached.candidate, publicIds)) {
      return json({
        status: "success",
        story: publicStory(cached.candidate),
        privateCoach: checkedProfileAdvice(
          cached.analysis?.privateCoach,
          cached.candidate,
          verifiedDiscovery(cached.analysis?.discovery, publicSources, cached.candidate),
          cached.analysis?.coachReviewed === true,
        ),
        runId: cached.ai_run_id,
        requestId,
        cached: true,
        meta: { usageByModel: {}, providerCalls: 0 },
      });
    }
  }
  const feature = input.mode === "analyze" ? "profile_followup" : "profile_copy";
  const model = input.mode === "analyze" ? ANALYSIS_MODEL : `${EDITOR_MODEL}+${verifierModel}`;
  const { data: reservation, error: reserveError } = await db.rpc("reserve_ai_run", {
    p_user: user.id,
    p_feature: feature,
    p_source_hash: hash,
    p_request_id: requestId,
    p_prompt_version: VERSION,
    p_model: model,
  });
  if (reserveError) return json({ status: "error", code: "tracking_unavailable", requestId }, 503);
  if (!reservation?.reserved)
    return json(
      { status: "error", code: reservation?.reason || "busy", requestId },
      reservation?.reason === "daily_limit" ? 429 : 409,
    );
  const started = Date.now();
  let providerCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const usageByModel: ModelUsage = {};
  const finish = async (status: string) =>
    db.rpc("finish_ai_run", {
      p_request_id: requestId,
      p_status: status,
      p_latency_ms: Date.now() - started,
      p_input_tokens: inputTokens || null,
      p_output_tokens: outputTokens || null,
    });
  const call = async (
    m: string,
    system: string,
    body: unknown,
    schema: unknown,
    timeout: number,
  ) => {
    const result = await ask(m, system, body, schema, timeout, db);
    providerCalls++;
    inputTokens += result.usage?.input_tokens ?? 0;
    outputTokens += result.usage?.output_tokens ?? 0;
    addUsage(usageByModel, m, result.usage);
    // The wire name separates coaching from a ghostwritten reply. Keep the
    // existing owner-only storage and client contract unchanged.
    if (schema === teamSchema && result.value?.coach) {
      const { anchor, opener, adviceToAuthor } = result.value.coach;
      result.value = { ...result.value, coach: { anchor, opener, reply: adviceToAuthor } };
    }
    return result.value;
  };
  try {
    if (input.mode === "analyze") {
      const analysis = await call(
        ANALYSIS_MODEL,
        `당신은 애프터의 인터뷰 정리자입니다. ${PROFILE_SOURCE_CONTEXT}
주관식·추가 답변에 직접 적은 구체적인 장면·행동을 선택 칩보다 우선하세요. 칩은 보조 단서입니다.
칩과 직접 쓴 답변이 같은 뜻이면 한 번만 자연스럽게 적고 별개 사실로 반복하지 마세요. 직접 적은 장면이 부족하면 칩의 선택 내용만 기록하고, 칩에서 상황·경험·이유·빈도를 확장하지 마세요.
facts는 20개 이내로, 먼저 각 주관식 답변의 핵심을 그 답변의 sourceId 하나와 함께 160자 이내 1인칭 해요체로 정리하세요. 같은 답변 속 부정과 바람, 현재와 미래, 첫 만남과 그다음을 한 덩어리로 보존하세요. 다른 출처의 문장을 합치지 마세요.
원문에 없는 성격·감정·이유·빈도·경험을 추측하지 마세요. MBTI·성별·직업으로 성격을 추측하지 마세요. 모순은 흡연·음주 선택과 답이 충돌할 때만 중립적으로 적으세요. 빈말·무응답은 사실에서 빼세요. 구체적인 장면이 하나라도 있으면 followupIds는 비우세요. 단답뿐이면 상대가 먼저 말을 걸 만한 작은 디테일 하나를 얻을 수 있도록 이미 나온 소재와 연결된 선택 질문 하나만 고르세요. 산책은 walk, 영화·드라마는 series, 대화는 conversation, 음식은 food, 음악은 music, 쉬는 날은 weekend입니다. 관련 없거나 부정한 소재, 이미 답한 질문은 빼세요.`,
        { sources: material, smoking: input.smoking, drinking: input.drinking },
        analysisSchema,
        15000,
      );
      if (
        !validFacts(analysis.facts, ids) ||
        !Array.isArray(analysis.contradictions) ||
        analysis.contradictions.some((item: unknown) => typeof item !== "string") ||
        !Array.isArray(analysis.followupIds) ||
        analysis.followupIds.length > 2 ||
        analysis.followupIds.some((id: unknown) => typeof id !== "string")
      ) {
        await finish("invalid");
        return json({ status: "error", code: "invalid_output", requestId }, 502);
      }
      // A bad optional question must not discard valid facts or trigger a
      // second billed analysis. Only show a known, unanswered prompt.
      analysis.followupIds = analysis.followupIds
        .filter(
          (id: unknown) =>
            typeof id === "string" &&
            QUESTION_IDS.includes(id as (typeof QUESTION_IDS)[number]) &&
            !ids.has(`followup:${id}`),
        )
        .slice(0, 1);
      analysis.summary = profileUnderstanding(material, analysis.facts);
      await finish("success");
      return json({
        status: "success",
        analysis,
        sourceHash: hash,
        requestId,
        meta: { usageByModel },
      });
    }
    type Draft = Parameters<typeof needsProfileReview>[0];
    type Team = { discovery?: unknown; coach?: unknown };
    const adviceFor = (candidate: Draft, team: Team, withReview: boolean) => {
      const pick = verifiedDiscovery(team.discovery, publicSources, candidate);
      return { pick, coach: checkedProfileAdvice(team.coach, candidate, pick, withReview) };
    };
    const review = async (candidate: Draft, advice: ReturnType<typeof adviceFor>) => {
      const result = await call(
        verifierModel,
        PROFILE_VERIFIER_VOICE,
        { sources: publicSources, draft: candidate, ...(advice.coach && { coach: advice.coach }) },
        verificationSchema,
        15000,
      );
      const verdict = profileReview(
        result,
        publicSources,
        candidate.sections,
        candidate.headline,
        candidate.summary,
      );
      if (!verdict) throw new ProviderError("invalid_output", 502, "invalid_review", "");
      // A bad private tip never fails a sound public profile or buys a retry.
      const findings = verdict.findings.filter((f) => !advice.coach || f.sectionId !== "coach");
      if (findings.length !== verdict.findings.length) advice.coach = null;
      return { pass: findings.length === 0, findings };
    };
    const team = await call(
      EDITOR_MODEL,
      PROFILE_EDITOR_VOICE,
      { sources: publicSources },
      teamSchema,
      25000,
    );
    let draft = team?.story;
    if (Array.isArray(draft?.conversationHooks)) {
      draft.conversationHooks = draft.conversationHooks.slice(0, 2);
    }
    if (!validStory(draft, publicIds)) {
      logInvalidStory("initial", draft, publicIds, requestId);
      await finish("invalid");
      return json({ status: "error", code: "invalid_output", requestId }, 502);
    }
    const discovery = verifiedDiscovery(team.discovery, publicSources, draft);
    const local = profileReview(
      { findings: [] },
      publicSources,
      draft.sections,
      draft.headline,
      draft.summary,
    )!;
    // Review ambiguous material independently. A directly verifiable draft
    // needs no extra paid review, and a failed repair never triggers another.
    const independent = needsProfileReview(draft, publicSources, discovery);
    let advice = adviceFor(draft, team, independent);
    let verification = independent ? await review(draft, advice) : local;
    const repaired = !verification.pass;
    if (repaired) {
      const corrected = await call(
        EDITOR_MODEL,
        PROFILE_REPAIR_VOICE,
        { sources: publicSources, draft, findings: verification.findings },
        teamSchema,
        25000,
      );
      const revision = corrected?.story;
      if (Array.isArray(revision?.conversationHooks)) {
        revision.conversationHooks = revision.conversationHooks.slice(0, 2);
      }
      if (!validStory(revision, publicIds)) {
        await finish("invalid");
        return json({ status: "error", code: "invalid_output", requestId }, 502);
      }
      draft = applyProfileRepair(draft, revision, verification.findings);
      draft = prepareProfileRecheck(draft, publicSources, verification.findings);
      if (!validStory(draft, publicIds)) {
        logInvalidStory("repair", draft, publicIds, requestId);
        await finish("invalid");
        return json({ status: "error", code: "invalid_output", requestId }, 502);
      }
      // Keep an already good tip when its evidence survived selective repair.
      // The final, combined pair gets reviewed together in either case.
      const retained = adviceFor(draft, { discovery: advice.pick, coach: advice.coach }, true);
      advice = retained.coach ? retained : adviceFor(draft, corrected, true);
      verification = await review(draft, advice);
      if (!verification.pass) {
        await finish("invalid");
        return json({ status: "error", code: "grounding_failed", requestId }, 502);
      }
    }
    draft.sections = trimExtraQuestions(draft.sections, publicSources);
    const story = publicStory(draft);
    const coachReviewed = independent || repaired;
    const { pick, coach: privateCoach } = adviceFor(
      draft,
      { discovery: advice.pick, coach: advice.coach },
      coachReviewed,
    );
    if (
      story.sections.some((section) => section.answer.length < 5) ||
      story.conversationHooks.some((hook: string) => typeof hook !== "string" || hook.length > 100)
    ) {
      await finish("invalid");
      return json({ status: "error", code: "invalid_output", requestId }, 502);
    }
    const { error: versionError } = await db.from("profile_generation_versions").insert({
      user_id: user.id,
      ai_run_id: reservation.run_id,
      source_hash: hash,
      prompt_version: VERSION,
      model: independent || repaired ? model : EDITOR_MODEL,
      analysis: {
        publicSourceIds: [...publicIds],
        usageByModel,
        providerCalls,
        coachReviewed,
        discovery: pick,
        privateCoach,
      },
      candidate: draft,
      verification: { ...verification, independent: independent || repaired, repaired },
    });
    if (versionError) {
      await finish("error");
      return json({ status: "error", code: "tracking_unavailable", requestId }, 503);
    }
    await finish("success");
    return json({
      status: "success",
      story,
      privateCoach,
      runId: reservation.run_id,
      requestId,
      meta: { usageByModel, providerCalls, repaired },
    });
  } catch (caught) {
    await finish(
      caught instanceof ProviderError && caught.code === "refused" ? "refused" : "error",
    );
    const failure =
      caught instanceof ProviderError
        ? caught
        : new ProviderError(
            caught instanceof DOMException && caught.name === "TimeoutError"
              ? "provider_unavailable"
              : "provider_unavailable",
            0,
            caught instanceof Error ? caught.name : "unknown",
            "",
          );
    console.error(
      JSON.stringify({
        event: "profile_v3_error",
        stage: input.mode,
        code: failure.code,
        providerStatus: failure.status,
        providerType: failure.providerType,
        providerRequestId: failure.providerRequestId,
        requestId,
        latencyMs: Date.now() - started,
      }),
    );
    return json(
      {
        status: "error",
        code: failure.code,
        retryable: ["provider_unavailable", "rate_limited"].includes(failure.code),
        requestId,
      },
      failure.code === "rate_limited" ? 429 : failure.code === "config_error" ? 503 : 502,
    );
  }
});
