// 솔라피 응답을 발송 결과로 옮긴다. 운영자 문자와 회원 문자가 함께 쓴다.
import type { SolapiResult } from "./solapi.ts";

export type SmsOutcome = {
  state: "submitted" | "failed" | "unknown";
  error: string | null;
  ref: string | null;
  retryable: boolean;
};

export const failedSms = (
  error: string,
  retryable = false,
  ref: string | null = null,
): SmsOutcome => ({
  state: "failed",
  error,
  ref,
  retryable,
});
export const unknownSms = (error: string, ref: string | null = null): SmsOutcome => ({
  state: "unknown",
  error,
  ref,
  retryable: false,
});

/** 접수 여부가 분명하지 않으면 unknown 이다. unknown 은 다시 보내지 않는다. */
export function classifySolapi(result: SolapiResult): SmsOutcome {
  const code = result.code?.replace(/[^a-zA-Z0-9_]/g, "_") ?? "no_code";
  if (result.status >= 500) return unknownSms(`http_${result.status}`, result.ref);
  if (!result.ok) return failedSms(`${result.status}_${code}`, result.status === 429, result.ref);
  // 2000 접수, 3000 이통사 접수, 4000 수신 완료. 코드가 없으면 HTTP 성공을 믿는다.
  if (result.code && !["2000", "3000", "4000"].includes(result.code))
    return failedSms(`solapi_${code}`, false, result.ref);
  return { state: "submitted", error: null, ref: result.ref, retryable: false };
}
