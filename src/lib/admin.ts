import { supabase } from "@/lib/supabase";
import type { Database } from "@/lib/database.types";
import { track } from "@/lib/api";
import type { IntroReasonOrigin } from "@/lib/introReasonAuthor";
import { paymentModeCache } from "./sharedConfigCache";

/**
 * 운영자 전용 호출.
 *
 * **권한은 여기서 판정하지 않는다.** 모든 함수가 서버에서 is_admin() 을 통과해야
 * 실행되고, 통과하지 못하면 42501 로 튕긴다. 클라이언트의 역할 확인은 화면을
 * 감추는 것이지 보안이 아니다 — 이 앱은 PostgREST 를 직접 부르는 구조라 프론트
 * 가드는 우회된다.
 */

export type ReportState = Database["public"]["Enums"]["report_state"];
export type Gender = Database["public"]["Enums"]["gender"];
export type AccountState = Database["public"]["Enums"]["account_state"];
export type AdminReport = Database["public"]["Functions"]["admin_reports"]["Returns"][number];
export type AdminMember = Database["public"]["Functions"]["admin_members"]["Returns"][number];
export type AdminMeeting = Database["public"]["Functions"]["admin_meetings"]["Returns"][number] & {
  proposed_slots: string[] | null;
  response_due_at: string | null;
};

export type SupportItem =
  Database["public"]["Functions"]["admin_support_requests"]["Returns"][number] & {
    meeting_id?: string | null;
  };
export type SupportCursor = { created_at: string; id: string };
export type SupportPage = {
  items: SupportItem[];
  total: number;
  next_cursor: SupportCursor | null;
  as_of: string;
};

export async function fetchSupportPage(
  status: "open" | "answered",
  cursor: SupportCursor | null = null,
): Promise<SupportPage> {
  const { data, error } = await supabase.rpc("admin_support_page", {
    p_status: status,
    p_before: cursor?.created_at ?? undefined,
    p_before_id: cursor?.id ?? undefined,
    p_limit: 30,
  });
  if (error) throw error;
  const page = data as unknown as SupportPage;
  if (!page || !Array.isArray(page.items) || typeof page.total !== "number") {
    throw new Error("문의 목록 응답이 올바르지 않습니다.");
  }
  return page;
}

export async function fetchOpenSupportCount(): Promise<number> {
  const { data, error } = await supabase.rpc("admin_support_page", {
    p_status: "open",
    p_limit: 1,
  });
  if (error) throw error;
  const total = (data as { total?: unknown } | null)?.total;
  if (typeof total !== "number") throw new Error("문의 건수를 확인할 수 없습니다.");
  return total;
}

/** 만남 목록 필터. 서버가 같은 문자열을 검증하니 여기서 벗어나면 22023 이다. */
export type MeetingFilter = "active" | "confirmed" | "completed" | "cancelled";

/*
  회원 상세는 jsonb 한 덩이로 온다. 생성된 타입은 Json 이라 그대로는 못 쓴다 —
  화면이 기대하는 모양을 여기 한 곳에 적어 둔다.

  profile 은 **Row 전체가 아니다.** s23 에서 서버를 허용 목록으로 바꿨으므로
  (민감 컬럼이 새 컬럼으로 추가돼도 안 나가게), 여기서도 나가는 것만 적는다.
  Row 를 그대로 쓰면 실제로는 오지 않는 필드를 타입이 있다고 말한다.
*/
type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

export type AdminMemberDetail = {
  profile: Pick<
    ProfileRow,
    | "id"
    | "gender"
    | "hub_id"
    | "email_verified_at"
    | "account_state"
    | "banned_reason"
    | "name"
    | "birth"
    | "job"
    | "photo_url"
    | "mbti"
    | "smoking"
    | "drinking"
    | "headline"
    | "interests"
    | "match_tags"
    | "topics"
    | "onboarding_step"
    | "created_at"
    | "intro"
    | "profile_story"
    | "details"
    | "terms_agreed_at"
    | "privacy_agreed_at"
    | "agreed_policy_version"
    | "paused_at"
    | "role"
    | "photo_state"
    | "photo_reviewed_at"
    | "photo_reject_reason"
  >;
  preferences?: {
    version?: number;
    choices?: Record<string, string[]>;
    choiceCustom?: Record<string, string>;
  };
  tickets: {
    id: string;
    kind: string;
    state: Database["public"]["Enums"]["ticket_state"];
    price_krw: number;
    expires_at: string;
    issued_at: string;
    used_at: string | null;
    refunded_at: string | null;
  }[];
  meetings: {
    id: string;
    counterpart: string | null;
    counterpart_id: string;
    role: "male" | "female";
    scheduled_at: string | null;
    place_name: string | null;
    confirmed_at: string | null;
    completed_at: string | null;
    cancelled_at: string | null;
    cancel_reason: string | null;
    created_at: string;
  }[];
  reports_against: {
    id: string;
    kind: Database["public"]["Enums"]["report_kind"];
    state: ReportState;
    detail: string;
    created_at: string;
    reporter_name: string | null;
  }[];
  reports_filed: {
    id: string;
    kind: Database["public"]["Enums"]["report_kind"];
    state: ReportState;
    detail: string;
    created_at: string;
    accused_name: string | null;
  }[];
  admin_actions: {
    kind: string;
    note: string;
    created_at: string;
    actor_name: string | null;
  }[];
};

