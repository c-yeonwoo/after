import { AI_TRANSFER_VERSION } from "@/lib/policy";
/**
 * 도메인 API — S1 서버 권위 함수(docs/s1-server-authority.md)에 대한 얇은 래퍼.
 * 화면은 supabase 클라이언트를 직접 만지지 않고 이 파일만 호출한다.
 *
 * store.ts(localStorage)를 대체한다. 상태는 이제 클라이언트가 아니라
 * Postgres + RLS 에 있고, 여기 있는 함수는 전부 SECURITY DEFINER 함수 호출이다 —
 * 티켓 차감·게이트·배제를 클라이언트가 직접 바꿀 방법이 없다.
 */
import type { Basics } from "@/components/onboarding/basics";
import type { ProfileDraft } from "@/components/onboarding/profile";
import { forgetPushToken } from "@/lib/push";
import type { IntroReasonOrigin } from "@/lib/introReasonAuthor";
import type { MeetPrefs } from "@/lib/meet";
import { deleteMyPhotos } from "@/lib/photo";
import { POLICY_VERSION } from "@/lib/policy";
import { supabase } from "@/lib/supabase";
export { paymentsEnabled } from "@/lib/paymentMode";
import { localAuthBypassEnabled } from "@/lib/auth-mode";

import type { Database, Json } from "./database.types";

export { authErrorMessage } from "./authErrors";

export type Gender = Database["public"]["Enums"]["gender"];
export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
/**
 * 상대에게 보이는 프로필. `profiles` 테이블이 아니라 `public_profiles` 뷰에서 온다.
 *
 * S8 이전에는 상대도 `profiles` 를 그대로 읽었고, 그래서 여성이 권역 내 남성
 * 전원의 `company_email` 과 정확한 `birth` 를 읽을 수 있었다(진단 SEC-1).
 * RLS 는 "어느 행"만 판정하므로 컬럼을 가리려면 노출면 자체를 분리해야 한다.
 * 나이는 서버가 계산한 `age` 로 온다 — 생일은 나가지 않는다.
 */
export type PublicProfile = Database["public"]["Views"]["public_profiles"]["Row"];
export type Intro = Database["public"]["Tables"]["intros"]["Row"];
export type Ticket = Database["public"]["Tables"]["tickets"]["Row"];
export type Meeting = Database["public"]["Tables"]["meetings"]["Row"];
export type Message = Database["public"]["Tables"]["messages"]["Row"];
export type MsgChannel = Database["public"]["Enums"]["msg_channel"];

// ─────────────────────────── 인증 (이메일 OTP) ───────────────────────────
// 로그인 이메일 소유 확인은 Supabase Auth OTP를 사용한다.
// 개인·회사 도메인 모두 가입 가능하며, 이 결과를 재직 증명으로 해석하지 않는다.

/*
  로컬 DB에만 허용하는 가입 편의 경로다.

  `DEV`만 보면 개발 빌드가 실수로 운영 Supabase를 보게 됐을 때 인증을 우회할
  여지가 생긴다. 그래서 개발 빌드이면서 URL이 loopback일 때만 연다. 운영 번들에는
  false로 정적 치환되고, 로컬 외 Supabase에는 이 함수가 절대 켜지지 않는다.
*/
export const LOCAL_DEV_AUTH_BYPASS =
  import.meta.env.DEV &&
  localAuthBypassEnabled(
    true,
    import.meta.env.VITE_DEV_AUTH_BYPASS,
    import.meta.env.VITE_SUPABASE_URL,
  );

const LOCAL_DEV_PASSWORD = "eclipse-local-dev-auth-only";

/**
 * 개발환경 전용: 로컬 Mailpit 에서 방금 발송된 코드를 읽어온다.
 *
 * 인증을 **우회하지 않는다.** 실제로 발송된 진짜 코드를 가져와 정상적으로
 * verifyOtp 를 태울 뿐이다. 그래서 개발 편의를 얻으면서도 인증 경로가 약해지지
 * 않는다. Mailpit(127.0.0.1)이 없으면 조용히 실패하고 수동 입력으로 돌아간다.
 *
 * `import.meta.env.DEV` 는 프로덕션 빌드에서 false 로 정적 치환되므로 이 함수
 * 본문은 번들에서 아예 제거된다.
 */
