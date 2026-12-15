import { getProfile, type PublicProfile } from "./api";
import { supabase } from "./supabase";
import type { MemberIntroductionBrief } from "../../supabase/functions/_shared/member-introduction";

export { MEMBER_INTRODUCTION_VERSION } from "../../supabase/functions/_shared/member-introduction";

export type {
  MemberIntroductionBrief,
  PublicEvidence,
} from "../../supabase/functions/_shared/member-introduction";

export async function readIntroductionProfiles(owner: string, target: string) {
  const [self, other] = await Promise.all([getProfile(owner), getProfile(target)]);
  return self && other ? { self, other } : null;
}

export const introductionProfileFingerprint = async (profiles: {
  self: PublicProfile;
  other: PublicProfile;
}) => {
  const bytes = new TextEncoder().encode(JSON.stringify(profiles));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
};

export async function introduceMember(target: string, requestId: string) {
  const { data, error } = await supabase.functions.invoke<
    MemberIntroductionBrief & { code?: string }
  >("introduce-member", { body: { target, requestId, consent: true, automatic: true } });
  if (error || data?.code || !data?.portrait?.length) {
    let code = data?.code;
    if (error && "context" in error && error.context instanceof Response) {
      try {
        code = (await error.context.json()).code;
      } catch {
        /* Use the generic recovery copy. */
      }
    }
    throw new Error(code ?? "generation_failed");
  }
  return data;
}

export const memberIntroductionError = (code: string) =>
  ({
    engine_changed: "새 소개 설명을 불러오지 못했어요. 다시 준비해 주세요.",
    consent_required: "맞춤 상담 동의 상태를 설정에서 확인해 주세요.",
    disabled: "프로필 해설은 준비 중이에요. 아래 프로필을 먼저 읽어보세요.",
    unavailable: "지금은 이 프로필을 확인할 수 없어요. 소개 화면을 다시 확인해 주세요.",
    unauthorized: "로그인을 다시 확인해 주세요.",
    changed: "프로필이 바뀌었어요. 새 내용으로 다시 살펴볼게요.",
    needs_material: "아직 소개할 이야기가 짧아요. 직접 적은 답변부터 읽어보세요.",
    daily_limit: "오늘 준비 횟수를 모두 썼어요. 이미 준비한 설명은 다시 볼 수 있어요.",
    in_progress: "이미 설명을 준비 중이에요. 잠시 후 다시 확인해 주세요.",
    duplicate_request: "요청을 이미 받았어요. 잠시 후 다시 확인해 주세요.",
    quality_failed: "소개 설명의 정확성을 확인하지 못해 표시하지 않았어요.",
    not_configured: "프로필 해설을 점검하고 있어요. 잠시 후 다시 이용해 주세요.",
  })[code] ?? "설명을 마치지 못했어요. 연결을 확인하고 다시 시도해 주세요.";