export type AdminDashboard = {
  /** 지금 티켓을 무엇이 발급하는가 — false 면 베타(운영자 승인)다. */
  payments_enabled: boolean;
  members: { female: number; male: number; paused: number; banned: number };
  flow: {
    open_intros: number;
    active_meetings: number;
    confirmed: number;
    completed: number;
    queued_cards: number;
  };
  backlog: {
    pending_reports: number;
    pending_no_shows: number;
    /** 검수 대기 사진 수 = 지금 아무에게도 보이지 않는 회원 수 */
    pending_photos: number;
    /** 발급을 기다리는 주문. 결제를 켜면 토스가 처리하므로 0 에 머문다(s27). */
    pending_orders: number;
    /** 양측 자격이 유효하고 아직 어느 큐에도 들어가지 않은 호감 */
    unmatched_likes: number;
    /** 큐에 없지만 한쪽의 자격이 없어 지금 큐레이션할 수 없는 호감 */
    blocked_likes: number;
    /** 큐가 비어 지금 아무것도 못 받는 소개 가능 남성 */
    starved_males: number;
    oldest_like_hours: number | null;
  };
  quality: {
    intros_total: number;
    intros_passed: number;
    intros_used: number;
    /** 큐레이션 노동이 회수되는 비율의 분모·분자 (문서 §5 단위 경제) */
    cards_delivered: number;
    cards_opened: number;
    cards_expired: number;
  };
};

export type AdminOperationalHealth = {
  no_show: { pending: number; overdue: number; oldest_hours: number | null };
  scheduling: { awaiting_confirmation: number; stale_confirmation: number };
  notifications: AdminNotificationHealth;
  ai: {
    runs_24h: number;
    failures_24h: number;
    profile_runs_24h: number;
    brief_runs_24h: number;
    p95_latency_ms: number | null;
  };
};

type WaitDistribution = {
  sample: number;
  p50_hours: number | null;
  p90_hours: number | null;
};

export type AdminMarketplaceHealth = {
  pool: {
    eligible_female: number;
    eligible_male: number;
    males_never_shown: number;
    males_without_like: number;
  };
  male_first_exposure: WaitDistribution;
  male_first_like: WaitDistribution;
  female_like_to_queue: WaitDistribution;
  female_like_to_open: WaitDistribution;
};

export type AdminNotificationHealth = {
  as_of: string;
  last_worker_at: string | null;
  last_worker_duration_ms: number | null;
  worker_stale: boolean;
  pending: number;
  failed: number;
  unknown: number;
  unavailable_24h: number;
  submitted_24h: number;
  legacy_unverified: number;
  in_app_available_24h: number;
  in_app_read_24h: number;
  oldest_pending_minutes: number | null;
  failed_rows: NotificationAttentionRow[];
  unknown_rows: NotificationAttentionRow[];
};

type NotificationAttentionRow = {
  id: string;
  user_id: string;
  user_name: string | null;
  kind: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
};

export type AdminSystemOverview = {
  notifications: AdminNotificationHealth;
  jobs: {
    jobname: string;
    schedule: string | null;
    active: boolean;
    rule_mode?: "off" | "observe" | "approval" | "auto" | null;
    rule_paused?: boolean | null;
    last_status: string | null;
    last_started_at: string | null;
    last_finished_at: string | null;
    last_message: string | null;
  }[];
  ai: {
    id: number;
    user_id: string | null;
    user_name: string | null;
    feature: string;
    prompt_version: string;
    model: string;
    status: string;
    latency_ms: number | null;
    input_tokens: number | null;
    output_tokens: number | null;
    created_at: string;
  }[];
  activity: {
    id: string;
    actor_name: string | null;
    kind: string;
    target_user: string | null;
    target_name: string | null;
    target_ref: string | null;
    note: string;
    created_at: string;
  }[];
};

/** 내가 운영자인가. 화면 분기용 — 최종 판정은 항상 서버다. */
export async function amIAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_admin");
  if (error) throw error;
  return Boolean(data);
}

export async function fetchDashboard(): Promise<AdminDashboard> {
  const { data, error } = await supabase.rpc("admin_dashboard");
  if (error) throw error;
  return data as unknown as AdminDashboard;
}

export async function fetchOperationalHealth(): Promise<AdminOperationalHealth> {
  const { data, error } = await supabase.rpc("admin_operational_health");
  if (error) throw error;
  return data as unknown as AdminOperationalHealth;
}

export async function fetchMarketplaceHealth(): Promise<AdminMarketplaceHealth> {
  const { data, error } = await supabase.rpc("admin_marketplace_health");
  if (error) throw error;
  return data as unknown as AdminMarketplaceHealth;
}

export type AdminVisitCounts = {
  from: string;
  sources: { source: string; landing: number; signup: number; joined: number }[];
};

export async function fetchVisitCounts(): Promise<AdminVisitCounts> {
  const { data, error } = await supabase.rpc("admin_visit_counts");
  if (error) throw error;
  return data as unknown as AdminVisitCounts;
}

export async function fetchSystemOverview(): Promise<AdminSystemOverview> {
  const { data, error } = await supabase.rpc("admin_system_overview");
  if (error) throw error;
  return data as unknown as AdminSystemOverview;
}

export type AdminAiQuality = {
  as_of: string;
  period_days: number;
  runs: number;
  reserved: number;
  success: number;
  failed: number;
  accepted: number;
  edited: number;
  discarded: number;
};

export async function fetchAiQuality(): Promise<AdminAiQuality> {
  const { data, error } = await supabase.rpc("admin_ai_quality_v2");
  if (error) throw error;
  return data as unknown as AdminAiQuality;
}