export async function devFetchLatestOtp(email: string): Promise<string | null> {
  if (!import.meta.env.DEV) return null;
  try {
    // vite.config.ts 의 dev 프록시 경유 (직접 호출하면 CORS 로 막힌다)
    const res = await fetch("/__dev/mail/api/v1/messages", {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      messages?: { To?: { Address?: string }[]; Snippet?: string }[];
    };
    const hit = body.messages?.find((msg) =>
      msg.To?.some((t) => t.Address?.toLowerCase() === email.toLowerCase()),
    );
    return hit?.Snippet?.match(/(\d{6})/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * 로컬 가입은 메일함·OTP를 통과하지 않는다. `signUp`이 로컬 Auth의 auto-confirm
 * 설정으로 실제 세션을 만들고, 아래 verifySignupEmail은 그 세션을 검증한다.
 *
 * 이미 이 개발 경로로 만든 계정은 알려진 로컬 전용 비밀번호로 재진입할 수 있다.
 * 이전에 OTP 요청만 해 둔 미확인 계정은 보안상 이 경로로 탈취하지 않고 새 테스트
 * 주소를 쓰게 한다. 이 값은 운영에서 쓰이지 않는다.
 */
export async function startLocalDevSignup(email: string): Promise<void> {
  if (!LOCAL_DEV_AUTH_BYPASS) {
    throw new Error("로컬 개발 환경에서만 사용할 수 있습니다.");
  }

  const { data: mode, error: modeError } = await supabase.functions.invoke("signup-identity", {
    body: { action: "dev-status" },
  });
  if (modeError || mode?.enabled !== true) {
    throw new Error("로컬 Edge의 DEV_AUTH_BYPASS=true 설정을 확인해 주세요.");
  }

  const normalized = email.trim().toLowerCase();
  const { data, error } = await supabase.auth.signUp({
    email: normalized,
    password: LOCAL_DEV_PASSWORD,
  });
  if (data.session?.user) return;

  const { data: signedIn, error: signInError } = await supabase.auth.signInWithPassword({
    email: normalized,
    password: LOCAL_DEV_PASSWORD,
  });
  if (signInError || !signedIn.user) {
    if (error) throw error;
    throw new Error(
      "이 주소는 이전 로컬 인증 흐름에 남아 있습니다. 다른 테스트 주소를 사용해 주세요.",
    );
  }
}

/**
 * 인증 코드 길이 — **6 으로 박지 않는다.**
 *
 * 길이를 정하는 것은 앱이 아니라 Supabase 설정(Authentication → Email → OTP
 * length)이고, 그 값은 로컬 config.toml 과 운영 대시보드가 따로 논다.
 *
 * 실제로 갈라졌다. 로컬은 6 이었는데 운영에서 8자리가 날아왔고, 화면은
 * maxLength={6} 으로 여섯 자만 받은 뒤 `code.length !== 6` 로 버튼을 열었다.
 * 즉 **운영에서 아무도 로그인할 수 없었다** — 여덟 자리 중 여섯 자만 서버로 가니
 * 항상 틀린 코드였다. 화면에는 "코드가 올바르지 않습니다" 만 떠서 설정 문제라는
 * 단서가 어디에도 없었다.
 *
 * 그래서 범위로 받는다. Supabase 가 허용하는 폭이 6~10 이므로 그만큼 열어 두고,
 * 맞는지 틀린지는 서버가 판정한다. 설정이 또 바뀌어도 화면은 따라간다.
 */
export const OTP_MIN_LENGTH = 6;
export const OTP_MAX_LENGTH = 10;

export async function requestEmailCode(email: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) throw error;
}

/**
 * 재로그인. 가입과 같은 OTP 흐름이지만 **프로필을 만들지 않는다** —
 * gender·hub_id 는 가입 시에만 정하는 값이라 로그인 화면에서 물을 수 없다.
 *
 * 검증 후 프로필 상태에 따라 어디로 보낼지 호출자가 결정할 수 있게 종류를 반환한다.
 */
/**
 * 로그인 직후의 공통 판정.
 *
 * **경로가 셋이다** — 코드·비밀번호·카카오. 판정이 갈리면 그중 하나가 탈퇴·제명
 * 검사를 우회하는 문이 된다(실제로 auth.users 는 탈퇴 후에도 남아 있어서, 이
 * 검사가 없으면 탈퇴한 사람이 빈 프로필로 그대로 로그인됐다). 그래서 한 함수에
 * 모으고, 새 로그인 수단이 생기면 반드시 여기를 지나게 한다.
 */
export type SignInResult =
  | { kind: "ok"; profile: Profile }
  | { kind: "incomplete"; profile: Profile }
  | { kind: "no-profile" }
  | { kind: "closed"; state: "banned" | "withdrawn" };

async function landAfterSignIn(uid: string): Promise<SignInResult> {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", uid)
    .maybeSingle();
  if (error) throw error;
  if (!profile) return { kind: "no-profile" };

  if (profile.account_state !== "active") {
    await supabase.auth.signOut();
    return { kind: "closed", state: profile.account_state };
  }

  await track("login");
  if (profile.onboarding_step < 7) return { kind: "incomplete", profile };
  return { kind: "ok", profile };
}

export async function signInExisting(email: string, token: string): Promise<SignInResult> {
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) throw error;
  const uid = data.user?.id;
  if (!uid) throw new Error("인증에 실패했습니다.");

  // 인증은 됐으니 email_verified_at 을 최신화한다(가입 흐름과 동일).
  // 프로필이 아직 없는 계정이면 실패하는데, 그건 landAfterSignIn 이 no-profile 로 처리한다.
  await supabase.rpc("sync_email_verified");

  return landAfterSignIn(uid);
}

/**
 * 비밀번호 최소 길이 — **화면 쪽 기준**이다.
 *
 * 실제 판정은 Supabase 설정(minimum_password_length)이 하고, 그 값은 우리가 모른다.
 * 코드 길이에서 이미 한 번 데였으므로(OTP_MIN_LENGTH 주석) 여기서도 서버 값을
 * 추측하지 않는다 — 우리가 권하는 최소치만 걸러 보내고, 서버가 더 엄격하면 그
 * 에러를 그대로 사용자에게 보여 준다.
 */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * 비밀번호 로그인.
 *
 * 가입 이메일 소유 확인은 **한 번만** 한다. 그 뒤의 재로그인은 본인 확인만 하면 되므로 매번 메일을 오갈
 * 이유가 없다. 코드 로그인은 비밀번호를 잊었을 때의 길로 남긴다.
 *
 * 로그인 뒤 판정은 signInExisting 과 **같아야 한다** — 탈퇴·제명·미완료 가입이
 * 비밀번호 경로로 들어오면 그 검사를 우회하게 된다.
 */
export function loginPhone(value: string): string | null {
  const number = value.trim().replace(/[ -]/g, "");
  if (/^01[016789]\d{7,8}$/.test(number)) return "+82" + number.slice(1);
  return /^\+821[016789]\d{7,8}$/.test(number) ? number : null;
}

export async function signInWithPassword(
  identifier: string,
  password: string,
): Promise<SignInResult> {
  const phone = loginPhone(identifier);
  const { data, error } = await supabase.auth.signInWithPassword(
    phone ? { phone, password } : { email: identifier.trim(), password },
  );
  if (error) throw error;
  const uid = data.user?.id;
  if (!uid) throw new Error("로그인에 실패했습니다.");
  return landAfterSignIn(uid);
}

/**
 * 비밀번호 설정·변경. 로그인된 상태에서만 부른다.
 *
 * **재설정 흐름을 따로 만들지 않는다.** 비밀번호를 잊으면 로그인 화면의 "코드로
 * 로그인" 으로 들어와 설정에서 바꾸면 된다 — 어차피 재설정도 메일 코드로 본인을
 * 확인하는 일이라, 같은 일을 하는 화면을 둘 만들 이유가 없다.
 */
export async function setPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

/* ── 카카오 ────────────────────────────────────────────────────────── */

/** Kakao authenticates the account. The carrier gate verifies the member separately. */
export const KAKAO_PROVIDER = "kakao" as const;

/** 브라우저(웹)에서 카카오 로그인 — 같은 탭에서 리다이렉트되고 돌아온다. */
export async function signInWithKakaoWeb(redirectTo: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: KAKAO_PROVIDER,
    options: { redirectTo },
  });
  if (error) throw error;
}

/**
 * 네이티브에서 쓸 카카오 인가 URL 을 만든다(브라우저를 열지는 않는다).
 *
 * `skipBrowserRedirect` 를 켜서 **URL 만** 받는다. 앱 웹뷰에서 그대로 이동하면
 * 카카오·구글 같은 제공자가 임베디드 웹뷰를 차단하거나, 성공해도 세션이 앱이
 * 아니라 웹뷰 안에 갇힌다. URL 은 호출부가 시스템 브라우저로 연다.
 */
export async function kakaoAuthorizeUrl(redirectTo: string): Promise<string> {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: KAKAO_PROVIDER,
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error) throw error;
  if (!data.url) throw new Error("카카오 로그인 주소를 받지 못했습니다.");
  return data.url;
}

/** 딥링크로 세션이 생긴 뒤의 공통 판정. 카카오 경로도 탈퇴·제명 검사를 지난다. */
export async function landAfterOAuth(): Promise<SignInResult> {
  const { data } = await supabase.auth.getUser();
  const uid = data.user?.id;
  if (!uid) throw new Error("로그인에 실패했습니다.");
  return landAfterSignIn(uid);
}

/** 내 계정에 붙어 있는 로그인 수단들. 설정 화면에서 연결 여부를 보여준다. */
export async function linkedProviders(): Promise<string[]> {
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error) throw error;
  return (data?.identities ?? []).map((i) => i.provider);
}

/**
 * 로그인된 계정에 카카오를 붙인다.
 *
 * Supabase 대시보드에서 **Manual linking 을 켜야** 동작한다(꺼져 있으면
 * `manual_linking_disabled`). 네이티브에서는 웹처럼 리다이렉트할 수 없으므로
 * URL 만 받아 시스템 브라우저로 연다.
 */
export async function linkKakao(redirectTo: string, skipBrowserRedirect: boolean): Promise<string> {
  const { data, error } = await supabase.auth.linkIdentity({
    provider: KAKAO_PROVIDER,
    options: { redirectTo, skipBrowserRedirect },
  });
  if (error) throw error;
  return data?.url ?? "";
}

/**
 * 카카오 연결을 끊는다.
 *
 * 마지막 남은 수단은 끊지 못한다 — GoTrue 가 거절하지만, 그 전에 화면에서
 * 막는 편이 낫다. 이메일 아이덴티티는 가입 때 반드시 생기므로 보통 둘 이상이다.
 */
export async function unlinkKakao(): Promise<void> {
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error) throw error;
  const identities = data?.identities ?? [];
  if (identities.length < 2) throw new Error("마지막 로그인 수단은 끊을 수 없습니다.");
  const kakao = identities.find((i) => i.provider === KAKAO_PROVIDER);
  if (!kakao) return;
  const { error: unlinkError } = await supabase.auth.unlinkIdentity(kakao);
  if (unlinkError) throw unlinkError;
}

/** 가입 화면에서도 OTP는 기존 계정의 로그인 수단이다. 인증 뒤에만 가입 여부를 판정한다. */
export type SignupVerification =
  | { kind: "new" }
  | { kind: "existing"; profile: Profile }
  | { kind: "closed"; state: "banned" | "withdrawn" };

export async function verifySignupEmail(email: string, token: string): Promise<SignupVerification> {
  let uid: string | undefined;
  if (LOCAL_DEV_AUTH_BYPASS) {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user || user.email?.toLowerCase() !== email.trim().toLowerCase()) {
      throw new Error("로컬 개발 세션을 만들지 못했습니다. 다른 테스트 주소로 다시 시작해 주세요.");
    }
    uid = user.id;
  } else {
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
    if (error) throw error;
    uid = data.user?.id;
  }
  if (!uid) throw new Error("인증에 실패했습니다.");

  const { data: profile, error: lookupError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", uid)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!profile) return { kind: "new" };
  if (profile.account_state !== "active") {
    await supabase.auth.signOut();
    return { kind: "closed", state: profile.account_state };
  }
  return { kind: "existing", profile };
}

