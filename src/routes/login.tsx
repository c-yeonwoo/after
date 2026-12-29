import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { toast } from "sonner";

import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  notificationReturnPath,
  saveNotificationReturn,
  splitAppPath,
  takeNotificationReturn,
} from "@/lib/appPath";
import { BUSINESS } from "@/lib/policy";
import { BRAND } from "@/lib/brand";
import {
  authErrorMessage,
  devFetchLatestOtp,
  kakaoAuthorizeUrl,
  landAfterOAuth,
  loginPhone,
  OTP_MAX_LENGTH,
  OTP_MIN_LENGTH,
  PASSWORD_MIN_LENGTH,
  requestEmailCode,
  signInExisting,
  signInWithPassword,
  type SignInResult,
} from "@/lib/api";
import { useKeepActionsVisible, useKeyboardOpen } from "@/lib/keyboard";
import { useMe } from "@/lib/me";
import { supabase } from "@/lib/supabase";
import { accountChecksComplete } from "@/lib/assistant";
import { carrierIdentityEnabled } from "@/lib/carrierIdentity";
import {
  consumeAuthCode,
  isNative,
  NATIVE_REDIRECT,
  openAuthUrl,
  watchAuthDeepLinks,
} from "@/lib/native";

/** App Store 첫 버전은 Apple 정책 리스크를 피하기 위해 이메일 로그인만 노출한다. */
const APP_BUILD = import.meta.env.VITE_APP_BUILD === "true";

