import { useQuery } from "@tanstack/react-query";

import { supabase } from "./supabase";

export const SMS_CONSENT_VERSION = "member-sms-v1";

export type SmsPreference = {
  /** 운영자가 회원 문자를 켰고, 확인된 휴대폰 번호가 있다 */
  available: boolean;
  /** 회원이 받기로 골랐다. 고르기 전에는 거짓이다 */
  allowed: boolean;
};

export async function getSmsPreference(): Promise<SmsPreference> {
  const { data, error } = await supabase.rpc("my_sms_preference");
  if (error) throw error;
  const row = data as { available?: unknown; allowed?: unknown } | null;
  if (typeof row?.available !== "boolean" || typeof row.allowed !== "boolean")
    throw new Error("문자 설정을 확인할 수 없습니다.");
  return { available: row.available, allowed: row.allowed };
}

export async function setSmsPreference(allowed: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_my_sms_preference", {
    p_allowed: allowed,
    p_version: SMS_CONSENT_VERSION,
  });
  if (error) throw error;
}

export const smsPreferenceKey = (owner: string) => ["sms-preference", owner] as const;

export function useSmsPreference(owner: string, enabled = true) {
  return useQuery({
    queryKey: smsPreferenceKey(owner),
    queryFn: getSmsPreference,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}