export async function fetchNotificationHealth(): Promise<AdminNotificationHealth> {
  const { data, error } = await supabase.rpc("admin_notification_health");
  if (error) throw error;
  if (
    !data ||
    typeof data !== "object" ||
    !Array.isArray((data as Record<string, unknown>).failed_rows)
  ) {
    throw new Error("알림 전달 상태를 확인할 수 없습니다.");
  }
  return data as unknown as AdminNotificationHealth;
}

export async function retryNotifications(ids: string[], note: string): Promise<number> {
  const { data, error } = await supabase.rpc("admin_retry_notifications", {
    p_ids: ids,
    p_note: note,
  });
  if (error) throw error;
  return data ?? 0;
}

export async function fetchReports(state?: ReportState): Promise<AdminReport[]> {
  const { data, error } = await supabase.rpc("admin_reports", {
    p_state: state ?? undefined,
  });
  if (error) throw error;
  return data ?? [];
}

// ─────────────────── 회원 ───────────────────

export type MemberFilters = {
  gender?: Gender;
  state?: AccountState;
  hub?: string;
  /** true = 쉬는 중만, false = 활동 중만, undefined = 전체 */
  paused?: boolean;
  query?: string;
};

export async function fetchMembers(
  f: MemberFilters = {},
  cursor?: Pick<AdminMember, "id" | "created_at">,
): Promise<AdminMember[]> {
  const { data, error } = await supabase.rpc("admin_members", {
    p_before: cursor?.created_at,
    p_before_id: cursor?.id,
    p_gender: f.gender ?? undefined,
    p_state: f.state ?? undefined,
    p_hub: f.hub ?? undefined,
    p_paused: f.paused ?? undefined,
    p_query: f.query?.trim() ? f.query.trim() : undefined,
  });
  if (error) throw error;
  return data ?? [];
}

export async function fetchMemberDetail(userId: string): Promise<AdminMemberDetail> {
  const [{ data, error }, story, preferences] = await Promise.all([
    supabase.rpc("admin_member_detail", { p_user: userId }),
    fetchAdminProfileStory(userId),
    supabase.rpc("admin_profile_preferences", { p_user: userId }),
  ]);
  if (error) throw error;
  if (preferences.error) throw preferences.error;
  const detail = data as unknown as AdminMemberDetail;
  return {
    ...detail,
    profile: { ...detail.profile, profile_story: story },
    preferences: preferences.data as AdminMemberDetail["preferences"],
  };
}

export async function fetchAdminProfileStory(userId: string) {
  const { data, error } = await supabase.rpc("admin_profile_story", { p_user: userId });
  if (error) throw error;
  return data;
}

/**
 * 정지·해제. 정지하면 서버가 진행 중 만남을 끊고, 티켓 주인이 위반자가 아니면
 * 환불까지 한다 — 화면에서 따로 부를 것이 없다.
 */
export async function setAccountState(
  userId: string,
  state: AccountState,
  note: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_set_account_state", {
    p_user: userId,
    p_state: state,
    p_note: note,
  });
  if (error) throw error;
}

/** 회원의 만남 지역(대표 지역 포함). 운영자만 읽는다. */
export async function fetchMemberMeetingAreas(userId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc("admin_member_meeting_areas", { p_member: userId });
  if (error) throw error;
  return data ?? [];
}

/** 회원은 연 권역만 고를 수 있다. 운영자는 사유를 남기고 전국 목록에서 바꾼다. */
export async function setMemberMeetingAreas(
  userId: string,
  primary: string,
  areas: string[],
  note: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_set_member_meeting_areas", {
    p_member: userId,
    p_primary: primary,
    p_areas: areas,
    p_note: note,
  });
  if (error) throw error;
}

// ─────────────────── 큐레이션 ───────────────────

export type CurationTarget =
  Database["public"]["Functions"]["admin_curation_targets"]["Returns"][number];
export type LikePoolItem = Database["public"]["Functions"]["admin_like_pool"]["Returns"][number];

/**
 * 큐레이터 보조 브리프. 자동 소개·점수·순위와 분리한다.
 *
 * Edge Function이 현재 호감 관계를 다시 확인하고, 이름·나이·사진·회사 이메일은
 * 보내지 않은 채 공개 프로필 재료만 요약한다.
 */
export type PairBrief = {
  recommendation: {
    text: string;
    evidence: { person: "a" | "b"; sourceField: string; quote: string }[];
  } | null;
  commonGround: {
    insight: string;
    evidence: {
      person: "a" | "b";
      sourceField: string;
      quote: string;
    }[];
  }[];
  conversationStarters: string[];
  considerations: string[];
  meta?: {
    model: string;
    promptVersion: string;
    inputTokens: number;
    outputTokens: number;
    runId?: number;
    sourceHash: string;
    cached: boolean;
    draftRunId: number;
  };
};

type MemberCounts = {
  total: number;
  completed: number;
  phone: number;
  photos: number;
  pending: number;
  eligible: number;
  sufficient: number;
};
export type MatchingFunnel = {
  population: Record<Gender, MemberCounts>;
  seen: number;
  likes: number;
  eligibility: number;
  area: number;
  exclusion: number;
  known: number;
  pool: number;
  carrier_required: boolean;
};
export type HaruBatchStatus = {
  funnel?: MatchingFunnel;
  comparison?: {
    next: number;
    manual: number;
    held: number;
    reasons: Record<string, number>;
  } | null;
  mode: "off" | "shadow" | "live";
  last_run: string | null;
  reviewed: number | null;
  ready: number | null;
  delivered: number | null;
};

export async function fetchHaruBatchStatus(): Promise<HaruBatchStatus> {
  const { data, error } = await supabase.rpc("admin_haru_batch_status");
  if (error || !data) throw error ?? new Error("추천 집계를 불러오지 못했습니다.");
  return data as unknown as HaruBatchStatus;
}

