import { carrierIdentityEnabled } from "@/lib/carrierIdentity";

/**
 * 무엇을 확인했고 무엇을 본인이 적었는지 나눠 적는다.
 * 확인했다고 적는 세 가지는 소개 자격(eligible_profiles)이 실제로 요구하는 것뿐이다.
 * 나이·이름은 통신사 본인확인을 켰을 때만 확인한 것이 된다.
 */
export const PROFILE_CHECKED = carrierIdentityEnabled
  ? "통신사 본인확인 · 휴대폰 번호 · 운영팀의 사진 검토"
  : "이메일 · 휴대폰 번호 · 운영팀의 사진 검토";
export const PROFILE_WRITTEN = carrierIdentityEnabled
  ? "직업 · 지역 · 소개와 답변"
  : "이름 · 나이 · 직업 · 지역 · 소개와 답변";

/** 카드처럼 좁은 자리에서 쓰는 한 줄. */
export const PROFILE_BASIS_LINE = carrierIdentityEnabled
  ? "본인확인과 사진 검토를 마친 회원이에요. 직업과 소개는 본인이 적었어요."
  : "이메일·휴대폰 확인과 사진 검토를 마친 회원이에요. 나이와 직업은 본인이 적었어요.";