/** 새 계정으로 확인된 뒤에만 프로필을 만든다. 성별과 로그인 이메일 확인은 서버가 확정한다. */
export async function createSignupProfile(
  hubId: string,
  token: string,
  legacyGender?: Gender,
): Promise<Profile> {
  // 통신사 인증 결과가 있으면 성별은 서버가 결정한다. 수기 값은 미개통 베타 경로에서만 쓴다.
  const { data: profile, error: createError } = await supabase.rpc("create_signup_profile", {
    p_token: token,
    ...(legacyGender ? { p_gender: legacyGender } : {}),
    p_hub_id: hubId,
  });
  if (createError) throw createError;

  await track("signup_verified");
  return profile as Profile;
}

export async function signOut() {
  // 세션이 살아 있을 때 지워야 한다 — 토큰 삭제 RPC 는 로그인한 본인만 부를 수 있다.
  await forgetPushToken().catch(() => undefined);
  await supabase.auth.signOut();
}

/**
 * 약관·개인정보 수집 동의 기록 (PRD 266).
 * 체크박스 상태는 증빙이 못 되므로 서버에 시각과 버전을 남긴다.
 */
export async function recordConsent(): Promise<Profile> {
  const { data, error } = await supabase.rpc("record_consent", {
    p_policy_version: POLICY_VERSION,
  });
  if (error) throw error;
  return data as Profile;
}

export type MyPolicyStatus = {
  signup_version: string;
  required_version: string | null;
  effective_at: string | null;
  reconsent_required: boolean;
  as_of: string;
};

export async function myPolicyStatus(): Promise<MyPolicyStatus> {
  const { data, error } = await supabase.rpc("my_policy_status");
  if (error) throw error;
  const status = data as unknown as MyPolicyStatus | null;
  if (
    !status ||
    typeof status.signup_version !== "string" ||
    typeof status.reconsent_required !== "boolean"
  ) {
    throw new Error("동의 상태를 확인할 수 없습니다.");
  }
  return status;
}

/**
 * 홈이 필요한 상태 전부. 조각조각 묻지 않는다(진단 PERF-3).
 *
 * 읽기 전용이라 소개 오픈은 포함하지 않는다 — has_open_intro 가 false 인
 * 남성이면 호출자가 openIntro() 를 한 번 부르고 다시 읽는다.
 */
export type HomeState = {
  me: Profile | null;
  candidate: PublicProfile | null;
  meeting: Meeting | null;
  request_count: number;
  pending_no_show: NoShowReport | null;
  has_open_intro: boolean;
  /**
   * 운영자가 세운 큐에서 **전송된** 카드 수(v2). 홈의 "소개가 도착했습니다" 는
   * 이 값이 근거다 — v1 은 호감만 있으면 곧 소개였다.
   */
  queued_intros: number;
  /** 종류별 미사용 보유량. 열람 버튼이 "1장을 사용합니다" 를 말하려면 필요하다. */
  intro_tickets: number;
  meeting_tickets: number;
};

export async function homeState(): Promise<HomeState> {
  const { data, error } = await supabase.rpc("home_state");
  if (error) throw error;
  return data as unknown as HomeState;
}

export const introPriorityLabels = {
  walk: "함께 걷기",
  coffee: "짧게 커피",
  meal: "식사하며 대화",
  activity: "활동이나 체험",
  listen: "서로 이야기 들어주기",
  slow: "천천히 알아가기",
  daily: "소소한 일상 나누기",
  depth: "깊은 대화",
  any: "가리지 않아요",
} as const;
export type IntroPriority = keyof typeof introPriorityLabels;
export type IntroEvidence = {
  talking_point?: string | null;
  reaction_ref?: string;
  resonated?: boolean | null;
  reason: string;
  source: string;
  /** source 가 curated 일 때만 온다. 이 기록이 생기기 전에 연 소개에는 없다. */
  reason_origin?: IntroReasonOrigin;
  priority_origin?: "feedback" | "edit";
  peer_excerpt?: string;
  discounted?: boolean;
  label: string;
  quote: string | null;
};
export type FirstIntroReviewStep = "profile" | "preferences";
export type FirstIntroWait = {
  review_step?: FirstIntroReviewStep | null;
  reviewed_at?: string | null;
  stage: "photo" | "reply" | "supply" | "curation";
  next_check_at: string | null;
};
export type HomeStateV2 = HomeState & {
  haru_followup?: {
    meetingId: string;
    state: "review" | "confirmed" | "waiting" | "mutual";
  } | null;
  first_intro_wait?: FirstIntroWait | null;
  intro_evidence?: IntroEvidence | null;
  intro_priority?: IntroPriority | null;
  viewer_intro_reason?: string | null;
  introduction_resume_at?: string | null;
  schema_version: 2;
  intro_progress?: { has_likes: boolean };
  as_of: string;
  primary_state:
    | "account_unavailable"
    | "report_response_required"
    | "meeting_outcome_required"
    | "meeting_confirmed"
    | "profile_incomplete"
    | "policy_required"
    | "identity_required"
    | "phone_required"
    | "photos_required"
    | "photos_pending"
    | "schedule_selection"
    | "schedule_waiting"
    | "request_received"
    | "request_waiting"
    | "intro_available"
    | "intro_delivered"
    | "paused"
    | "waiting";
  readiness: { ready: boolean; blockers: string[] };
  next_action: { type: string; target_id: string | null } | null;
  deadline_at: string | null;
  ticket_summary: { intro_available: number; meeting_available: number };
};

export async function homeStateV2(signal?: AbortSignal): Promise<HomeStateV2> {
  const request = supabase.rpc("home_state_v2");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  const state = data as unknown as HomeStateV2;
  if (state.schema_version !== 2 || !state.primary_state || !state.readiness) {
    throw new Error("홈 상태 응답이 올바르지 않습니다.");
  }
  return state;
}

// ─────────────────────── 온보딩 (프로필 저장) ───────────────────────

/** 온보딩 단계별 진행 저장. 기존 코드는 완료 시점에만 저장해 중간 이탈 시 재입력을 강요했다. */
export async function saveOnboardingStep(userId: string, step: number, patch: Partial<Profile>) {
  const { error } = await supabase
    .from("profiles")
    .update({ ...patch, onboarding_step: step })
    .eq("id", userId);
  if (error) throw error;
}

export async function completeOnboarding(
  userId: string,
  basics: Basics,
  profile: ProfileDraft,
  intro: string,
) {
  const { error } = await supabase
    .from("profiles")
    .update({
      name: basics.name,
      birth: basics.birth,
      job: basics.job,
      mbti: basics.mbti,
      smoking: basics.smoking,
      drinking: basics.drinking,
      headline: profile.headline,
      intro,
      evening_note: profile.eveningNote.trim() || null,
      known_as: profile.knownAs.trim() || null,
      interests: profile.interests,
      details:
        profile.details as unknown as Database["public"]["Tables"]["profiles"]["Row"]["details"],
      match_tags: profile.matchTags,
      match_note: profile.matchNote || null,
      topics: profile.topics,
      topic_note: profile.topicNote || null,
      onboarding_step: 7,
    })
    .eq("id", userId);
  if (error) throw error;

  await track("profile_completed");
}