export type CurationRecommendations = {
  automatic?: HaruBatchStatus & {
    decision:
      | "ready"
      | "goal"
      | "schedule"
      | "busy"
      | "evidence"
      | "review"
      | "previous"
      | "empty"
      | "ineligible";
    has_automatic_card: boolean;
  };
  as_of: string;
  batch: { last_success_at: string; pair_count: number } | null;
  items: {
    female_id: string;
    shadow_pick?: boolean;
    shadow_extra?: "next" | "one_axis" | "interest" | null;
    score: number;
    preference_dimensions: number;
    shared_interests: number;
    schedule_overlap: number | null;
    liked_at: string;
    computed_at: string;
  }[];
};

export async function fetchCurationRecommendations(
  maleId: string,
): Promise<CurationRecommendations> {
  const { data, error } = await supabase.rpc("admin_curation_recommendations", { p_male: maleId });
  if (error) throw error;
  return data as unknown as CurationRecommendations;
}

export async function approvePairReason(
  maleId: string,
  femaleId: string,
  sourceHash: string,
  runId: number,
): Promise<void> {
  const { error } = await supabase.rpc("admin_apply_pair_reason", {
    p_male: maleId,
    p_female: femaleId,
    p_source_hash: sourceHash,
    p_run_id: runId,
  });
  if (error) throw error;
}

export async function composePairBrief(maleId: string, femaleId: string): Promise<PairBrief> {
  const startedAt = performance.now();
  const { data, error } = await supabase.functions.invoke<PairBrief>("compose-pair-brief", {
    body: { maleId, femaleId },
  });
  if (error || !data?.conversationStarters?.length)
    throw error ?? new Error("브리프를 만들지 못했습니다.");

  void track("pair_brief_generated", {
    duration_ms: Math.round(performance.now() - startedAt),
    model: data.meta?.model ?? "unknown",
    prompt_version: data.meta?.promptVersion ?? "unknown",
    input_tokens: data.meta?.inputTokens ?? null,
    output_tokens: data.meta?.outputTokens ?? null,
  });
  return data;
}

/** 작업 대상(남성) 목록. 큐가 빈 사람부터, 그중 오래 기다린 순. */
export async function fetchCurationTargets(): Promise<CurationTarget[]> {
  const { data, error } = await supabase.rpc("admin_curation_targets");
  if (error) throw error;
  return data ?? [];
}

/** 이 남성을 좋다고 한, 아직 큐에 없는 여성들. */
export async function fetchLikePool(maleId: string): Promise<LikePoolItem[]> {
  const { data, error } = await supabase.rpc("admin_like_pool", { p_male: maleId });
  if (error) throw error;
  return data ?? [];
}

/**
 * 현재 큐. **RPC 로 읽는다** — PostgREST 임베드로 profiles 를 조인하면 그쪽 RLS 에
 * 막혀 이름이 null 로 온다(실제로 그렇게 짰다가 "(이름 없음)" 이 떴다).
 */
export type QueueCard = Database["public"]["Functions"]["admin_queue"]["Returns"][number];

export async function fetchQueue(maleId: string): Promise<QueueCard[]> {
  const { data, error } = await supabase.rpc("admin_queue", { p_male: maleId });
  if (error) throw error;
  return data ?? [];
}

/**
 * 큐를 순서째 덮어쓴다. 부분 수정이 아니다 — 화면에서 순서를 마음껏 바꾸고
 * 한 번에 저장한다. 서버가 호감 풀 밖의 사람을 거절하므로 불변식은 안전하다.
 */
export async function setQueue(maleId: string, femaleIds: string[], note: string): Promise<number> {
  const { data, error } = await supabase.rpc("admin_set_queue", {
    p_male: maleId,
    p_female_ids: femaleIds,
    p_note: note,
  });
  if (error) throw error;
  return data ?? 0;
}

// ─────────────────── 소개 이유 ───────────────────

/** ready: 회원에게 보임. stale: 쓴 뒤 공개 글이 바뀌어 숨김. missing: 아직 쓰지 않음. */
export type PairReasonStatus = "ready" | "stale" | "missing";
export type PairReasonItem = {
  male_id: string;
  female_id: string;
  male_name: string | null;
  female_name: string | null;
  liked: boolean;
  status: PairReasonStatus;
  reason: string | null;
  origin: IntroReasonOrigin | null;
};
export type PairReasonList = {
  ready: number;
  stale: number;
  missing: number;
  items: PairReasonItem[];
};
export type PairReasonPerson = {
  id: string;
  name: string | null;
  age: number | null;
  job: string | null;
  mbti: string | null;
  smoking: string | null;
  drinking: string | null;
  headline: string | null;
  summary: string | null;
  signals: unknown;
  interests: string[] | null;
  topics: string[] | null;
  /** 에피 인터뷰로 만든 프로필인지. 예전 방식이면 비교할 원래 답이 없다. */
  interviewed: boolean;
  sections: { id: string; question: string; answer: string }[];
  /** 회원이 공개하기로 고른 원래 답만 온다. */
  answers: { id: string; text: string; verified: boolean }[];
};
export type PairReasonDetail = {
  /** 운영자가 읽은 글의 지문. 저장할 때 돌려보내 그사이 바뀐 글을 걸러낸다. */
  source: string;
  reason: string | null;
  origin: IntroReasonOrigin | null;
  male_changed: boolean;
  female_changed: boolean;
  opened: boolean;
  male: PairReasonPerson;
  female: PairReasonPerson;
};

