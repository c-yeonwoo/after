// 운영자 문자 발송의 판단 부분. 네트워크와 DB 를 주입받아 테스트에서 실제 발송 없이 돌린다.
import { operatorSmsText, type OperatorSms } from "../_shared/operator-sms-copy.ts";
import type { SolapiResult } from "../_shared/solapi.ts";

export type ClaimedSms = OperatorSms & { id: string; lease_token: string };
export type SmsOutcome = {
  state: "submitted" | "failed" | "unknown";
  error: string | null;
  ref: string | null;
  retryable: boolean;
};

const failed = (error: string, retryable = false, ref: string | null = null): SmsOutcome => ({
  state: "failed",
  error,
  ref,
  retryable,
});
const unknown = (error: string, ref: string | null = null): SmsOutcome => ({
  state: "unknown",
  error,
  ref,
  retryable: false,
});

/** 접수 여부가 분명하지 않으면 unknown 이다. unknown 은 다시 보내지 않는다. */
export function classifySolapi(result: SolapiResult): SmsOutcome {
  const code = result.code?.replace(/[^a-zA-Z0-9_]/g, "_") ?? "no_code";
  if (result.status >= 500) return unknown(`http_${result.status}`, result.ref);
  if (!result.ok) return failed(`${result.status}_${code}`, result.status === 429, result.ref);
  // 2000 접수, 3000 이통사 접수, 4000 수신 완료. 코드가 없으면 HTTP 성공을 믿는다.
  if (result.code && !["2000", "3000", "4000"].includes(result.code))
    return failed(`solapi_${code}`, false, result.ref);
  return { state: "submitted", error: null, ref: result.ref, retryable: false };
}

export async function deliverOperatorSms(
  sms: ClaimedSms,
  deps: {
    phones: Record<OperatorSms["target"], string | null>;
    /** 솔라피 시크릿이 없으면 null */
    send: ((message: { to: string; text: string; type: "SMS" }) => Promise<SolapiResult>) | null;
  },
): Promise<SmsOutcome> {
  if (!deps.send) return failed("solapi_not_configured");
  const to = deps.phones[sms.target];
  if (!to) return failed(`${sms.target}_phone_missing`);
  try {
    return classifySolapi(await deps.send({ to, text: operatorSmsText(sms), type: "SMS" }));
  } catch {
    return unknown("no_response");
  }
}
