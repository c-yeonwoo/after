import { createFileRoute, Link } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { carrierIdentityError } from "@/lib/carrierIdentity";
import type { Database } from "@/lib/database.types";
import { createSignupSession } from "@/lib/signupSession";
import { StepShell } from "@/components/onboarding/StepShell";

export const Route = createFileRoute("/kcp-preview")({
  head: () => ({
    meta: [
      { title: "휴대폰 본인확인 테스트 · 애프터" },
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: DevicePreview,
});

const prefix = "after-kcp-invite";
const inviteKey = prefix + "-link";
const fingerprintKey = prefix + "-fingerprint";
function createDevice() {
  const client = createClient<Database>(
    import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_SUPABASE_ANON_KEY,
    {
      auth: {
        storageKey: prefix,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
  return createSignupSession(client, prefix, true);
}
let deviceSession: ReturnType<typeof createDevice> | undefined;
const device = () => (deviceSession ??= createDevice());
type Step = "loading" | "closed" | "consent" | "ready" | "done" | "retry";
const titles: Record<Step, string> = {
  loading: "테스트를 확인하고 있어요",
  closed: "새 테스트 링크가 필요해요",
  consent: "내 휴대폰으로 본인확인",
  ready: "내 휴대폰으로 본인확인",
  done: "본인·성인 확인을 마쳤어요",
  retry: "인증 결과를 확인해 주세요",
};

function DevicePreview() {
  const [step, setStep] = useState<Step>("loading");
  const [terms, setTerms] = useState(false),
    [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let revision = 0;
    const restore = async (request: number) => {
      const currentRequest = () => request === revision;
      const signup = device();
      const url = new URL(window.location.href);
      if (url.hash) {
        const incoming = new URLSearchParams(url.hash.slice(1)).get("invite");
        if (incoming && /^[0-9a-f]{64}$/.test(incoming)) {
          const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(incoming));
          if (!currentRequest()) return;
          const fingerprint = Array.from(new Uint8Array(bytes), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("");
          if (sessionStorage.getItem(fingerprintKey) !== fingerprint) {
            signup.clearSignupSession();
            sessionStorage.setItem(fingerprintKey, fingerprint);
            sessionStorage.setItem(inviteKey, incoming);
            setTerms(false);
            setPrivacy(false);
            setError("");
          }
        }
        window.history.replaceState(window.history.state, "", url.pathname + url.search);
      }
      if (sessionStorage.getItem(inviteKey)) {
        setStep("consent");
        return;
      }
      const current = await signup.loadSignupSession();
      if (!currentRequest()) return;
      if (!current) {
        setStep("closed");
        return;
      }
      if (current.verified) {
        window.history.replaceState(window.history.state, "", url.pathname);
        setStep("done");
        return;
      }
      const id = url.searchParams.get("identityVerificationId");
      if (id || url.searchParams.has("code")) {
        if (!id || id !== signup.pendingSignupIdentity()) {
          window.history.replaceState(window.history.state, "", url.pathname);
          setError(carrierIdentityError(Error("verification result mismatch")));
          setStep("ready");
          return;
        }
        if (url.searchParams.has("code")) {
          signup.discardPendingIdentity(id);
          setError("인증이 취소됐어요. 준비되면 다시 시작해 주세요.");
        } else {
          try {
            if (!(await signup.finishSignupIdentity(id)).verified) throw Error("not verified");
          } catch (e) {
            if (
              !(e instanceof Error) ||
              !["verification expired", "not verified"].includes(e.message)
            )
              throw e;
            if (!currentRequest()) return;
            signup.discardPendingIdentity(id);
            window.history.replaceState(window.history.state, "", url.pathname);
            setError(carrierIdentityError(e));
            setStep("ready");
            return;
          }
          if (!currentRequest()) return;
          setStep("done");
          window.history.replaceState(window.history.state, "", url.pathname);
          return;
        }
        window.history.replaceState(window.history.state, "", url.pathname);
      }
      setStep("ready");
    };
    const refresh = () => {
      const request = ++revision;
      void restore(request).catch((e: unknown) => {
        if (request === revision) {
          setStep("retry");
          setError(carrierIdentityError(e));
        }
      });
    };
    refresh();
    // A new invitation opened during a request must start in a fresh document.
    // The previous page cannot mutate the new invitation's session after unload.
    const onHashChange = () => {
      if (lock.current && window.location.hash) {
        window.location.reload();
        return;
      }
      refresh();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      ++revision;
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  async function start() {
    if (lock.current || (step !== "consent" && step !== "ready")) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const signup = device();
      if (step === "consent") {
        const invite = sessionStorage.getItem(inviteKey);
        if (!invite || !terms || !privacy) return;
        await signup.redeemPreview(invite);
        if (window.location.hash || sessionStorage.getItem(inviteKey) !== invite) return;
        sessionStorage.removeItem(inviteKey);
        setStep("ready");
      }
      if (!(await signup.startSignupIdentity()).verified) throw Error("not verified");
      setStep("done");
    } catch (e) {
      if (e instanceof Error && e.message === "preview denied") {
        sessionStorage.removeItem(inviteKey);
        device().clearSignupSession();
        setStep("closed");
        return;
      }
      if (!(e instanceof Error && e.message === "verification redirecting"))
        setError(carrierIdentityError(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <StepShell
      step={step === "done" ? 2 : 1}
      total={2}
      eyebrow="휴대폰 실기기 테스트"
      title={titles[step]}
      assistant={false}
      description={
        step === "consent"
          ? "본인 명의 휴대폰으로 인증해 주세요. 결과는 테스트 세션에만 저장돼요."
          : step === "closed"
            ? "만료되었거나 이미 사용한 링크예요. 처음 인증한 탭이 있다면 그곳에서 이어가세요."
            : step === "done"
              ? "애프터에 인증 결과가 반영됐어요."
              : undefined
      }
      footer={
        step === "consent" || step === "ready" ? (
          <Button
            className="w-full"
            disabled={busy || (step === "consent" && !(terms && privacy))}
            onClick={() => void start()}
          >
            {busy
              ? "인증창 여는 중…"
              : step === "ready" && error
                ? "인증 다시 시도"
                : "휴대폰 본인인증하기"}
          </Button>
        ) : step === "retry" ? (
          <Button className="w-full" onClick={() => window.location.reload()}>
            다시 확인
          </Button>
        ) : step === "done" ? (
          <Button asChild className="w-full">
            <Link to="/">애프터로 돌아가기</Link>
          </Button>
        ) : null
      }
    >
      {step === "consent" && (
        <div className="space-y-4">
          <label className="flex items-center gap-3">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            <span>
              <Link to="/terms" target="_blank" rel="noopener" className="underline">
                이용약관
              </Link>{" "}
              동의 (필수)
            </span>
          </label>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={privacy}
              onChange={(e) => setPrivacy(e.target.checked)}
            />
            <span>
              <Link to="/privacy" target="_blank" rel="noopener" className="underline">
                개인정보 수집·이용
              </Link>{" "}
              동의 (필수)
            </span>
          </label>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </StepShell>
  );
}
