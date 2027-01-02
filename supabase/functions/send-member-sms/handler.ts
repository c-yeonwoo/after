// 회원 문자 발송의 판단 부분. 네트워크와 DB 를 주입받아 테스트에서 실제 발송 없이 돌린다.
import { memberSmsText, type MemberSmsKind } from "../_shared/member-sms-copy.ts";
import { classifySolapi, failedSms, unknownSms, type SmsOutcome } from "../_shared/sms-outcome.ts";
import { normalizeKoreanMobile, type SolapiResult } from "../_shared/solapi.ts";

export type ClaimedMemberSms = {
  id: string;
  kind: MemberSmsKind;
  phone: string;
  lease_token: string;
};

export async function deliverMemberSms(
  sms: ClaimedMemberSms,
  /** 솔라피 시크릿이 없으면 null */
  send: ((message: { to: string; text: string; type: "SMS" }) => Promise<SolapiResult>) | null,
): Promise<SmsOutcome> {
  if (!send) return failedSms("solapi_not_configured");
  const to = normalizeKoreanMobile(sms.phone);
  if (!to) return failedSms("phone_invalid");
  try {
    return classifySolapi(await send({ to, text: memberSmsText(sms.kind), type: "SMS" }));
  } catch {
    return unknownSms("no_response");
  }
}