/** An unpublished interview is only read through its own RLS table. */
export async function loadProfileInterviewDraft(userId: string) {
  const { data, error } = await supabase
    .from("profile_interview_drafts")
    .select("data,revision")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveProfileInterviewDraft(
  data: Json,
  expectedRevision: number,
  accessToken?: string,
) {
  const request = supabase.rpc("save_profile_interview_draft", {
    p_data: data,
    p_expected_revision: expectedRevision,
  });
  if (accessToken) request.setHeader("Authorization", `Bearer ${accessToken}`);
  const { data: revision, error } = await request;
  if (error) throw error;
  return revision;
}

export async function publishProfileInterview(revision: number, conditions: Basics) {
  const { data, error } = await supabase.rpc("publish_profile_interview", {
    p_expected_revision: revision,
    p_conditions: {
      name: conditions.name,
      birth: conditions.birth,
      job: conditions.job,
      photos: conditions.photos,
      mbti: conditions.mbti,
      smoking: conditions.smoking,
      drinking: conditions.drinking,
    },
  });
  if (error) throw error;
  return data;
}

export async function publishProfileInterviewV3(
  revision: number,
  conditions: Basics,
  accessToken?: string,
) {
  const request = supabase.rpc("publish_profile_interview_v3", {
    p_expected_revision: revision,
    p_conditions: {
      name: conditions.name,
      birth: conditions.birth,
      job: conditions.job,
      photos: conditions.photos,
      mbti: conditions.mbti,
      smoking: conditions.smoking,
      drinking: conditions.drinking,
    },
  });
  if (accessToken) request.setHeader("Authorization", `Bearer ${accessToken}`);
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

// ─────────────────────── 호·불 평가 (D2) ───────────────────────

/** affinity_submitted 계측은 DB 트리거(affinities_log_submitted)가 남긴다 — 여기서 남기지 않는다. */
export async function submitAffinity(
  toId: string,
  verdict: "like" | "pass",
  expectedActor?: string,
) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("로그인이 필요합니다.");
  if (expectedActor && session.user.id !== expectedActor)
    throw new Error("로그인한 계정이 바뀌었어요.");

  const { error } = await supabase
    .from("affinities")
    .insert({ from_id: session.user.id, to_id: toId, verdict });
  if (error) throw error;
}

/**
 * 여성이 지금 평가할 다음 남성 1명.
 *
 * 선정을 서버가 한다(S10). 예전에는 권역 남성 **전원**을 받아 클라이언트에서
 * `[0]` 만 썼고, 이미 평가한 상대를 제외하려고 ID 전체를 URL 쿼리에 넣었다 —
 * 평가 약 210건에서 HTTP 414 로 후보 조회가 영구히 죽었다(복구 경로 없음).
 * 덤으로 "훑어보는 피드 없음"(F3)이 UI 에만 있고 데이터는 전부 브라우저에
 * 내려와 있던 문제도 함께 없어진다.
 */
export async function myPendingCandidate(): Promise<
  (PublicProfile & { evidence: IntroEvidence | null }) | null
> {
  const { data, error } = await supabase.rpc("next_candidate_with_evidence");
  if (error) throw error;
  return data as unknown as (PublicProfile & { evidence: IntroEvidence | null }) | null;
}

/** 남은 후보 수. "이번이 마지막"인지 화면이 알 수 있어야 한다. */
export async function remainingCandidates(): Promise<number> {
  const { data, error } = await supabase.rpc("remaining_candidates");
  if (error) throw error;
  return data ?? 0;
}

/*
  뷰가 아니라 **함수**를 부른다(s30).

  `public_profiles` 는 authenticated 에게 열려 있었고, 그 말은
  `GET /rest/v1/public_profiles` 한 번으로 권역 남성 전원이 나온다는 뜻이었다 —
  이름·직업·사진 경로·인터뷰 답변까지, 사진도 전량 서명 URL 발급이 됐다.
  화면이 한 명씩 보여 주는 것은 UI 규약일 뿐 데이터 계층의 규약이 아니었다.

  이 두 함수는 원래도 **항상 id 로 좁혀** 읽고 있었으므로 옮기면서 잃는 것이
  없다. 얻는 것은 "id 를 모르면 아무것도 못 읽는다" 이고, 여성이 남성 id 를 얻는
  경로는 next_candidate() 뿐이라 그건 한 번에 한 명이다.
*/
export async function getProfile(id: string): Promise<PublicProfile | null> {
  // setof 라 배열이다. 볼 수 없는 사람이면 빈 배열 — 스칼라 복합형으로 두면
  // 여기가 "전 컬럼 NULL 인 객체" 가 되어 이름 없는 카드가 그려진다.
  const { data, error } = await supabase.rpc("get_public_profile", { p_id: id });
  if (error) throw error;
  return data?.[0] ?? null;
}

/** 여러 명을 한 번에. 목록 화면의 N+1 을 없앤다(진단 PERF-3). 서버가 100명으로 자른다. */
export async function getProfiles(ids: string[]): Promise<Map<string, PublicProfile>> {
  if (!ids.length) return new Map();
  const { data, error } = await supabase.rpc("get_public_profiles", {
    p_ids: [...new Set(ids)],
  });
  if (error) throw error;
  return new Map((data ?? []).flatMap((p) => (p.id ? [[p.id, p] as const] : [])));
}

// ─────────────────────── 소개 (F4) ───────────────────────

export async function openIntro(): Promise<Intro> {
  const { data, error } = await supabase.rpc("open_intro");
  if (error) throw error;
  return data;
}

/** 소개 넘기기 = 영구 배제 (D3·P1). 호출 전 반드시 확인 다이얼로그를 거쳐야 한다. */
export async function passIntro(introId: string): Promise<void> {
  const { error } = await supabase.rpc("pass_intro", { p_intro_id: introId });
  if (error) throw error;
}

export async function getOpenIntro(): Promise<Intro | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from("intros")
    .select("*")
    .eq("male_id", session.user.id)
    .is("closed_at", null)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** 남성이 지금 보고 있는 소개 = 열린 intro + 상대(여성) 프로필. */
export async function getOpenIntroWithCandidate(): Promise<{
  intro: Intro;
  candidate: PublicProfile;
} | null> {
  const intro = await getOpenIntro();
  if (!intro) return null;
  const candidate = await getProfile(intro.female_id);
  if (!candidate) return null;
  return { intro, candidate };
}

/**
 * 열기 전 공개(s50, D2 ①). 열 수 있는 맨 앞 카드의 나이·직업·한 줄 소개·두 사람이
 * 같이 적은 것·운영팀 한 줄. 이름·사진·소개글은 열어야 보인다.
 * 서버가 open_intro 와 같은 규칙(next_openable_card)으로 고르므로, 여기서 본 사람이
 * 실제로 열린다. 열 카드가 없으면 null.
 */
export type IntroTeaser = Database["public"]["Functions"]["intro_teaser"]["Returns"][number] & {
  evidence?: IntroEvidence | null;
};

export async function introTeaser(): Promise<IntroTeaser | null> {
  const { data, error } = await supabase.rpc("intro_teaser_with_evidence");
  if (error) throw error;
  return data as unknown as IntroTeaser | null;
}

/**
 * 남성 전용: 열린 소개가 없으면 큐의 맨 앞 카드를 연다.
 *
 * **v2 부터 이 호출은 소개 티켓 1장을 쓴다.** 그래서 실패 두 가지를 반드시
 * 구분해야 한다 — 화면 안내가 정반대이기 때문이다.
 *
 *   · P0002 큐가 비었다      → 운영자를 기다리는 상태. 사용자가 할 일이 없다.
 *   · P0003 소개 티켓이 없다 → 사용자가 살 수 있다. 상점으로 보낸다.
 *
 * 하나로 뭉개면 티켓만 사면 볼 수 있는 사람에게 "기다려 주세요" 라고 말하거나,
 * 큐가 빈 사람에게 결제를 권하게 된다.
 *
 * 이미 열려 있으면 그대로 반환하고 티켓을 쓰지 않는다(불변식 2).
 */
export type OpenIntroResult =
  | { ok: true; intro: Intro; candidate: PublicProfile }
  | { ok: false; reason: "empty_queue" | "no_intro_ticket" };

export async function ensureOpenIntro(): Promise<OpenIntroResult> {
  const existing = await getOpenIntroWithCandidate();
  if (existing) return { ok: true, ...existing };

  const { error } = await supabase.rpc("open_intro");
  if (error) {
    if (error.code === "P0002") return { ok: false, reason: "empty_queue" };
    if (error.code === "P0003") return { ok: false, reason: "no_intro_ticket" };
    throw error;
  }
  const opened = await getOpenIntroWithCandidate();
  if (!opened) return { ok: false, reason: "empty_queue" };
  return { ok: true, ...opened };
}

// ─────────────────────── 티켓 (F5) ───────────────────────

/**
 * 티켓 종류(s19). 섞이면 5,000원이 30,000원으로 쓰인다 — 서버가 kind 로 막지만
 * 화면에서도 어느 티켓을 말하는지 항상 분명해야 한다.
 */
export type TicketKind = "intro" | "meeting";

/** 티켓 차감 + 만남 생성. 이름이 "use"로 시작하면 React 훅으로 오인되므로 redeem 을 쓴다. */
// ─────────── 확정 약속 (s51, D1-B) ───────────

/** 운영팀이 선택한 만남 지역에 골라 둔 약속 장소. 예약이 아니라 "가기 좋은 곳" 목록이다. */
export type MeetPlace = Database["public"]["Functions"]["meet_places_for_me"]["Returns"][number];

export async function meetPlacesForMe(introId?: string): Promise<MeetPlace[]> {
  const { data, error } = introId
    ? await supabase.rpc("meet_places_for_intro", { p_intro: introId })
    : await supabase.rpc("meet_places_for_me");
  if (error) throw error;
  return data ?? [];
}

/**
 * 만남 티켓을 쓰면서 평일 저녁 후보 1~3개와 장소 하나를 같이 보낸다.
 * 장소는 목록에서 고르거나(placeId), 목록이 비었으면 직접 적는다(placeName).
 * 티켓 사용과 후보 저장은 서버에서 한 트랜잭션이다.
 */
export async function requestMeeting(
  introId: string,
  slots: string[],
  place: { placeId: string } | { placeName: string },
): Promise<Meeting> {
  const { data, error } = await supabase.rpc("request_meeting_v2", {
    p_intro_id: introId,
    p_slots: slots,
    p_place_id: "placeId" in place ? place.placeId : (null as unknown as string),
    p_place_name: "placeName" in place ? place.placeName : (null as unknown as string),
  });
  if (error) throw error;
  return data;
}

/** 여성: 후보 하나를 고르면 그 자리에서 약속이 확정된다. */
export async function acceptMeetingSlot(meetingId: string, index: number): Promise<Meeting> {
  const { data, error } = await supabase.rpc("accept_meeting_slot_v2", {
    p_meeting_id: meetingId,
    p_index: index,
  });
  if (error) throw error;
  return data;
}

export async function redeemMeetingTicket(introId: string): Promise<Meeting> {
  const { data, error } = await supabase.rpc("use_meeting_ticket", { p_intro_id: introId });
  if (error) throw error;
  return data;
}

export async function listMyTickets(): Promise<Ticket[]> {
  const { data, error } = await supabase
    .from("tickets")
    .select("*")
    .order("issued_at", { ascending: false });
  if (error) throw error;
  return data;
}

export type TicketOrder = Database["public"]["Tables"]["ticket_orders"]["Row"];

/**
 * 티켓 구매 의사 접수.
 *
 * 결제 게이트웨이가 붙기 전까지 `pending` 주문이 곧 "사고 싶다"는 신호다.
 * 예전에는 티켓이 0장이면 비활성 버튼("보유한 티켓이 없습니다")만 남아
 * 사이클이 여기서 끊겼다(진단 UX-7) — 누를 수 있는 것이 없었다.
 */
export async function requestTicketOrder(
  quantity: number = 1,
  kind: TicketKind = "meeting",
): Promise<TicketOrder> {
  const { data, error } = await supabase.rpc("create_ticket_order", {
    p_quantity: quantity,
    p_kind: kind,
  });
  if (error) throw error;
  await track("ticket_requested", { quantity, kind });
  return data;
}

/** 마이페이지 대시보드용 숫자. 행동으로 이어지거나 본인에게 의미 있는 것만 센다. */
export type MyStats = {
  introTickets: number;
  meetingTickets: number;
  metCount: number;
  joinedAt: string;
};

export async function myStats(): Promise<MyStats | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;

  const [{ data: profile }, introTickets, meetingTickets, { count: met }] = await Promise.all([
    supabase.from("profiles").select("created_at").eq("id", session.user.id).maybeSingle(),
    /*
      종류를 **둘 다** 센다.

      처음에는 만남 티켓만 셌다. 종류를 안 넘기면 두 종류가 한 숫자에 섞여
      "몇 장이 무엇에 쓰이는지" 를 잃기 때문이었는데, 그 대가로 소개 티켓을
      가진 사람이 자기 화면에서 `보유 티켓 0장` 을 보게 됐다(iOS 검증에서
      민수가 소개 티켓 1장을 들고 0장을 봤다). 방금 5,000원을 낸 사람에게
      0장은 결제 실패로 읽힌다.

      섞지 않고 **갈라서** 낸다 — 숫자는 둘, 각자 무엇에 쓰이는지가 붙는다.
    */
    unusedTicketCount("intro"),
    unusedTicketCount("meeting"),
    // 내가 "만났다"고 답한 만남. completed_by 에 내가 들어 있어야 한다 —
    // 상대만 답한 건 내 기록이 아니다.
    supabase
      .from("meetings")
      .select("id", { count: "exact", head: true })
      .not("completed_at", "is", null)
      .contains("completed_by", [session.user.id]),
  ]);

  if (!profile) return null;
  return {
    introTickets,
    meetingTickets,
    metCount: met ?? 0,
    joinedAt: profile.created_at,
  };
}