/** 아직 열지 않은 쌍. limit 0 이면 건수만 온다. */
export async function fetchPairReasons(member?: string, limit = 500): Promise<PairReasonList> {
  const { data, error } = await supabase.rpc("admin_pair_reasons", {
    p_member: member,
    p_limit: limit,
  });
  if (error) throw error;
  return data as unknown as PairReasonList;
}

export async function fetchPairReasonDetail(
  maleId: string,
  femaleId: string,
): Promise<PairReasonDetail> {
  const { data, error } = await supabase.rpc("admin_pair_reason_detail", {
    p_male: maleId,
    p_female: femaleId,
  });
  if (error) throw error;
  return data as unknown as PairReasonDetail;
}

export async function fetchPairReasonProgress(
  members: string[],
): Promise<Map<string, { ready: number; total: number }>> {
  const { data, error } = await supabase.rpc("admin_pair_reason_progress", { p_members: members });
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.member_id, row]));
}

/** 빈 문장이면 지운다. 같은 문장을 다시 저장하면 바뀐 글을 확인했다는 뜻이다. */
export async function savePairReason(
  maleId: string,
  femaleId: string,
  reason: string,
  source: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_save_pair_reason", {
    p_male: maleId,
    p_female: femaleId,
    p_reason: reason,
    p_source: source,
  });
  if (error) throw error;
}

// ─────────────────── 큐레이터 지표 ───────────────────

export type CuratorStats =
  Database["public"]["Functions"]["admin_curator_stats"]["Returns"][number];

/**
 * 큐레이터별 퍼널. **비율은 서버가 계산하지 않는다** — 분자·분모를 그대로 받아
 * 화면이 나눈다. 40% 만 오면 그게 2/5 인지 40/100 인지 알 수 없고, 운영자는
 * 1/1 을 100% 로 읽는다.
 */
export async function fetchCuratorStats(since?: Date): Promise<CuratorStats[]> {
  const { data, error } = await supabase.rpc("admin_curator_stats", {
    p_since: since ? since.toISOString() : undefined,
  });
  if (error) throw error;
  return data ?? [];
}

// ─────────────────── 사진 검수 ───────────────────

export type PhotoState = Database["public"]["Enums"]["photo_state"];
export type PhotoReviewItem =
  Database["public"]["Functions"]["admin_photo_queue"]["Returns"][number];

export async function fetchPhotoQueue(state: PhotoState = "pending"): Promise<PhotoReviewItem[]> {
  const { data, error } = await supabase.rpc("admin_photo_queue", { p_state: state });
  if (error) throw error;
  return data ?? [];
}

/**
 * 승인·반려. 반려 사유는 **사용자에게 보인다**(profiles.photo_reject_reason) —
 * 그래서 서버가 사유를 필수로 받는다.
 */
export async function reviewPhoto(userId: string, approve: boolean, note: string): Promise<void> {
  const { error } = await supabase.rpc("admin_review_photo", {
    p_user: userId,
    p_approve: approve,
    p_note: note,
  });
  if (error) throw error;
}

/** Compare and lock the exact set the reviewer saw before changing its state. */
export async function reviewPhotoSet(
  photo: PhotoReviewItem,
  approve: boolean,
  note: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_review_photo_set", {
    p_user: photo.id,
    p_expected_paths: photo.photo_paths?.length
      ? photo.photo_paths
      : photo.photo_url
        ? [photo.photo_url]
        : [],
    p_expected_state: photo.photo_state,
    p_expected_updated_at: photo.updated_at,
    p_approve: approve,
    p_note: note,
  });
  if (error) throw error;
}

/**
 * 이미 승인한 사진을 다시 내린다. 노출을 멈추고 반려 사유를 사용자에게 보여 주므로,
 * 운영자도 사유를 반드시 남긴다.
 */
export async function resetApprovedPhoto(userId: string, note: string): Promise<void> {
  const { error } = await supabase.rpc("admin_reset_photo", {
    p_user: userId,
    p_note: note,
  });
  if (error) throw error;
}

// ─────────────────── 노쇼 신고 ───────────────────

export type NoShowReport =
  Database["public"]["Functions"]["admin_no_show_reports"]["Returns"][number];

export async function fetchNoShowReports(state?: ReportState): Promise<NoShowReport[]> {
  const { data, error } = await supabase.rpc("admin_no_show_reports", {
    p_state: state ?? undefined,
  });
  if (error) throw error;
  return data ?? [];
}

/**
 * 노쇼 판정. 확정을 뒤집으면 서버가 제명을 풀지만 **보상 티켓은 회수하지
 * 않는다** — 이미 나간 것을 사후 판단으로 빼앗지 않는다.
 *
 * 기각된 건을 다시 인정으로 되돌릴 수는 없다({@link ALREADY_RESOLVED}).
 */
export async function resolveNoShow(
  reportId: string,
  upheld: boolean,
  note: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_resolve_no_show", {
    p_report_id: reportId,
    p_upheld: upheld,
    p_note: note,
  });
  if (error) throw error;
}

// ─────────────────── 만남 ───────────────────

export async function fetchMeetings(state?: MeetingFilter): Promise<AdminMeeting[]> {
  const { data, error } = await supabase.rpc("admin_meetings_v2", {
    p_state: state ?? undefined,
  });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("만남 목록을 확인할 수 없습니다.");
  return data as unknown as AdminMeeting[];
}

export async function cancelMeeting(
  meetingId: string,
  note: string,
  refund: boolean,
): Promise<void> {
  const { error } = await supabase.rpc("admin_cancel_meeting", {
    p_meeting: meetingId,
    p_note: note,
    p_refund: refund,
  });
  if (error) throw error;
}

