import { useState } from "react";
import { AlertCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  carrierIdentityError,
  isRegisteredIdentity,
  startCarrierIdentity,
} from "@/lib/carrierIdentity";
import { BUSINESS } from "@/lib/policy";
import { isNative } from "@/lib/native";

export function CarrierIdentityForm({
  onVerified,
  verifyIdentity = startCarrierIdentity,
  onRegistered,
}: {
  onVerified: (birth: string) => void | Promise<void>;
  verifyIdentity?: () => Promise<string>;
  onRegistered?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      const birth = await verifyIdentity();
      await onVerified(birth);
    } catch (cause) {
      if (onRegistered && isRegisteredIdentity(cause)) onRegistered();
      else setError(carrierIdentityError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-muted-foreground">
        번호와 생년월일은 상대에게 보이지 않아요. 인증 문자에는 애프터 운영사 ‘{BUSINESS.name}’가
        표시될 수 있어요.
      </p>
      {isNative ? (
        <p className="text-sm text-muted-foreground">
          앱 내 본인확인은 준비 중입니다. 웹에서 먼저 확인해 주세요.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
      <Button className="w-full" size="lg" disabled={busy || isNative} onClick={verify}>
        {busy ? "확인 중…" : "본인·성인 확인하기"}
      </Button>
    </div>
  );
}
