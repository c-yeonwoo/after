import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { PreferenceToggle } from "@/components/app/PreferenceToggle";
import { Button } from "@/components/ui/button";
import { setSmsPreference, smsPreferenceKey, useSmsPreference } from "@/lib/smsPreference";

/**
 * 「문자로도 받기」. 운영자가 회원 문자를 켠 동안에만 보인다.
 * 이미 받기로 한 회원에게는 꺼진 뒤에도 보여서 언제든 철회할 수 있다.
 */
export function SmsPreference({ owner }: { owner: string }) {
  const client = useQueryClient();
  const preference = useSmsPreference(owner);
  const [busy, setBusy] = useState(false);
  if (preference.isError)
    return (
      <div role="alert" className="mt-3 text-xs text-destructive">
        문자 설정을 확인할 수 없습니다.
        <Button variant="ghost" size="sm" onClick={() => void preference.refetch()}>
          다시 확인
        </Button>
      </div>
    );
  const value = preference.data;
  if (!value || (!value.available && !value.allowed)) return null;
  return (
    <PreferenceToggle
      label="문자로도 받기 (선택)"
      description="새 소개나 프로필 · 만남 요청 · 참석 확인을 가입할 때 확인한 휴대폰 번호로 알려드려요. 이 세 가지에만 쓰고, 이름이나 약속 내용은 문자에 넣지 않아요. 받지 않아도 이용에는 차이가 없고, 언제든 끌 수 있어요."
      checked={value.allowed}
      disabled={busy || (!value.available && !value.allowed)}
      onCheckedChange={async (next) => {
        setBusy(true);
        try {
          await setSmsPreference(next);
          client.setQueryData(smsPreferenceKey(owner), { ...value, allowed: next });
          toast.success(next ? "이제 문자로도 알려드려요." : "문자로 알리지 않을게요.");
        } catch {
          toast.error("설정을 바꾸지 못했어요. 다시 시도해 주세요.");
          void preference.refetch();
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}
