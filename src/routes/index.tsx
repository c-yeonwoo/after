import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";

import {
  BRAND,
  FIRST_AUDIENCE,
  INTRO_TICKET_PRICE_LABEL,
  MEETING_TICKET_PRICE_LABEL,
} from "@/lib/brand";
import { BRAND_LOGO } from "@/lib/brandLogo";
import { Logo } from "@/components/Logo";
import { useMe } from "@/lib/me";
import { countVisit } from "@/lib/visits";
import { Button } from "@/components/ui/button";

import { BUSINESS_LINES } from "@/lib/policy";
import { paymentsEnabled } from "@/lib/paymentMode";

const OG_IMAGE = `https://${BRAND.domain}/og-image.png?v=${BRAND_LOGO.revision}-intro`;

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: `${BRAND.name} — ${BRAND.tagline}` },
      { name: "description", content: BRAND.description },
      { property: "og:title", content: `${BRAND.name} — ${BRAND.tagline}` },
      { property: "og:description", content: BRAND.description },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "ko_KR" },
      /*
        카카오톡·인스타 링크 카드에 이미지가 없었다. twitter:card 는
        summary_large_image 라고 선언해 놓고 이미지를 주지 않아 선언이 어긋나 있었다.
      */
      { property: "og:image", content: OG_IMAGE },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: OG_IMAGE },
    ],
  }),
  component: Landing,
});