/**
 * 프로필 문장 생성 (Edge Function `compose-profile`).
 *
 * 모델이 가입자의 답변으로 한 줄 소개 후보 3개와 소개글 1편을 씁니다.
 * 키를 클라이언트에 둘 수 없어 서버를 거칩니다(빌드 시점에 VITE_* 가 정적으로
 * 치환되므로 번들에 문자열로 박힙니다).
 *
 * **실패하면 던지지 않고 null 을 돌려줍니다.** 부르는 쪽은 규칙 기반 초안을
 * 이미 손에 들고 있고, 문장이 더 좋아지지 않았다고 가입을 막을 이유가 없습니다.
 * 모델이 거절했든, 시간이 초과됐든, 키가 없든 화면은 같게 동작합니다.
 */
// ─────────────────────── 화면 속 알림 (s55) ───────────────────────

export type MyNotification = Database["public"]["Functions"]["my_notifications"]["Returns"][number];

export async function myNotifications(limit = 50): Promise<MyNotification[]> {
  const { data, error } = await supabase.rpc("my_notifications", { p_limit: limit });
  if (error) throw error;
  return data ?? [];
}

export async function unreadNotificationCount(): Promise<number> {
  const { data, error } = await supabase.rpc("unread_notification_count");
  if (error) throw error;
  return data ?? 0;
}

export async function markNotificationsRead(ids: string[]): Promise<void> {
  const { error } = await supabase.rpc("mark_displayed_notifications_read", { p_ids: ids });
  if (error) throw error;
}

// ─────────────────────── 휴대폰 인증 (s54) ───────────────────────

export type PhoneCodeResult = { phone: string; sent: boolean; devCode?: string };

/** 서버가 정한 거절 사유 → 화면 문장. */
export function phoneErrorMessage(reason: string | undefined) {
  switch (reason) {
    case "invalid phone":
      return "휴대폰 번호를 다시 확인해 주세요.";
    case "phone in use":
      return "이미 다른 계정에서 인증한 번호예요.";
    case "too soon":
      return "1분 뒤에 다시 받을 수 있어요.";
    case "daily limit":
      return "오늘은 더 받을 수 없어요. 내일 다시 시도해 주세요.";
    case "wrong code":
      return "인증번호가 맞지 않아요.";
    case "code expired":
      return "인증번호가 만료됐어요. 다시 받아 주세요.";
    case "not configured":
      return "지금은 문자를 보낼 수 없어요. 잠시 후 다시 시도해 주세요.";
    case "dev bypass disabled":
      return "로컬 Edge의 DEV_AUTH_BYPASS=true 설정을 확인해 주세요.";
    default:
      return "인증하지 못했어요. 잠시 후 다시 시도해 주세요.";
  }
}

/** 인증번호 문자를 보낸다(Edge Function phone-otp). 실패하면 사유 문자열로 throw. */
export async function sendPhoneCode(phone: string): Promise<PhoneCodeResult> {
  const { data, error } = await supabase.functions.invoke<PhoneCodeResult>("phone-otp", {
    body: { phone, bypass: LOCAL_DEV_AUTH_BYPASS },
  });
  if (error) {
    // FunctionsHttpError 는 응답 본문을 context 에 들고 있다.
    let reason: string | undefined;
    try {
      reason = (await (error as { context?: Response }).context?.json())?.error;
    } catch {
      reason = undefined;
    }
    throw new Error(reason ?? "send failed");
  }
  return data!;
}

