import { launchHostedIdentity, type IdentityLaunch } from "./hostedIdentity";
import { supabase } from "@/lib/supabase";

/** 공급자 계약/시크릿 및 DB 게이트 검증 전에는 빌드에서 열지 않는다. */
export const carrierIdentityEnabled = import.meta.env.VITE_CARRIER_IDENTITY_ENABLED === "true";

async function invoke<T>(body: Record<string, string>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>("carrier-identity", { body });
  if (error) {
    let reason = "verification unavailable";
    try {
      const payload = await (error as { context?: Response }).context?.json();
      if (typeof payload?.error === "string") reason = payload.error;
    } catch {
      // 인증기관 응답 전문과 개인정보는 화면에 내보내지 않는다.
    }
    throw new Error(reason);
  }
  return data as T;
}

export function isRegisteredIdentity(error: unknown): boolean {
  return error instanceof Error && /phone in use|identity already in use/.test(error.message);
}

export function carrierReturnError(code: string): Error {
  return Error(code === "USER_CANCEL" ? "verification cancelled" : "not verified");
}

export function carrierIdentityError(error: unknown): string {
  const reason = error instanceof Error ? error.message : "";
  if (reason === "enrollment unavailable")
    return "휴대폰 가입을 아직 열 수 없어요. 기존 계정은 그대로 두고, 운영자에게 알려주세요.";
  const refusal = /^carrier refusal ([A-Z0-9]{4})$/.exec(reason);
  if (refusal)
    return `인증기관이 요청을 받지 않았어요. 운영자에게 오류 코드 ${refusal[1]}를 알려주세요.`;
  if (reason === "carrier connection failed")
    return "인증기관에 연결하지 못했어요. 잠시 후 이 화면에서 다시 시도해 주세요.";
  const http = /^carrier HTTP ([1-5][0-9]{2})$/.exec(reason);
  if (http)
    return `인증기관에서 요청을 처리하지 못했어요. 운영자에게 응답 코드 ${http[1]}를 알려주세요.`;
  if (reason === "invalid application origin")
    return "테스트를 시작한 주소를 확인할 수 없어요. 애프터에서 받은 링크를 열어주세요.";
  if (reason === "invalid provider response")
    return "인증기관의 응답을 확인하지 못했어요. 운영자에게 알려주세요.";
  if (
    reason === "carrier registration preparation failed" ||
    reason === "carrier registration storage failed"
  )
    return "애프터가 인증 요청을 준비하지 못했어요. 운영자에게 알려주세요.";
  if (reason.includes("adult only")) return "만 19세 이상만 이용할 수 있어요.";
  if (reason.includes("identity gender mismatch"))
    return "가입 정보와 본인확인 정보가 달라요. 고객센터에서 확인해 드릴게요.";
  if (isRegisteredIdentity(error)) return "이전에 가입한 계정이 있어요.";
  if (reason === "verification cancelled") return "인증을 취소했어요. 준비되면 다시 시작해 주세요.";
  if (reason.includes("daily limit"))
    return "오늘 인증 시도 횟수를 넘었어요. 내일 다시 시도해 주세요.";
  if (reason.includes("verification expired") || reason.includes("verification attempt expired"))
    return "인증 시간이 지났어요. 다시 시작해 주세요.";
  if (reason.includes("signup expired"))
    return "가입 확인 시간이 지났어요. 처음부터 다시 진행해 주세요.";
  if (reason.includes("policy_version_mismatch"))
    return "약관이 갱신됐어요. 새로고침 후 다시 확인해 주세요.";
  if (reason.includes("not configured"))
    return "본인확인 준비 중입니다. 잠시 후 다시 시도해 주세요.";
  if (reason.includes("verification redirecting"))
    return "인증 창에서 확인을 마친 뒤 돌아와 주세요. 돌아왔다면 다시 눌러 결과를 확인해 주세요.";
  if (reason.includes("verification result mismatch"))
    return "시작한 인증과 결과가 달라요. 이 화면에서 본인확인을 다시 진행해 주세요.";
  if (reason.includes("not verified")) return "본인확인을 완료하지 못했어요. 다시 시도해 주세요.";
  return "본인확인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.";
}

const PENDING_KEY = "after-carrier-identity-id";

export async function startCarrierIdentity(): Promise<string> {
  const pending = pendingCarrierIdentity();
  if (pending) {
    try {
      return await finishCarrierIdentity(pending);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      if (
        !["not verified", "verification expired", "verification attempt expired"].includes(reason)
      )
        throw error;
      sessionStorage.removeItem(PENDING_KEY);
    }
  }
  const started = await invoke<IdentityLaunch>({ action: "start" });
  sessionStorage.setItem(PENDING_KEY, started.identityVerificationId);
  await launchHostedIdentity(started, "/verify-phone", () =>
    sessionStorage.removeItem(PENDING_KEY),
  );
  return finishCarrierIdentity(started.identityVerificationId);
}

export async function finishCarrierIdentity(id: string): Promise<string> {
  if (sessionStorage.getItem(PENDING_KEY) !== id) throw new Error("verification expired");
  const result = await invoke<{ verified: true; birth: string }>({
    action: "complete",
    identityVerificationId: id,
  });
  sessionStorage.removeItem(PENDING_KEY);
  return result.birth;
}

export function pendingCarrierIdentity(): string | null {
  return sessionStorage.getItem(PENDING_KEY);
}