/*
  랜딩 — 소개장(D3) · 퇴근 동선 위의 약속(D1-B), 2026-10-10.

  예전 랜딩은 한 화면이 전부였고(스크롤 막힘, 이미지 0장) 경쟁사도 하는 두 문장
  (회사 이메일 인증 · 한 번에 한 사람)만 말했다. 회사 메일을 내기 전에 사용자가
  아는 것이 세 문장뿐이었다.

  지금은 첫 화면에 약속 하나와 시작 버튼을 두고, 스크롤하면 (1) 소개가 어떻게
  생겼는지(화면 예시) (2) 진행 세 단계 (3) 비용과 반환을 읽는다.

  쓰지 않는 말: "먼저 관심을 보낸 사람"(창업자 결정 — 구조상 전제일 뿐 문구로
  내세우지 않는다), 앞으로의 유료 가격(베타 모집 원칙, instagram-beta-launch.md),
  "만남 보장"·대기 기간 같은 근거 없는 약속.
*/
function Landing() {
  const navigate = useNavigate();
  const { me, ready } = useMe();

  const [paid, setPaid] = useState<boolean | "unavailable" | null>(null);
  useEffect(() => {
    if (!ready || me) return;
    countVisit("landing");
    let active = true;
    void paymentsEnabled().then(
      (value) => {
        if (active) setPaid(value);
      },
      () => {
        if (active) setPaid("unavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [ready, me]);

  // 이미 로그인한 사용자는 완료 상태에 맞는 화면으로 보낸다.
  useEffect(() => {
    if (ready && me) navigate({ to: me.onboarding_step < 7 ? "/signup" : "/home" });
  }, [ready, me, navigate]);
  function start() {
    navigate({ to: me && me.onboarding_step >= 7 ? "/home" : "/signup" });
  }

  return (
    <div className="app-screen flex h-full flex-col overflow-hidden bg-background">
      <header className="z-20 shrink-0 px-5 pb-3" style={{ paddingTop: "var(--safe-top)" }}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <Logo size="sm" className="min-w-0 shrink" />
          <Link
            to="/login"
            className="pressable inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            로그인
          </Link>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
        <section className="pt-6 pb-10">
          <h1 className="break-keep text-[clamp(1.875rem,8.3vw,2.25rem)] leading-[1.25] font-semibold tracking-[-0.03em] text-foreground">
            하루 끝에,
            <br />
            <span className="text-primary-strong">설레는 시작.</span>
          </h1>
          <p className="mt-4 break-keep text-lg leading-relaxed text-foreground">
            한 번에 한 사람씩 소개하고,
            <br />
            만날 약속을 정하는 일까지 도와요.
          </p>
          <div className="landing-photo mt-6 overflow-hidden rounded-surface bg-surface-subtle">
            <img
              src="/brand/after-first-conversation.jpg"
              alt=""
              width="1536"
              height="1024"
              fetchPriority="high"
              className="block h-auto w-full"
            />
          </div>
          <Button type="button" onClick={start} className="mt-6 min-h-[52px] w-full text-base">
            애프터 시작하기 <ArrowRight aria-hidden="true" />
          </Button>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            {paid === false
              ? "무료 베타 · 소개와 만남 요청을 무료로 이용해요"
              : "소개를 읽고, 만남은 직접 선택해요"}
          </p>
        </section>

        <section aria-labelledby="who-title" className="border-t border-border py-8">
          <h2 id="who-title" className="text-2xl leading-snug font-semibold text-foreground">
            누구를, 어떻게 소개하나요.
          </h2>
          <dl className="mt-5 space-y-4">
            {[
              ["누구에게", `${FIRST_AUDIENCE}부터 초대해요. 다른 지역은 아직 열리지 않았어요.`],
              [
                "누가 소개하나요",
                "운영자가 프로필을 직접 읽고, 두 분을 소개하는 이유를 적어 보내요.",
              ],
              [
                "순서",
                "여성이 먼저 소개를 읽고 호감을 남겨요. 그 소개만 남성에게 한 번에 한 사람씩 가요.",
              ],
              [
                "확인하는 것",
                "이메일과 휴대폰 번호를 확인하고, 사진은 운영자가 직접 검토해요. 나이와 직업은 본인이 적은 내용이에요.",
              ],
              [
                "비용",
                paid === true
                  ? "상대가 거절하거나 답하지 않으면 사용한 만남 티켓은 돌아와요."
                  : "지금은 무료 베타예요. 유료로 바뀐 뒤에도 상대가 거절하거나 답하지 않으면 만남 티켓은 돌아와요.",
              ],
            ].map(([term, body]) => (
              <div key={term}>
                <dt className="text-sm font-semibold text-foreground">{term}</dt>
                <dd className="mt-1 break-keep text-sm leading-relaxed text-muted-foreground">
                  {body}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="sample-title" className="border-t border-border pt-8 pb-10">
          <h2 id="sample-title" className="text-2xl leading-snug font-semibold text-foreground">
            조건 너머의 이야기를 읽어요.
          </h2>
          <SampleIntro />
        </section>

        <section aria-labelledby="steps-title" className="border-t border-border py-8">
          <h2 id="steps-title" className="text-2xl font-semibold text-foreground">
            소개에서 약속까지.
          </h2>
          <ol className="mt-5 space-y-5">
            {[
              [
                "나를 소개해요",
                `${BRAND.assistantFullName}의 도움을 받아 프로필을 쓰고, 공개할 내용은 직접 골라요.`,
              ],
              ["한 사람씩 소개받아요", "상대의 이야기와 소개 이유를 읽고, 더 알아갈지 결정해요."],
              ["만날 시간을 정해요", "서로 가능한 날짜를 확인하고, 만날 시간과 장소를 정해요."],
            ].map(([title, body], i) => (
              <li key={title} className="grid grid-cols-[2rem_1fr] gap-x-3">
                <span className="flex size-8 items-center justify-center rounded-full bg-surface-subtle text-xs font-semibold text-foreground tabular-nums">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div>
                  <p className="text-base leading-snug font-semibold text-foreground">{title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="cost-title" className="border-t border-border py-8">
          <h2 id="cost-title" className="text-base font-semibold text-foreground">
            {paid === false ? "무료 베타 안내" : "이용 안내"}
          </h2>
          <p className="mt-4 break-keep text-base leading-relaxed text-foreground">
            {paid === false
              ? "무료 베타에서는 소개를 열고 만남을 요청할 수 있어요."
              : paid === true
                ? `티켓을 사용하는 소개는 한 사람의 프로필 열람에 1장(단건 ${INTRO_TICKET_PRICE_LABEL}), 만남 조율 요청에 1장(단건 ${MEETING_TICKET_PRICE_LABEL})이에요.`
                : paid === "unavailable"
                  ? "현재 이용 요금을 불러오지 못했어요. 소개를 열기 전에 적용 조건을 확인해 주세요."
                  : "소개와 만남 요청에 적용되는 조건을 확인하고 있어요."}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            소개까지 걸리는 시간은 참여 상황에 따라 다르고, 만남은 두 분의 선택으로 정해져요.
          </p>
          <Button type="button" onClick={start} className="mt-7 min-h-[52px] w-full text-base">
            애프터 시작하기 <ArrowRight aria-hidden="true" />
          </Button>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            이메일과 연락처는 상대에게 공개되지 않아요.
          </p>
        </section>
        <footer
          className="border-t border-border pt-3"
          style={{ paddingBottom: "var(--safe-bottom)" }}
        >
          <nav className="flex flex-wrap items-center justify-center gap-x-1 text-xs text-muted-foreground">
            <Link
              to="/support"
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-2"
            >
              고객 지원
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-2"
            >
              이용약관
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-2"
            >
              개인정보 처리방침
            </Link>
            <Link
              to="/delete-account"
              className="inline-flex min-h-11 items-center px-2 underline underline-offset-2"
            >
              계정 삭제
            </Link>
          </nav>
          <details className="mx-auto max-w-prose pb-3 text-xs text-muted-foreground">
            <summary className="min-h-11 cursor-pointer py-3">사업자 정보</summary>
            <ul className="space-y-1 leading-relaxed">
              {BUSINESS_LINES.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        </footer>
      </main>
    </div>
  );
}

/**
 * 화면 예시 — 실제 회원이 아니다. 라벨로 분명히 밝힌다.
 * 실제 회원 문장을 쓰려면 그 회원의 동의가 필요하고, 지금은 그런 회원이 없다.
 */
function SampleIntro() {
  return (
    <figure className="mt-5 rounded-surface bg-card p-5 shadow-card">
      <figcaption className="text-xs font-medium text-muted-foreground">
        소개 예시 · 가상의 프로필
      </figcaption>
      <p className="mt-4 text-2xl leading-[1.3] font-semibold text-foreground">
        지원 <span className="font-sans text-base font-medium text-muted-foreground">31</span>
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground">회계</p>
      <blockquote className="reading-body mt-4 break-keep text-pretty text-foreground">
        “처음 보는 날엔 가볍게 저녁을 먹으면서 이야기하는 게 편해요.”
      </blockquote>
      <div className="mt-5 rounded-control bg-surface-subtle p-4">
        <p className="text-sm font-semibold text-foreground">이분을 소개한 이유</p>
        <p className="mt-1 break-keep text-sm leading-relaxed text-foreground">
          퇴근길에 맛있는 곳을 발견하면 누군가와 다시 가고 싶다고 하셨죠. 지원님도 첫 만남은 저녁
          식사로 시작하고 싶대요.
        </p>
        <p className="mt-3 text-xs font-medium text-muted-foreground">
          두 분이 고를 수 있는 시간 예시
        </p>
        <p className="mt-1 text-sm text-foreground">화요일 저녁 7시 · 목요일 저녁 8시</p>
      </div>
    </figure>
  );
}