export async function verifyPhoneCode(phone: string, code: string): Promise<Profile> {
  const { data, error } = await supabase.rpc("verify_phone_code", { p_phone: phone, p_code: code });
  if (error) {
    const known = ["wrong code", "code expired", "phone in use"].find((k) =>
      error.message?.includes(k),
    );
    throw new Error(known ?? "verify failed");
  }
  // 실패 횟수를 보존하려고 SQL은 틀린 코드에 NULL composite를 반환한다.
  // PostgREST는 이를 null이 아닌 모든 필드가 null인 객체로 직렬화할 수 있다.
  // 실제로 확인된 번호와 인증 시각이 있어야 화면도 다음 단계로 진행한다.
  if (!data?.id || !data.phone_verified_at || data.phone !== phone) throw new Error("wrong code");
  return data as Profile;
}

export type ComposedProfile = {
  headlines: string[];
  intro: string;
  evidence?: { sourceField: string; quote: string }[];
  /** 가입자 답변·생성 문장 자체는 남기지 않는 최소 운영 계측값. */
  meta?: {
    model: string;
    promptVersion: string;
    inputTokens: number;
    outputTokens: number;
    runId: number;
  };
};

export type StoryAnalysis = {
  facts: { text: string; sourceIds: string[] }[];
  summary: { text: string; sourceIds: string[] }[];
  contradictions: string[];
  followupIds: string[];
};

export type StoryGenerationResult =
  | { status: "success"; analysis: StoryAnalysis; sourceHash: string; requestId: string }
  | {
      status: "success";
      story: import("@/lib/profileStory").ProfileStoryV3;
      privateCoach?: import("../../supabase/functions/_shared/profile-team").ProfileAdvice | null;
      runId: number;
      requestId: string;
    }
  | { status: "needs_input"; questionIds: string[] }
  | { status: "error"; code: string; retryable: boolean; requestId?: string };

export async function generateProfileStory(input: {
  mode: "analyze" | "compose";
  episode?: { section: string; rhythm?: string; version?: 2 };
  answers: Record<string, string>;
  choices: Record<string, string[]>;
  choiceCustom?: Record<string, string>;
  followups: Record<string, string>;
  publicIds: string[];
  smoking?: string;
  drinking?: string;
}): Promise<StoryGenerationResult> {
  try {
    const { data, error } = await supabase.functions.invoke<StoryGenerationResult>(
      "compose-profile-v3",
      {
        body: { ...input, transferVersion: AI_TRANSFER_VERSION },
        timeout: input.mode === "analyze" ? 30_000 : 100_000,
      },
    );
    if (error) {
      const context = (error as { context?: Response }).context;
      const response =
        context && typeof context.json === "function"
          ? await context.json().catch(() => null)
          : null;
      if (response?.status === "error" || response?.status === "needs_input") return response;
      return { status: "error", code: "provider_unavailable", retryable: true };
    }
    if (data?.status === "success" || data?.status === "needs_input" || data?.status === "error")
      return data;
    return { status: "error", code: "invalid_output", retryable: true };
  } catch {
    return { status: "error", code: "provider_unavailable", retryable: true };
  }
}

/** Records only the disposition of an AI draft, never its source or generated text. */
export async function recordMyAiDecision(
  runId: number,
  decision: "accepted" | "edited" | "discarded",
): Promise<void> {
  const { error } = await supabase.rpc("record_my_ai_decision", {
    p_run_id: runId,
    p_decision: decision,
  });
  if (error) throw error;
}

export async function composeProfile(input: {
  job?: string | null;
  /** 인터뷰 ①② (s52). 소개장의 뼈대가 되는 본인 문장. */
  eveningNote?: string;
  knownAs?: string;
  interests: { label: string; note?: string }[];
  matchTags: string[];
  matchNote?: string;
  topics: string[];
  topicNote?: string;
  followups?: { question: string; answer: string }[];
}): Promise<ComposedProfile | null> {
  try {
    const { data, error } = await supabase.functions.invoke<ComposedProfile>("compose-profile", {
      body: { ...input, transferVersion: AI_TRANSFER_VERSION },
    });
    if (error || !data?.headlines?.length || !data?.intro) return null;
    return data;
  } catch {
    return null;
  }
}

export async function selectProfileFollowups(input: {
  eveningNote?: string;
  knownAs?: string;
  topicNote?: string;
}): Promise<{ ids: string[]; topics: string[] } | null> {
  try {
    const { data, error } = await supabase.functions.invoke<{
      ids: string[];
      topics: string[];
    }>("compose-profile", {
      body: { ...input, mode: "followups", transferVersion: AI_TRANSFER_VERSION },
    });
    if (error || !data || !Array.isArray(data.ids) || !Array.isArray(data.topics)) return null;
    return data;
  } catch {
    return null;
  }
}

/** 상품 목록. 가격은 서버가 정한다 — 클라이언트에 두면 서버와 어긋난다. */
export type TicketBundle = { quantity: number; amount: number };

export async function ticketBundles(kind: TicketKind = "meeting"): Promise<TicketBundle[]> {
  const { data, error } = await supabase.rpc("ticket_bundles", { p_kind: kind });
  if (error) throw error;
  return data ?? [];
}

/**
 * 잠시 쉬기. 새 소개·평가 대상에서만 빠진다 — 진행 중인 요청·약속은 그대로다.
 * 상대가 이미 티켓을 썼다면 그 사람의 돈이 걸려 있으므로 내가 쉬겠다고
 * 그 약속을 깰 수는 없다.
 */
export async function setPaused(on: boolean): Promise<Profile> {
  const { data, error } = await supabase.rpc("set_paused", { p_on: on });
  if (error) throw error;
  return data as Profile;
}

/**
 * 탈퇴. 진행 중 약속을 취소하고 **상대 티켓을 환불한 뒤** 내가 쓴 것과 신원
 * 정보를 지운다. 거래 기록은 남는다(보존 의무 + 환불 근거).
 *
 * 사진 파일은 **RPC 보다 먼저** 지운다. RPC 가 먼저 돌면 photo_url 이 null 이
 * 되고 계정이 withdrawn 이 되어, 그 뒤에는 Storage 정책이 우리를 막는다 —
 * 순서가 곧 지워지느냐 마느냐다. 파일 삭제가 실패해도 탈퇴 자체는 진행한다.
 */
export async function withdrawAccount(reason?: string): Promise<void> {
  // The Auth user itself is intentionally retained after withdrawal. Remove
  // the provider identity first so Kakao email/member ID are erased with it.
  const { error: unlinkError } = await supabase.rpc("unlink_my_kakao_identity");
  if (unlinkError) throw unlinkError;

  try {
    await deleteMyPhotos();
  } catch {
    // 파일을 못 지웠다고 탈퇴를 막지 않는다. 계정 정리가 우선이다.
  }
  const { error } = await supabase.rpc("withdraw_account", { p_reason: reason });
  if (error) throw error;
  // DB는 모든 기기 토큰을 파기하고, 여기서는 이 기기의 저장 토큰도 지운다.
  await signOut();
}

/**
 * 만남 요청 거절 (여성). 상대의 만남 티켓을 **즉시** 환불하고 영구 배제한다.
 *
 * 지금까지 거절하는 방법은 24시간 방치뿐이었다. 그 24시간 동안 상대의
 * 30,000원이 묶여 있었고, 거절하는 쪽은 "답을 안 하는 것" 말고는 답이 없었다.
 */
export async function declineMeeting(meetingId: string, reason?: string): Promise<void> {
  const { error } = await supabase.rpc("decline_meeting", {
    p_meeting_id: meetingId,
    p_reason: reason,
  });
  if (error) throw error;
  // 이벤트는 RPC 안에서 남긴다(events.meeting_declined). 여기서 또 부르면 두 번 센다.
}

/** 후기 요청 메일 수신 여부. 만남 진행 알림은 끌 수 없다(상대의 환불 기한이 걸려 있다). */
export async function setFeedbackEmails(on: boolean): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("로그인이 필요합니다.");
  const { error } = await supabase
    .from("profiles")
    .update({ feedback_emails: on })
    .eq("id", session.user.id);
  if (error) throw error;
}