/**
 * 이미 처리된 대상을 또 건드렸을 때 서버가 주는 코드. 운영자 둘이 같은 목록을
 * 보고 있으면 반드시 일어나는 정상적인 경합이라, 장애가 아니라 "늦었다" 로
 * 안내해야 한다. 신고 처리와 만남 취소가 같은 규약을 쓴다.
 */
export const ALREADY_RESOLVED = "PT409";

/**
 * 신고 처리. `note` 는 서버에서 필수다 — 빈 문자열이면 22023 으로 거부된다.
 * 사유 없는 강제 조작이 admin_actions 에 남지 않게 하려는 것이다.
 *
 * 이미 처리된 건이면 {@link ALREADY_RESOLVED} 코드로 튕긴다.
 */
export async function resolveReport(
  reportId: string,
  upheld: boolean,
  note: string,
  ban = false,
): Promise<void> {
  const { error } = await supabase.rpc("resolve_content_report", {
    p_report_id: reportId,
    p_upheld: upheld,
    p_note: note,
    p_ban: ban,
  });
  if (error) throw error;
}

// ─────────────────── 결제 · 주문 ───────────────────

export type AdminOrder = Database["public"]["Functions"]["admin_ticket_orders"]["Returns"][number];

export type OrderFilter = "pending" | "confirmed" | "canceling" | "canceled" | "failed";

/** 결제 전환. 사유는 서버에서 필수다 — admin_actions 에 남는다. */
export async function setPayments(on: boolean, note: string): Promise<void> {
  const { error } = await supabase.rpc("admin_set_payments", { p_on: on, p_note: note });
  if (error) throw error;
  paymentModeCache.clear();
}

export async function fetchOrders(state?: OrderFilter): Promise<AdminOrder[]> {
  const { data, error } = await supabase.rpc("admin_ticket_orders", {
    p_state: state ?? undefined,
  });
  if (error) throw error;
  return data ?? [];
}

export async function reconcileOrder(
  orderId: string,
): Promise<"fulfilled" | "canceled" | "already_settled"> {
  const { data, error } = await supabase.functions.invoke("reconcile-ticket-payment", {
    body: { orderId },
  });
  if (error) throw error;
  if (
    data?.result === "fulfilled" ||
    data?.result === "canceled" ||
    data?.result === "already_settled"
  ) {
    return data.result;
  }
  throw new Error("토스 결제 상태가 아직 확정되지 않았습니다. 잠시 후 다시 확인해 주세요.");
}

/**
 * 베타 발급. 결제가 켜져 있으면 서버가 42501 로 거부한다 — 그때 발급 주체는
 * 토스이고, 두 경로가 동시에 열리면 낸 사람과 안 낸 사람이 섞인다.
 *
 * 이미 처리된 주문이면 {@link ALREADY_RESOLVED} 로 튕긴다.
 */
export async function fulfillOrder(orderId: string, note: string): Promise<void> {
  const { error } = await supabase.rpc("admin_fulfill_order", {
    p_order_id: orderId,
    p_note: note,
  });
  if (error) throw error;
}

// ─────────────────── 약속 장소 (s51) ───────────────────

export type MeetPlaceRow = Database["public"]["Tables"]["meet_places"]["Row"];

export async function fetchMeetPlaces(): Promise<MeetPlaceRow[]> {
  const { data, error } = await supabase.rpc("admin_meet_places");
  if (error) throw error;
  return data ?? [];
}

export type MeetPlaceInput = {
  id: string | null;
  hubId: string;
  name: string;
  station: string;
  kind: string;
  address: string;
  mapUrl: string;
  note: string;
  active: boolean;
};

export async function upsertMeetPlace(p: MeetPlaceInput): Promise<MeetPlaceRow> {
  const { data, error } = await supabase.rpc("admin_upsert_meet_place", {
    p_id: p.id as string,
    p_hub_id: p.hubId,
    p_name: p.name,
    p_station: p.station,
    p_kind: p.kind,
    p_address: p.address,
    p_map_url: p.mapUrl,
    p_note: p.note,
    p_active: p.active,
  });
  if (error) throw error;
  return data;
}

// ─────────────────── 운영 작업함 (s62) ───────────────────

export type OpsCase = Database["public"]["Tables"]["ops_cases"]["Row"];
export type OpsCaseItem = Pick<
  OpsCase,
  | "id"
  | "case_type"
  | "source_id"
  | "subject_id"
  | "occurrence"
  | "priority"
  | "status"
  | "opened_at"
  | "due_at"
  | "next_check_at"
  | "version"
> & { subject_name: string | null; hub_id: string | null };
export type OpsCursor = { rank: number; due_at: string; id: string };
export type OpsOverview = {
  as_of: string;
  total: number;
  critical: number;
  high: number;
  overdue: number;
  due_today: number;
  waiting: number;
  by_type: Record<string, number>;
};
export type OpsPage = {
  as_of: string;
  total: number;
  items: OpsCaseItem[];
  next_cursor: OpsCursor | null;
};
export type OpsCaseEvent = {
  id: number;
  event_type: string;
  actor_type: string;
  actor_id: string | null;
  from_status: string | null;
  to_status: string;
  reason_code: string | null;
  note: string | null;
  created_at: string;
};
export type OpsCaseDetail = {
  case: OpsCase;
  source_open: boolean;
  events: OpsCaseEvent[];
  allowed_actions: string[];
  context?: {
    meetingId?: string;
    scheduledAt?: string;
    maleId?: string;
    femaleId?: string;
    canConfirm?: boolean;
    warningCount?: number;
  };
};
export type OpsBackfillPreview = {
  as_of: string;
  current_total: number;
  missing_total: number;
  by_type: { case_type: string; current_count: number; missing_count: number }[];
};
export type MemberTimelineItem = {
  id: string;
  at: string;
  kind: string;
  object_type: string;
  object_id: string;
  details: Record<string, unknown>;
};
export type MemberTimelinePage = {
  as_of: string;
  items: MemberTimelineItem[];
  next_cursor: { at: string; id: string } | null;
};

