// 운영자 문자 발송의 판단 부분. 네트워크와 DB 를 주입받아 테스트에서 실제 발송 없이 돌린다.
import { operatorSmsText, type OperatorSms } from "../_shared/operator-sms-copy.ts";
import { classifySolapi, failedSms, unknownSms, type SmsOutcome } from "../_shared/sms-outcome.ts";
import type { SolapiResult } from "../_shared/solapi.ts";

export type ClaimedSms = OperatorSms & { id: string; lease_token: string };

export async function deliverOperatorSms(
  sms: ClaimedSms,
  deps: {
    phones: Record<OperatorSms["target"], string | null>;
    /** 솔라피 시크릿이 없으면 null */
    send: ((message: { to: string; text: string; type: "SMS" }) => Promise<SolapiResult>) | null;
  },
): Promise<SmsOutcome> {
  if (!deps.send) return failedSms("solapi_not_configured");
  const to = deps.phones[sms.target];
  if (!to) return failedSms(`${sms.target}_phone_missing`);
  try {
    return classifySolapi(await deps.send({ to, text: operatorSmsText(sms), type: "SMS" }));
  } catch {
    return unknownSms("no_response");
  }
}