export async function getRequestReminderPreference(): Promise<boolean> {
  const { data, error } = await supabase.rpc("my_notification_preferences");
  if (error) throw error;
  const enabled = (data as { request_reminders?: unknown } | null)?.request_reminders;
  if (typeof enabled !== "boolean") throw new Error("알림 설정을 확인할 수 없습니다.");
  return enabled;
}

export async function setRequestReminderPreference(enabled: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_my_request_reminders", { p_enabled: enabled });
  if (error) throw error;
}

/** 로그인 이메일과 분리된 개인 알림 메일로 확인 코드를 보낸다. */
export async function requestNotificationEmail(email: string): Promise<string> {
  const { data, error } = await supabase.rpc("request_notification_email", {
    p_email: email.trim().toLowerCase(),
  });
  if (error) {
    if (error.message.includes("too recently")) {
      throw new Error("코드를 보낸 지 얼마 되지 않았습니다. 잠시 후 다시 시도해 주세요.");
    }
    if (error.message.includes("invalid email")) {
      throw new Error("이메일 주소를 다시 확인해 주세요.");
    }
    throw error;
  }

  // 운영은 DB cron 이 아웃박스를 5분마다 비운다. 로컬에는 Vault 키를 두지 않아
  // cron 이 의도적으로 쉬므로, 개발환경에서만 함수를 바로 깨워 Mailpit으로 보낸다.
  if (LOCAL_DEV_AUTH_BYPASS) {
    const { error: dispatchError } = await supabase.functions.invoke("send-notifications", {
      body: {},
    });
    if (dispatchError) {
      throw new Error("로컬 알림 발송기를 실행하지 못했습니다. 개발 서버 상태를 확인해 주세요.");
    }
  }
  return data;
}

/** 개인 알림 메일에 도착한 6자리 코드를 확인한다. */
export async function verifyNotificationEmail(code: string): Promise<void> {
  const { data, error } = await supabase.rpc("verify_notification_email", {
    p_code: code.trim(),
  });
  if (error) throw error;
  if (!data) throw new Error("코드가 맞지 않거나 만료되었습니다. 새 코드를 받아 주세요.");
}