function requireJsonPage<T>(data: unknown, key: string): T {
  if (!data || typeof data !== "object" || !Array.isArray((data as Record<string, unknown>)[key])) {
    throw new Error("운영 자료 응답을 확인할 수 없습니다.");
  }
  return data as T;
}

export async function fetchOpsOverview(): Promise<OpsOverview> {
  const { data, error } = await supabase.rpc("admin_ops_overview");
  if (error) throw error;
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    typeof (data as Record<string, unknown>).total !== "number"
  ) {
    throw new Error("운영 현황 응답을 확인할 수 없습니다.");
  }
  return data as unknown as OpsOverview;
}

export async function fetchOpsCases(
  p: {
    focus?: "overdue" | "today" | "followup";
    status?: string;
    type?: string;
    priority?: string;
    cursor?: OpsCursor | null;
    limit?: number;
  } = {},
): Promise<OpsPage> {
  const { data, error } = await supabase.rpc("admin_ops_worklist", {
    p_focus: p.focus,
    p_status: p.status,
    p_type: p.type,
    p_priority: p.priority,
    p_cursor: p.cursor ?? undefined,
    p_limit: p.limit ?? 30,
  });
  if (error) throw error;
  return requireJsonPage<OpsPage>(data, "items");
}

export async function fetchOpsCaseDetail(id: string): Promise<OpsCaseDetail> {
  const { data, error } = await supabase.rpc("admin_ops_case_detail", { p_case_id: id });
  if (error) throw error;
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray((data as Record<string, unknown>).events)
  ) {
    throw new Error("작업 상세 응답을 확인할 수 없습니다.");
  }
  return data as unknown as OpsCaseDetail;
}

export async function transitionOpsCase(p: {
  id: string;
  action: string;
  version: number;
  reason: string;
  nextCheckAt?: string;
}): Promise<OpsCase> {
  const { data, error } = await supabase.rpc("admin_transition_case", {
    p_case_id: p.id,
    p_action: p.action,
    p_expected_version: p.version,
    p_reason: p.reason,
    p_request_id: crypto.randomUUID(),
    p_next_check_at: p.nextCheckAt,
  });
  if (error) throw error;
  return data;
}

export async function previewOpsBackfill(): Promise<OpsBackfillPreview> {
  const { data, error } = await supabase.rpc("admin_preview_ops_backfill");
  if (error) throw error;
  return requireJsonPage<OpsBackfillPreview>(data, "by_type");
}

export async function applyOpsBackfill(expectedMissing: number, reason: string): Promise<number> {
  const { data, error } = await supabase.rpc("admin_apply_ops_backfill", {
    p_expected_missing: expectedMissing,
    p_note: reason,
  });
  if (error) throw error;
  return data;
}

export async function fetchMemberTimeline(
  userId: string,
  cursor: MemberTimelinePage["next_cursor"] = null,
): Promise<MemberTimelinePage> {
  const { data, error } = await supabase.rpc("admin_member_timeline", {
    p_user_id: userId,
    p_cursor: cursor ?? undefined,
    p_limit: 30,
  });
  if (error) throw error;
  return requireJsonPage<MemberTimelinePage>(data, "items");
}

export type MarketplaceHealthV2 = {
  as_of: string;
  filters: { hub: string | null; days: 7 | 14 | 28 };
  coverage: {
    readiness_started_at: string;
    historical_readiness_unknown: boolean;
    withdrawn_event_history_removed: boolean;
  };
  ready_now: { female: number; male: number };
  pending_request: {
    count: number;
    oldest_hours: number | null;
    p50_hours: number | null;
    p90_hours: number | null;
  };
  completed_response: { sample: number; p50_hours: number | null; p90_hours: number | null };
  intro_open_7d: { numerator: number; denominator: number; rate: number | null };
  first_intro_7d: { numerator: number; denominator: number; rate: number | null };
  meeting_confirmation: {
    confirmed: number;
    both_reported: number;
    one_reported: number;
    not_reported: number;
  };
};

export async function fetchMarketplaceHealthV2(
  hub: string | null,
  days: 7 | 14 | 28,
): Promise<MarketplaceHealthV2> {
  const { data, error } = await supabase.rpc("admin_marketplace_health_v2", {
    p_hub: hub ?? undefined,
    p_days: days,
  });
  if (error) throw error;
  const value = data as unknown as MarketplaceHealthV2 | null;
  if (
    !value ||
    typeof value.as_of !== "string" ||
    !value.pending_request ||
    !value.first_intro_7d
  ) {
    throw new Error("수급 지표 응답을 확인할 수 없습니다.");
  }
  return value;
}

export type AdminPolicyPreview = {
  signup_version: string;
  required_version: string | null;
  affected_active_members: number;
  control_version: number;
  as_of: string;
};

export async function fetchPolicyPreview(): Promise<AdminPolicyPreview> {
  const { data, error } = await supabase.rpc("admin_policy_preview");
  if (error) throw error;
  const value = data as unknown as AdminPolicyPreview | null;
  if (
    !value ||
    typeof value.signup_version !== "string" ||
    typeof value.affected_active_members !== "number"
  ) {
    throw new Error("정책 적용 대상을 확인할 수 없습니다.");
  }
  return value;
}

