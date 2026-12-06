import { createFileRoute, Link } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  carrierIdentityError,
  carrierReturnError,
  isRegisteredIdentity,
} from "@/lib/carrierIdentity";
import { BUSINESS } from "@/lib/policy";
import { PASSWORD_MIN_LENGTH } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { Input } from "@/components/ui/input";
import { RegisteredIdentity } from "@/components/onboarding/RegisteredIdentity";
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
const purposeKey = prefix + "-purpose";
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
type Step = "loading" | "closed" | "consent" | "ready" | "done" | "retry" | "duplicate" | "account";
const titles: Record<Step, string> = {
  loading: "테스트를 확인하고 있어요",
  closed: "새 테스트 링크가 필요해요",
  consent: "내 휴대폰으로 본인확인",
  ready: "내 휴대폰으로 본인확인",
  done: "본인·성인 확인을 마쳤어요",
  retry: "인증 결과를 확인해 주세요",
  duplicate: "이전에 가입한 계정이 있어요",
  account: "로그인 비밀번호를 정해 주세요",
};

function DevicePreview() {
  const [step, setStep] = useState<Step>("loading");
  const [terms, setTerms] = useState(false),
    [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const [pilot, setPilot] = useState(false);
  const [password, setPassword] = useState("");
  useEffect(() => {
    let revision = 0;
    const restore = async (request: number) => {
      const currentRequest = () => request === revision;
      const signup = device();
      const url = new URL(window.location.href);
      if (url.hash) {
        const params = new URLSearchParams(url.hash.slice(1));
        const incoming = params.get("signup") ?? params.get("invite");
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
            sessionStorage.setItem(purposeKey, params.has("signup") ? "signup" : "identity");
            setPassword("");
            setTerms(false);
            setPrivacy(false);
            setError("");
          }
        }
        window.history.replaceState(window.history.state, "", url.pathname + url.search);
      }
      const enrolling = sessionStorage.getItem(purposeKey) === "signup";
      setPilot(enrolling);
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
        setStep(enrolling ? "account" : "done");
        return;
      }
      if (signup.hasRegisteredIdentity()) {
        window.history.replaceState(window.history.state, "", url.pathname);
        setStep("duplicate");
        return;
      }
      const id = url.searchParams.get("identityVerificationId");
      if (enrolling && !id && !url.searchParams.has("code")) {
        await signup.checkInvitedSignup();
        if (!currentRequest()) return;
      }
      if (id || url.searchParams.has("code")) {
        if (!id || id !== signup.pendingSignupIdentity()) {
          window.history.replaceState(window.history.state, "", url.pathname);
          setError(carrierIdentityError(Error("verification result mismatch")));
          setStep("ready");
          return;
        }
        if (url.searchParams.has("code")) {
          signup.discardPendingIdentity(id);
          setError(carrierIdentityError(carrierReturnError(url.searchParams.get("code") ?? "")));
        } else {
          try {
            if (!(await signup.finishSignupIdentity(id)).verified) throw Error("not verified");
          } catch (e) {
            if (
              !(e instanceof Error) ||
              !["verification expired", "verification attempt expired", "not verified"].includes(
                e.message,
              )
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
          setStep(enrolling ? "account" : "done");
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
          if (isRegisteredIdentity(e)) {
            window.history.replaceState(window.history.state, "", window.location.pathname);
            setStep("duplicate");
          } else if (e instanceof Error && e.message === "preview denied") {
            device().clearSignupSession();
            window.history.replaceState(window.history.state, "", window.location.pathname);
            setStep("closed");
          } else {
            setStep("retry");
            setError(carrierIdentityError(e));
          }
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
        const result = await signup.redeemPreview(invite);
        if (window.location.hash || sessionStorage.getItem(inviteKey) !== invite) return;
        sessionStorage.removeItem(inviteKey);
        if ((result.signup === true) !== pilot) throw Error("preview denied");
        setStep("ready");
        // The owner can confirm admission before withdrawing or opening a paid carrier transaction.
        if (pilot) return;
      }
      if (!(await signup.startSignupIdentity()).verified) throw Error("not verified");
      setStep(pilot ? "account" : "done");
    } catch (e) {
      if (isRegisteredIdentity(e)) {
        setStep("duplicate");
        return;
      }
      if (e instanceof Error && e.message === "enrollment unavailable") {
        setStep("retry");
        setError(carrierIdentityError(e));
        return;
      }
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
  async function join() {
    if (lock.current || step !== "account") return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const existing = await supabase.auth.getSession();
      if (existing.error) throw existing.error;
      if (existing.data.session) {
        setError("이 브라우저에 로그인된 계정이 있어요. 다른 탭에서 로그아웃한 뒤 이어가세요.");
        return;
      }
      const session = await device().claimInvitedSignup(password);
      setPassword("");
      const saved = await supabase.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (saved.error) {
        setError("계정은 만들어졌어요. 휴대폰 번호와 방금 정한 비밀번호로 로그인해 주세요.");
        return;
      }
      device().clearSignupSession();
      window.location.replace("/home");
    } catch (cause) {
      if (isRegisteredIdentity(cause)) setStep("duplicate");
      else if (cause instanceof Error && cause.message === "enrollment unavailable")
        setError(carrierIdentityError(cause));
      else
        setError(
          "가입을 마쳤는지 확인할 수 없어요. 같은 비밀번호로 다시 시도하거나 로그인해 주세요.",
        );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (step === "duplicate")
    return <RegisteredIdentity preview onExit={() => device().clearSignupSession()} />;
  if (step === "account")
    return (
      <StepShell
        step={2}
        total={2}
        eyebrow="비공개 가입"
        title={titles.account}
        assistant={false}
        description="휴대폰 본인확인을 마쳤어요. 가입 후에는 인증한 번호와 비밀번호로 로그인해요."
      >
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void join();
          }}
        >
          <label className="text-sm font-medium" htmlFor="invite-password">
            비밀번호 · {PASSWORD_MIN_LENGTH}자 이상
          </label>
          <Input
            id="invite-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button size="lg" disabled={busy || password.length < PASSWORD_MIN_LENGTH}>
            {busy ? "가입 확인 중…" : "가입 완료하기"}
          </Button>
          {error && (
            <Button asChild variant="ghost">
              <Link to="/login" search={{ method: "phone" }}>
                휴대폰으로 로그인
              </Link>
            </Button>
          )}
        </form>
      </StepShell>
    );
  return (
    <StepShell
      step={step === "done" ? 2 : 1}
      total={2}
      eyebrow={pilot ? "비공개 가입" : "휴대폰 실기기 테스트"}
      title={pilot && step === "ready" ? "가입 링크를 확인했어요" : titles[step]}
      assistant={false}
      description={
        step === "consent"
          ? pilot
            ? "초대받은 번호로 본인확인 후 애프터 계정을 만들어요."
            : "본인 명의 휴대폰으로 인증해 주세요. 결과는 테스트 세션에만 저장돼요."
          : pilot && step === "ready"
            ? "기존 계정에서 탈퇴를 마친 뒤, 이 탭에서 본인 명의 휴대폰으로 인증해 주세요."
            : step === "closed"
              ? "만료되었거나 이미 사용한 링크예요. 처음 인증한 탭이 있다면 그곳에서 이어가세요."
              : step === "done"
                ? "애프터가 인증 결과를 확인했어요. 이번 테스트는 여기까지예요."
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
              : pilot && step === "consent"
                ? "동의하고 가입 링크 확인"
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
      {(step === "ready" || step === "consent") && (
        <p className="mb-5 text-sm text-muted-foreground">
          인증 문자에는 애프터 운영사 ‘{BUSINESS.name}’가 표시될 수 있어요.
        </p>
      )}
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