/** 현재 모드에서 아직 처리되지 않은 내 주문. */
export async function myPendingTicketOrder(
  kind?: TicketKind,
  paymentRequired?: boolean,
): Promise<TicketOrder | null> {
  let q = supabase.from("ticket_orders").select("*").eq("state", "pending");
  if (kind) q = q.eq("kind", kind);
  if (paymentRequired !== undefined) q = q.eq("payment_required", paymentRequired);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getTicketOrder(orderId: string): Promise<TicketOrder | null> {
  const { data, error } = await supabase
    .from("ticket_orders")
    .select("*")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function myPaidTicketOrders(): Promise<TicketOrder[]> {
  const { data, error } = await supabase
    .from("ticket_orders")
    .select("*")
    .eq("payment_required", true)
    .in("state", ["confirmed", "canceling", "canceled"])
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function confirmTicketPayment(
  orderId: string,
  paymentKey: string,
  amount: number,
): Promise<void> {
  const { error } = await supabase.functions.invoke("confirm-ticket-payment", {
    body: { orderId, paymentKey, amount },
  });
  if (error) throw error;
}

export async function cancelTicketPayment(orderId: string): Promise<void> {
  const { error } = await supabase.functions.invoke("cancel-ticket-payment", {
    body: { orderId },
  });
  if (error) throw error;
}

export async function unusedTicketCount(kind?: TicketKind): Promise<number> {
  let q = supabase
    .from("tickets")
    .select("*", { count: "exact", head: true })
    .eq("state", "unused")
    .gt("expires_at", new Date().toISOString());
  if (kind) q = q.eq("kind", kind);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

// ─────────────────────── 만남 조율 (F6) ───────────────────────

export async function submitMeetingPrefs(meetingId: string, prefs: MeetPrefs): Promise<Meeting> {
  const { data, error } = await supabase.rpc("submit_meeting_prefs_v2", {
    p_meeting_id: meetingId,
    p_prefs: prefs as unknown as Database["public"]["Tables"]["meetings"]["Row"]["prefs"],
  });
  if (error) throw error;
  return data;
}

export async function confirmMeeting(
  meetingId: string,
  scheduledAt: string,
  placeName: string,
  placeKind?: string,
): Promise<Meeting> {
  const { data, error } = await supabase.rpc("confirm_meeting_v2", {
    p_meeting_id: meetingId,
    p_scheduled_at: scheduledAt,
    p_place_name: placeName,
    p_place_kind: placeKind,
  });
  if (error) throw error;
  return data;
}

export async function markMet(meetingId: string): Promise<Meeting> {
  const { data, error } = await supabase.rpc("mark_met", { p_meeting_id: meetingId });
  if (error) throw error;
  return data;
}

export async function getMeetingByIntro(introId: string): Promise<Meeting | null> {
  const { data, error } = await supabase
    .from("meetings")
    .select("*")
    .eq("intro_id", introId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function getMeeting(meetingId: string): Promise<Meeting | null> {
  const { data, error } = await supabase
    .from("meetings")
    .select("*")
    .eq("id", meetingId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** 이 만남의 상대(= 나 아닌 당사자) 프로필. */
export async function getMeetingCounterpart(meeting: Meeting): Promise<PublicProfile | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;

  const { data: intro, error } = await supabase
    .from("intros")
    .select("male_id, female_id")
    .eq("id", meeting.intro_id)
    .maybeSingle();
  if (error) throw error;
  if (!intro) return null;

  const counterpartId = intro.male_id === session.user.id ? intro.female_id : intro.male_id;
  return getProfile(counterpartId);
}

export type MeetingRequest = {
  meeting: Meeting;
  candidate: PublicProfile;
  reason: string | null;
  reason_origin: string | null;
  deadline_at: string;
  localDeadline: number;
};

/**
 * 여성이 답을 보내야 하는 만남 요청 **전부**.
 *
 * 불변식 2(`intros_one_open_per_male`)는 **남성 기준** 부분 유니크 인덱스다 —
 * `female_id` 에는 제약이 없으므로 여러 남성이 같은 여성에게 동시에 티켓을 쓸 수 있다.
 * 예전 구현은 `.maybeSingle()` 이라 2건 이상이면 PGRST116 을 던졌고, 여성 홈이
 * "불러오는 중"에서 멈춘 채 남성들의 티켓만 24시간 뒤 자동 환불됐다.
 *
 * 오래 기다린 요청이 먼저다 — 환불 기한이 먼저 닥치기 때문이다.
 */
export async function listMeetingsAwaitingMyPrefs(
  expectedActor?: string,
): Promise<MeetingRequest[]> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return [];
  if (expectedActor && session.user.id !== expectedActor)
    throw new Error("로그인한 계정이 바뀌었어요.");

  const { data: intros, error: introErr } = await supabase
    .from("intros")
    .select("id, male_id, reason, reason_origin")
    .eq("female_id", session.user.id)
    .is("closed_at", null);
  if (introErr) throw introErr;
  if (!intros?.length) return [];

  const { data: meetings, error: meetingErr } = await supabase
    .from("meetings")
    .select("*")
    .in(
      "intro_id",
      intros.map((i) => i.id),
    )
    .is("prefs_submitted_at", null)
    .is("cancelled_at", null)
    .is("completed_at", null)
    .order("created_at", { ascending: true });
  if (meetingErr) throw meetingErr;
  if (!meetings?.length) return [];

  const maleByIntro = new Map(intros.map((i) => [i.id, i.male_id]));
  const introById = new Map(intros.map((i) => [i.id, i]));
  // 건별로 getProfile 을 돌면 N+1 이 된다(진단 PERF-3). 한 번에 모아 온다.
  const [profiles, { deadlineResult, receivedAt }] = await Promise.all([
    getProfiles(
      meetings.flatMap((m) => {
        const id = maleByIntro.get(m.intro_id);
        return id ? [id] : [];
      }),
    ),
    supabase
      .rpc("my_request_deadlines")
      .then((deadlineResult) => ({ deadlineResult, receivedAt: Date.now() })),
  ]);
  if (deadlineResult.error) throw deadlineResult.error;
  const deadlineByMeeting = new Map(
    (deadlineResult.data ?? []).map((row) => [row.meeting_id, row]),
  );

  return meetings.flatMap((meeting) => {
    const maleId = maleByIntro.get(meeting.intro_id);
    const candidate = maleId ? profiles.get(maleId) : undefined;
    const deadline = deadlineByMeeting.get(meeting.id);
    // A concurrent reply/cancellation can remove the authoritative deadline after the first read.
    if (!deadline?.deadline_at || !deadline.as_of) return [];
    const localDeadline =
      receivedAt + (Date.parse(deadline.deadline_at) - Date.parse(deadline.as_of));
    return candidate && Number.isFinite(localDeadline)
      ? [
          {
            meeting,
            candidate,
            reason: introById.get(meeting.intro_id)?.reason ?? null,
            reason_origin: introById.get(meeting.intro_id)?.reason_origin ?? null,
            deadline_at: deadline.deadline_at,
            localDeadline,
          },
        ]
      : [];
  });
}

export type ActiveMeeting = { meeting: Meeting; counterpart: PublicProfile };

/**
 * 진행 중인 내 만남 **전부** (대화가 열린 것 = 만남 확정 완료, S7).
 *
 * 남성은 불변식 2 때문에 항상 0~1건이지만, 여성은 여러 남성에게 동시에 요청을
 * 받을 수 있어 N건이 될 수 있다. 예전 구현은 `.limit(1)` 이라 던지지는 않았지만
 * **나머지를 조용히 숨겼다** — 열려 있는 대화가 사라져 보이는 셈이다.
 *
 * 최근 것이 위로 온다.
 */
export async function listMyActiveMeetings(
  confirmedOnly = true,
  expectedUserId?: string,
): Promise<ActiveMeeting[]> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return [];

  const { data: intros, error: introErr } = await supabase
    .from("intros")
    .select("id, male_id, female_id")
    .or(`male_id.eq.${session.user.id},female_id.eq.${session.user.id}`);
  if (introErr) throw introErr;
  if (!intros?.length) return [];

  if (expectedUserId && session.user.id !== expectedUserId) throw new Error("account changed");
  let meetingQuery = supabase
    .from("meetings")
    .select("*")
    .in(
      "intro_id",
      intros.map((i) => i.id),
    )
    .is("cancelled_at", null)
    .order("created_at", { ascending: false });
  if (confirmedOnly) meetingQuery = meetingQuery.not("confirmed_at", "is", null);
  const { data: meetings, error: meetingErr } = await meetingQuery;
  if (meetingErr) throw meetingErr;
  if (!meetings?.length) return [];

  const introById = new Map(intros.map((i) => [i.id, i]));
  const counterpartOf = (introId: string) => {
    const intro = introById.get(introId);
    if (!intro) return null;
    return intro.male_id === session.user.id ? intro.female_id : intro.male_id;
  };

  const profiles = await getProfiles(
    meetings.flatMap((m) => {
      const id = counterpartOf(m.intro_id);
      return id ? [id] : [];
    }),
  );

  return meetings.flatMap((meeting) => {
    const id = counterpartOf(meeting.intro_id);
    const counterpart = id ? profiles.get(id) : undefined;
    return counterpart ? [{ meeting, counterpart }] : [];
  });
}

// ─────────────────────── 채팅 (F7) ───────────────────────
// 게이트는 RLS 가 판정한다(is_channel_open). 여기서 열고 닫는 로직을 흉내내지 않는다 —
// 그게 진단에서 뚫렸던 방식이다. INSERT/SELECT 가 그냥 실패하면 그것이 곧 게이트다.

export async function listMessages(meetingId: string, channel: MsgChannel): Promise<Message[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("meeting_id", meetingId)
    .eq("channel", channel)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data.reverse();
}

export async function sendMessage(
  meetingId: string,
  channel: MsgChannel,
  body: string,
): Promise<Message> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error("로그인이 필요합니다.");

  const { data, error } = await supabase
    .from("messages")
    .insert({ meeting_id: meetingId, sender_id: session.user.id, channel, body })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** 채널이 지금 실제로 열려 있는지. 낙관적 UI 판단용 — 최종 판정은 항상 INSERT 실패 여부다. */
export function isChannelOpenNow(meeting: Meeting, channel: MsgChannel): boolean {
  if (meeting.cancelled_at) return false;
  if (channel === "coord") return meeting.confirmed_at != null;
  return (
    meeting.private_opens_at != null && new Date(meeting.private_opens_at).getTime() <= Date.now()
  );
}

// ─────────────────────── 피드백 (F9) ───────────────────────

export async function submitFeedback(
  meetingId: string,
  met: boolean,
  result?: string,
  body?: string,
  preference?: Exclude<IntroPriority, "any">,
  reasonFit?: "yes" | "partly" | "no" | "unsure",
  arrange = false,
) {
  const { error } = await supabase.rpc("submit_date_review", {
    p_meeting_id: meetingId,
    p_met: met,
    p_result: result ?? (met ? "again" : "noshow"),
    p_arrange: met && result === "again" && arrange,
    p_body: body,
    p_preference: preference,
    p_reason_fit: reasonFit,
  });
  if (error) {
    if (error.message.includes("feedback already submitted"))
      throw new Error("이미 후기를 남기셨어요. 홈에서 확인해 주세요.");
    if (error.message.includes("meeting_not_yet_eligible"))
      throw new Error("만남이 지난 뒤 후기를 남길 수 있어요. 약속 상태를 확인해 주세요.");
    throw new Error("후기를 저장하지 못했어요. 다시 시도해 주세요.");
  }
}

// ─────────────────────── 노쇼 (P4) ───────────────────────

export type NoShowReport = Database["public"]["Tables"]["no_show_reports"]["Row"];

/** 노쇼 신고. 이것만으로는 아무 제재도 일어나지 않는다 — 상대 확인을 거친다. */
export async function reportNoShow(meetingId: string): Promise<NoShowReport> {
  const { data, error } = await supabase.rpc("report_no_show", { p_meeting_id: meetingId });
  if (error) throw error;
  return data;
}

/** 피고발자의 응답. admit=true 면 즉시 확정(제명), false 면 기각. */
export async function respondNoShow(reportId: string, admit: boolean): Promise<NoShowReport> {
  const { data, error } = await supabase.rpc("respond_no_show", {
    p_report_id: reportId,
    p_admit: admit,
  });
  if (error) throw error;
  return data;
}

/** 나에게 접수된(내가 피고발자인) 대기 중 신고. 없으면 null. */
export async function myPendingNoShowReport(): Promise<NoShowReport | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from("no_show_reports")
    .select("*")
    .eq("accused_id", session.user.id)
    .eq("state", "pending")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// ─────────────────────── 계측 (F10) ───────────────────────

export async function track(name: string, props: Record<string, unknown> = {}) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  await supabase.from("events").insert({
    user_id: session?.user.id ?? null,
    name,
    props: props as Database["public"]["Tables"]["events"]["Row"]["props"],
  });
}

// ─────────────────────── 신고 · 차단 (S16) ───────────────────────

export type ContentReport = Database["public"]["Tables"]["content_reports"]["Row"];
export type ReportKind = Database["public"]["Enums"]["report_kind"];

/**
 * 상대를 차단한다. **되돌릴 수 없다.**
 *
 * 서버에서 두 가지가 함께 일어난다 — 영구 배제(다시 소개되지 않음)와 진행 중인
 * 만남 취소. 티켓은 환불되지 않는다. 끊는 비용은 끊는 쪽이 진다.
 */
export async function blockUser(targetId: string, reason?: string): Promise<void> {
  const { error } = await supabase.rpc("block_user", {
    p_target: targetId,
    p_reason: reason ?? undefined,
  });
  if (error) throw error;
}

/**
 * 콘텐츠를 신고한다. 차단 효과가 즉시 함께 난다.
 *
 * 환불은 여기서 일어나지 않는다 — 운영자가 인정했을 때만이다. 화면에서 환불을
 * 약속하지 않도록 주의한다.
 */
export async function reportContent(
  targetId: string,
  kind: ReportKind,
  detail: string,
  messageId?: string,
): Promise<ContentReport> {
  const { data, error } = await supabase.rpc("report_content", {
    p_target: targetId,
    p_kind: kind,
    p_detail: detail,
    p_message_id: messageId ?? undefined,
  });
  if (error) throw error;
  return data as ContentReport;
}