export type AutomationRule = {
  rule_key: "meeting_request_reminder";
  mode: "off" | "observe" | "approval" | "auto";
  version: number;
  daily_limit: number;
  min_interval_hours: number;
  paused_reason: string | null;
  observed_since: string | null;
  updated_at: string;
};

export type AutomationRun = {
  id: string;
  meeting_id: string | null;
  user_id: string | null;
  status: "observed" | "approval_required" | "succeeded" | "skipped" | "failed" | "unknown";
  preview_hash: string;
  preview_expires_at: string;
  created_at: string;
  result_code: string | null;
};

export type AutomationOverview = {
  rule: AutomationRule;
  runs: AutomationRun[];
  as_of: string;
};

export async function fetchAutomationOverview(): Promise<AutomationOverview> {
  const { data, error } = await supabase.rpc("admin_automation_overview");
  if (error) throw error;
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray((data as Record<string, unknown>).runs)
  ) {
    throw new Error("자동화 현황을 확인할 수 없습니다.");
  }
  return data as unknown as AutomationOverview;
}

export async function updateAutomationRule(
  rule: AutomationRule,
  next: Pick<AutomationRule, "mode" | "daily_limit" | "min_interval_hours" | "paused_reason">,
  reason: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_update_automation_rule", {
    p_expected_version: rule.version,
    p_mode: next.mode,
    p_daily_limit: next.daily_limit,
    p_min_interval_hours: next.min_interval_hours,
    p_paused_reason: next.paused_reason ?? "",
    p_reason: reason,
    p_request_id: crypto.randomUUID(),
  });
  if (error) throw error;
}

export async function approveAutomationRun(run: AutomationRun, reason: string): Promise<string> {
  const { data, error } = await supabase.rpc("admin_approve_automation", {
    p_run_id: run.id,
    p_preview_hash: run.preview_hash,
    p_reason: reason,
    p_request_id: crypto.randomUUID(),
  });
  if (error) throw error;
  return data;
}

// ─────────────────────── 전할 소식 · 운영자 문자 ───────────────────────

export type MemberNewsItem = {
  id: string;
  user_id: string;
  user_name: string | null;
  kind: Database["public"]["Enums"]["notification_kind"];
  meeting_id: string | null;
  created_at: string;
  /** 이때까지 모르면 회원이 손해를 본다. 없으면 급하지 않다 */
  due_at: string | null;
  counterpart_name: string | null;
  request_used_at: string | null;
  /** 회원이 고른 문자가 이미 나간 시각 */
  sms_sent_at: string | null;
};

/** 앱에서 아직 읽지 않았고 지금도 유효한 소식. 운영자가 대화방에서 직접 전한다. */
export async function fetchMemberNews(): Promise<MemberNewsItem[]> {
  const { data, error } = await supabase.rpc("admin_member_news");
  if (error) throw error;
  return requireJsonPage<{ items: MemberNewsItem[] }>(data, "items").items;
}

export async function markMemberNews(id: string, delivered: boolean): Promise<void> {
  const { error } = await supabase.rpc("admin_mark_member_news", {
    p_id: id,
    p_delivered: delivered,
  });
  if (error) throw error;
}

export type OperatorSmsStatus = {
  as_of: string;
  enabled: boolean;
  enabled_at: string | null;
  vault_ready: boolean;
  news: number;
  used_today: number;
  daily_cap: number;
  /** 5분 넘게 나가지 못하고 기다리는 문자 */
  stuck: number;
  problems_24h: number;
  last_submitted_at: string | null;
  last_tick_at: string | null;
  recent: {
    id: string;
    target: "operator" | "backup";
    kind: "urgent" | "news" | "daily" | "escalation" | "test";
    reason: string | null;
    state: "pending" | "running" | "submitted" | "failed" | "unknown" | "skipped" | "expired";
    attempts: number;
    error_code: string | null;
    created_at: string;
    finished_at: string | null;
  }[];
};

export async function fetchOperatorSmsStatus(): Promise<OperatorSmsStatus> {
  const { data, error } = await supabase.rpc("admin_operator_sms_status");
  if (error) throw error;
  return requireJsonPage<OperatorSmsStatus>(data, "recent");
}

export async function setOperatorSms(enabled: boolean, note: string): Promise<void> {
  const { error } = await supabase.rpc("admin_set_operator_sms", {
    p_enabled: enabled,
    p_note: note,
  });
  if (error) throw error;
}

export type MemberSmsStatus = {
  as_of: string;
  enabled: boolean;
  vault_ready: boolean;
  /** 문자를 받기로 고른 회원 */
  allowed_members: number;
  used_today: number;
  daily_cap: number;
  submitted_7d: number;
  stuck: number;
  problems_24h: number;
  last_error: string | null;
};

export async function fetchMemberSmsStatus(): Promise<MemberSmsStatus> {
  const { data, error } = await supabase.rpc("admin_member_sms_status");
  if (error) throw error;
  const row = data as MemberSmsStatus | null;
  if (typeof row?.enabled !== "boolean") throw new Error("회원 문자 상태를 확인할 수 없습니다.");
  return row;
}

export async function setMemberSms(enabled: boolean, note: string): Promise<void> {
  const { error } = await supabase.rpc("admin_set_member_sms", {
    p_enabled: enabled,
    p_note: note,
  });
  if (error) throw error;
}

/** 같은 분에 두 번 누르면 {@link ALREADY_RESOLVED} 로 튕긴다. */
export async function sendTestOperatorSms(target: "operator" | "backup"): Promise<void> {
  const { error } = await supabase.rpc("admin_test_operator_sms", { p_target: target });
  if (error) throw error;
}