export const Route = createFileRoute("/login")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { next?: string; method?: "kakao" | "phone" } => ({
    ...(search.method === "kakao" || search.method === "phone" ? { method: search.method } : {}),
    next: search.next === "/invite" ? "/invite" : notificationReturnPath(search.next),
  }),
  head: () => ({
    meta: [
      { title: `로그인 — ${BRAND.name}` },
      {
        name: "description",
        content: "가입한 계정으로 다시 로그인합니다.",
      },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const { next, method } = Route.useSearch();
  const { me, ready } = useMe();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoFilled, setAutoFilled] = useState(false);
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "code">("password");
  /** 카카오에 다녀오는 동안. 자동 이동(아래 useEffect)을 잠가 둔다. */
  const [oauthBusy, setOauthBusy] = useState(false);
  const leaving = useRef(false);
  const goTo = useCallback(
    async (path: string) => {
      if (leaving.current) return;
      leaving.current = true;
      try {
        await navigate({ ...splitAppPath(path), replace: true });
      } catch (err) {
        leaving.current = false;
        throw err;
      }
    },
    [navigate],
  );

  const actionsRef = useRef<HTMLDivElement>(null);
  const keyboardOpen = useKeyboardOpen();

  /** 로그인 성공 뒤 갈 곳. 세 경로(코드·비밀번호·카카오)가 같은 판정을 써야 한다. */
  const land = useCallback(
    async (result: SignInResult, destination = next, carrierLogin = false) => {
      if (result.kind === "closed") {
        setError(
          result.state === "withdrawn"
            ? carrierIdentityEnabled
              ? "탈퇴한 계정입니다. 새로 가입해 주세요."
              : "탈퇴한 계정입니다. 다른 이메일로 새로 가입해 주세요."
            : "이용이 중지된 계정입니다. 문의해 주세요.",
        );
        return;
      }
      if (result.kind === "no-profile") {
        if (carrierIdentityEnabled && carrierLogin) {
          await goTo(destination === "/invite" ? "/signup?wave=true" : "/signup");
          return;
        }
        await supabase.auth.signOut();
        toast(
          carrierIdentityEnabled
            ? "가입을 시작해 휴대폰 본인확인을 마쳐 주세요."
            : "아직 연결된 계정이 없어요. 이메일로 가입한 뒤 설정에서 카카오를 연결해 주세요.",
        );
        await goTo(destination === "/invite" ? "/invite" : "/signup");
        return;
      }
      if (destination === "/invite") {
        await goTo(destination);
        return;
      }
      if (result.kind === "incomplete") {
        const checked = accountChecksComplete(result.profile, carrierIdentityEnabled);
        toast(checked ? "에피와 프로필 준비를 이어가세요." : "남은 계정 확인을 마쳐주세요.");
        await goTo(checked ? "/home" : "/signup");
        return;
      }
      await goTo(destination ?? "/home");
    },
    [goTo, next],
  );

  const startKakao = useCallback(async () => {
    setError(null);
    setOauthBusy(true);
    try {
      saveNotificationReturn("oauth", next);
      const redirectTo = isNative ? NATIVE_REDIRECT : window.location.origin + "/login";
      await openAuthUrl(await kakaoAuthorizeUrl(redirectTo));
    } catch (err) {
      setError(authErrorMessage(err));
      setOauthBusy(false);
    }
  }, [next]);
  const startedKakao = useRef(false);
  useEffect(() => {
    if (
      method !== "kakao" ||
      APP_BUILD ||
      !ready ||
      me ||
      startedKakao.current ||
      new URLSearchParams(location.search).has("code")
    )
      return;
    startedKakao.current = true;
    // The browser Back button must return to login without automatically reopening Kakao.
    window.history.replaceState(null, "", next === "/invite" ? "/login?next=%2Finvite" : "/login");
    void startKakao();
  }, [method, ready, me, next, startKakao]);

  // 이미 로그인돼 있으면 가입 완료 여부에 맞는 화면으로 보낸다.
  // 카카오에 다녀오는 중에는 판정(land)이 끝나기 전이라 잠가 둔다.
  useEffect(() => {
    if (
      ready &&
      me &&
      !oauthBusy &&
      !busy &&
      !new URLSearchParams(window.location.search).has("code")
    ) {
      void goTo(
        next === "/invite"
          ? next
          : me.onboarding_step >= 7
            ? (next ?? "/home")
            : accountChecksComplete(me, carrierIdentityEnabled)
              ? "/home"
              : "/signup",
      ).catch(() => setError("화면을 열지 못했어요. 다시 로그인해 주세요."));
    }
  }, [ready, me, goTo, oauthBusy, busy, next]);

  /*
    카카오에서 돌아왔다. 두 경로가 여기로 온다.
      · 웹 — 같은 주소로 리다이렉트되어 `?code=` 가 붙어 있다.
      · 앱 — 딥링크 이벤트로 온다(watchAuthDeepLinks).
    둘 다 consumeAuthCode 로 교환하고 같은 land() 를 지난다.
  */
  useEffect(() => {
    if (APP_BUILD) return;
    let alive = true;
    const finish = async () => {
      if (!alive) return;
      try {
        const pending = takeNotificationReturn("oauth");
        await land(await landAfterOAuth(), next ?? pending, true);
      } catch (err) {
        setError(authErrorMessage(err));
      } finally {
        if (alive) setOauthBusy(false);
      }
    };

    if (!isNative && typeof window !== "undefined" && window.location.search.includes("code=")) {
      setOauthBusy(true);
      void (async () => {
        try {
          if (await consumeAuthCode(window.location.href)) {
            // 교환한 코드는 한 번만 쓸 수 있다. 주소에 남겨 두면 새로고침이 실패한다.
            window.history.replaceState({}, "", window.location.pathname);
            await finish();
            return;
          }
          setOauthBusy(false);
        } catch (err) {
          setError(authErrorMessage(err));
          setOauthBusy(false);
        }
      })();
    }

    const stop = watchAuthDeepLinks(() => void finish());
    return () => {
      alive = false;
      stop();
    };
  }, [land, next]);

  /*
    키보드가 뜨면 버튼 줄을 화면 안으로 끌어온다.

    예전에는 "코드를 보낸 뒤" 한 번만 했는데, 비밀번호 모드에도 같은 문제가
    있었다 — 비밀번호를 다 치고 나면 누를 버튼이 접힌 자리 밖이고, 화면 아래
    가입 안내는 그대로 보여서 다 보이는 줄 알게 된다. 이제 포커스마다 맞춘다.
  */
  useKeepActionsVisible(actionsRef, [codeSent, mode]);

  // 가입·로그인 모두 개인·회사 이메일을 허용한다. 실제 소유 확인은 Auth가 담당한다.
  const emailValid = /.+@.+\..+/.test(email.trim());

  const onCode = mode === "code";
  const allowPhone = (carrierIdentityEnabled || method === "phone") && !onCode;

  return (
    <div className="app-screen flex h-full flex-col overflow-hidden bg-background px-6">
      <header className="flex shrink-0 items-center" style={{ paddingTop: "var(--safe-top)" }}>
        <Logo size="sm" />
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-12 [@media(max-height:680px)]:pt-3">
        <h1 className="headline text-3xl">다시 오셨네요</h1>
        {!codeSent ? (
          <p
            className={`mt-3 text-sm leading-relaxed text-muted-foreground ${!next && !onCode ? "[@media(max-height:625px)]:hidden" : ""}`}
          >
            {next === "/invite"
              ? "로그인 후 이 계정으로 초대에 참여할 수 있어요."
              : next
                ? "로그인하면 알림에서 열었던 화면으로 돌아가요."
                : onCode
                  ? "가입할 때 인증한 이메일로 코드를 보내드립니다."
                  : "가입할 때 정하신 비밀번호로 들어오세요."}
          </p>
        ) : null}

        {/*
          코드를 보낸 뒤에는 입력칸 대신 보낸 주소를 한 줄로 적는다 — 비활성
          입력칸이 라벨·필드로 70px 넘게 차지해서 버튼이 키보드 밖으로 밀렸다.
          "…으로" 가 아니라 "주소로" 라고 쓴다: 조사는 앞 글자의 받침에 따라
          갈리는데 이메일 끝은 무엇이든 올 수 있다.
        */}
        {codeSent ? (
          <p className="mt-6 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{email}</span> 주소로 코드를 보냈습니다.
          </p>
        ) : (
          <div className="mt-8 [@media(max-height:680px)]:mt-4">
            <label className="text-sm font-semibold" htmlFor="login-email">
              {allowPhone ? "휴대폰 번호 또는 기존 이메일" : "가입한 이메일"}
            </label>
            <Input
              id="login-email"
              disabled={!ready}
              type={allowPhone ? "text" : "email"}
              autoComplete={allowPhone ? "username" : "email"}
              className="mt-2"
              placeholder={allowPhone ? "010-0000-0000 또는 이메일" : "name@example.com"}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
              }}
            />
          </div>
        )}

        {!onCode ? (
          <div className="mt-6 [@media(max-height:625px)]:mt-3">
            <label className="text-sm font-semibold" htmlFor="login-password">
              비밀번호
            </label>
            <Input
              id="login-password"
              disabled={!ready}
              type="password"
              autoComplete="current-password"
              className="mt-2"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
            />
          </div>
        ) : null}

        {onCode && codeSent ? (
          <div className="mt-6">
            <label className="text-sm font-semibold" htmlFor="login-code">
              인증 코드
            </label>
            <Input
              id="login-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={OTP_MAX_LENGTH}
              className="mt-2 tracking-[0.4em]"
              placeholder="000000"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, "").slice(0, OTP_MAX_LENGTH));
                setError(null);
              }}
            />
            <p className="mt-2 text-sm text-muted-foreground">
              {autoFilled
                ? "개발환경이라 방금 발송된 코드를 자동으로 채웠습니다."
                : "메일로 받은 숫자를 입력해 주세요."}
            </p>
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mt-4 flex items-start gap-1.5 text-sm font-medium text-destructive"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}

        {/*
          코드 단계에서는 이 묶음을 화면 안으로 끌어온다(위 useEffect). 키보드가
          올라오면 본문이 짧아져 버튼이 스크롤 아래로 밀리는데, 숫자 키패드에는
          완료 키가 없어서 "다 입력했는데 누를 것이 없는" 상태가 된다.
        */}
        <div ref={actionsRef} className="mt-8 [@media(max-height:680px)]:mt-4">
          {!onCode ? (
            <Button
              className="w-full"
              size="lg"
              aria-busy={busy}
              disabled={
                (!emailValid && !(allowPhone && loginPhone(email))) ||
                password.length < PASSWORD_MIN_LENGTH ||
                busy
              }
              onClick={async () => {
                setError(null);
                setBusy(true);
                try {
                  await land(
                    await signInWithPassword(email, password),
                    next,
                    Boolean(loginPhone(email)),
                  );
                } catch (err) {
                  setError(authErrorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "확인 중…" : "로그인"}
            </Button>
          ) : codeSent ? (
            <Button
              className="w-full"
              size="lg"
              aria-busy={busy}
              disabled={code.length < OTP_MIN_LENGTH || busy}
              onClick={async () => {
                setError(null);
                setBusy(true);
                try {
                  await land(await signInExisting(email, code));
                } catch (err) {
                  setError(authErrorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "확인 중…" : "로그인"}
            </Button>
          ) : (
            <Button
              className="w-full"
              size="lg"
              aria-busy={busy}
              disabled={!emailValid || busy}
              onClick={async () => {
                setError(null);
                setBusy(true);
                try {
                  await requestEmailCode(email);
                  setCodeSent(true);
                  toast.success("인증 코드를 보냈습니다.");
                  const dev = await devFetchLatestOtp(email);
                  if (dev) {
                    setCode(dev);
                    setAutoFilled(true);
                  }
                } catch (err) {
                  setError(authErrorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "보내는 중…" : "인증 코드 받기"}
            </Button>
          )}

          {!codeSent && !APP_BUILD ? (
            <>
              <div
                className="mt-6 flex items-center gap-3 [@media(max-height:625px)]:hidden"
                aria-hidden="true"
              >
                <span className="h-px flex-1 bg-border" />
                <span className="text-2xs text-muted-foreground">또는</span>
                <span className="h-px flex-1 bg-border" />
              </div>

              <button
                type="button"
                disabled={busy || oauthBusy}
                onClick={startKakao}
                className="mt-4 flex min-h-13 [@media(max-height:625px)]:mt-2 w-full items-center justify-center gap-2 rounded-control bg-[#FEE500] text-sm font-semibold text-[#191600] transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
              >
                <KakaoMark />
                {oauthBusy ? "카카오로 이동 중…" : "카카오로 로그인"}
              </button>
            </>
          ) : null}

          {/*
            두 경로를 오가는 문. 비밀번호를 아직 안 만든 사람(이 기능 이전 가입자)과
            잊은 사람이 같은 문으로 들어온다 — 코드로 들어와서 설정에서 정하면 된다.
            그래서 별도의 재설정 흐름을 만들지 않았다.
          */}
          <Button
            variant="ghost"
            className="mt-2 w-full [@media(max-height:625px)]:mt-0"
            disabled={busy}
            onClick={() => {
              setError(null);
              setCode("");
              setPassword("");
              setAutoFilled(false);
              setCodeSent(false);
              setMode(onCode ? "password" : "code");
            }}
          >
            {onCode
              ? "비밀번호로 로그인"
              : carrierIdentityEnabled
                ? "기존 이메일 계정으로 코드 받기"
                : "비밀번호를 잊으셨나요? 코드로 로그인"}
          </Button>
          {allowPhone && loginPhone(email) ? (
            <a
              href={`mailto:${BUSINESS.contactEmail}?subject=휴대폰%20계정%20복구%20문의`}
              className="block py-3 text-center text-sm text-primary-strong"
            >
              휴대폰 계정 복구 문의
            </a>
          ) : null}
        </div>
      </main>

      {/*
        가입 안내를 접는 두 경우.
          · 코드 입력 단계 — 그 화면은 "받은 숫자를 넣는" 한 가지 일만 한다.
          · 키보드가 떠 있을 때 — 본문 높이를 70pt 가까이 잡아먹어 로그인 버튼이
            들어갈 자리를 없앤다. 실기기에서 버튼이 화면 밖으로 밀렸다.
      */}
      {!codeSent && !keyboardOpen ? (
        <footer
          className="shrink-0 pt-4 [@media(max-height:680px)]:pt-0"
          style={{ paddingBottom: "calc(var(--safe-bottom) + 0.5rem)" }}
        >
          <p className="text-center text-sm text-muted-foreground">
            아직 가입하지 않으셨나요?{" "}
            <Link
              to="/signup"
              className="inline-flex min-h-11 min-w-11 items-center justify-center px-1 font-semibold text-primary-strong"
            >
              가입하기
            </Link>
          </p>
        </footer>
      ) : null}
    </div>
  );
}

/**
 * 카카오 말풍선 마크.
 *
 * 색·형태는 카카오 디자인 가이드가 고정한다 — 브랜드 토큰으로 바꾸면 안 된다.
 * 그래서 이 자리만 hex 를 직접 쓴다(#FEE500 바탕 / #191600 글자·심볼).
 */
function KakaoMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4.5" aria-hidden="true" fill="currentColor">
      <path d="M12 3C6.99 3 3 6.24 3 10.23c0 2.55 1.68 4.79 4.2 6.06l-1.06 3.9c-.09.34.29.61.59.42l4.63-3.06c.21.02.42.03.64.03 5.01 0 9-3.24 9-7.35S17.01 3 12 3Z" />
    </svg>
  );
}
