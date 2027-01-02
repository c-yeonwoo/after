import { WaitingLetter } from "@/components/assistant/WaitingLetter";
import { WaitingGuide } from "@/components/app/WaitingGuide";
import { IntroLetter } from "@/components/app/IntroLetter";
import { IntroCriteria } from "@/components/assistant/IntroCriteria";
import { AFTER_LIKE_GUIDE } from "@/lib/brand";
import { introReasonAuthor } from "@/lib/introReasonAuthor";
import { NotificationBell } from "@/components/app/NotificationBell";
import {
  comparePublicSignals,
  publicProfileSignals,
} from "../../supabase/functions/_shared/profile-signals";
import { IntroPreferencePrompt } from "@/components/assistant/IntroPreferencePrompt";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Clock, UserRound } from "lucide-react";
import { toast } from "sonner";

import { beforeDateCue } from "@/lib/haruBeforeDate";
import { MeetingSummary } from "@/components/app/MeetingSummary";
import { MIN_PHOTOS } from "@/components/onboarding/basics";
import { ScreenSkeleton } from "@/components/app/ScreenSkeleton";
import { AppScreen } from "@/components/app/AppScreen";
import { Button } from "@/components/ui/button";
import { GuideNote } from "@/components/app/GuideNote";
import { IntroductionReason } from "@/components/app/IntroductionReason";
import { NoShowPrompt } from "@/components/app/NoShowPrompt";
import { LiveRefreshNotice } from "@/components/app/LiveRefreshNotice";
import { BRAND } from "@/lib/brand";
import {
  markMet,
  meetPlacesForMe,
  type FirstIntroWait,
  type Meeting,
  type PublicProfile,
  type HomeStateV2,
} from "@/lib/api";
import { useMe } from "@/lib/me";
import { useMemberHome } from "@/lib/useMemberHome";
import { LogoMark } from "@/components/Logo";
import { AssistantDock } from "@/components/assistant/AssistantDock";
import { ProfilePreparationHome } from "@/components/assistant/ProfilePreparationHome";
import { usePhotoUrl } from "@/lib/photo";
import { introductionSignals } from "@/lib/introductionSignals";
import { useMemberIntroduction } from "@/lib/useMemberIntroduction";
import { validProfileStory } from "@/lib/profileStory";
import { formatMeetTimeParts } from "@/lib/meet";

export const Route = createFileRoute("/home")({
  head: () => ({
    meta: [
      { title: `홈 — ${BRAND.name}` },
      { name: "description", content: "지금 해야 할 일 하나와 진행 상황을 확인합니다." },
      { property: "og:title", content: `홈 — ${BRAND.name}` },
      { property: "og:description", content: "소개 도착 · 채팅 오픈 · 만남 확정까지의 진행 상황." },
    ],
  }),
  component: HomePage,
});

const checkDate = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function waitMessage(wait: FirstIntroWait) {
  const reviewed = wait.reviewed_at && wait.review_step;
  return reviewed === "profile"
    ? "운영팀이 공개 프로필을 확인했어요."
    : reviewed === "preferences"
      ? "운영팀이 만남 선호를 확인했어요."
      : wait.stage === "photo"
        ? "사진이 도착했어요. 운영팀은 24시간 안에 첫 검토를 목표로 해요."
        : "프로필 준비가 끝났어요. 첫 소개를 기다리는 중이에요.";
}

function waitReply(wait: FirstIntroWait, now: number | null) {
  const next = wait.next_check_at;
  const update = !next
    ? "다음 확인 시각은 아직 정해지지 않았어요."
    : now !== null && Date.parse(next) <= now
      ? "예정된 확인 시각이 지나 운영팀의 재확인을 기다리고 있어요."
      : "다음 확인은 " + checkDate.format(new Date(next)) + " 예정이에요.";
  return waitMessage(wait) + " " + update;
}

function ManagerWaitUpdate({ wait, now }: { wait: FirstIntroWait; now: number | null }) {
  const message = waitMessage(wait);
  const next = wait.next_check_at;
  const overdue = next && now !== null && Date.parse(next) <= now;
  const reviewed = wait.reviewed_at && wait.review_step;
  return (
    <div
      className="text-sm leading-normal text-muted-foreground"
      role="region"
      aria-label="첫 소개 준비 소식"
    >
      <p className="text-foreground">{message}</p>
      {reviewed && wait.reviewed_at && (
        <p className="mt-0.5 text-xs">
          최근 확인 ·{" "}
          <time dateTime={wait.reviewed_at}>{checkDate.format(new Date(wait.reviewed_at))}</time>
        </p>
      )}
      {next ? (
        <div className="home-check-time">
          <span className="text-xs text-muted-foreground">
            {overdue ? "재확인 대기 중 · 예정 시각" : "다음 확인"}
          </span>
          <time dateTime={next}>{checkDate.format(new Date(next))}</time>
        </div>
      ) : (
        <p className="mt-1">다음 확인 시각은 아직 정해지지 않았어요.</p>
      )}
    </div>
  );
}

function formatWhen(iso: string) {
  const d = new Date(iso);
  const date = d.toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" });
  const time = d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  return `${date} ${time}`;
}

/** 남은 시간을 "N시간 M분" 으로. 이미 지났으면 null. */
function remaining(deadlineIso: string, now: number) {
  const left = new Date(deadlineIso).getTime() - now;
  if (left <= 0) return null;
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
}

function stateHeadline(
  state: HomeStateV2["primary_state"],
  firstWait?: FirstIntroWait | null,
): string {
  switch (state) {
    case "account_unavailable":
      return "계정 상태를 확인해주세요.";
    case "report_response_required":
      return "확인이 필요한 신고가 있어요.";
    case "meeting_outcome_required":
      return "만나보셨나요?";
    case "meeting_confirmed":
      return "곧, 만나겠네요.";
    case "profile_incomplete":
      return "소개받을 준비를 해볼까요?";
    case "policy_required":
      return "약관을 확인해 주세요.";
    case "identity_required":
      return "본인 확인이 필요해요.";
    case "phone_required":
      return "휴대폰 인증이 필요해요.";
    case "photos_required":
      return "사진을 다시 확인해주세요.";
    case "photos_pending":
      return "사진 검토 단계예요.";
    case "schedule_selection":
      return "언제 만나볼까요?";
    case "schedule_waiting":
      return "답변을 기다리고 있어요.";
    case "request_received":
      return "만남 요청이 왔어요.";
    case "request_waiting":
      return "마음을 전했어요.";
    case "intro_available":
    case "intro_delivered":
      return "새 소개가 왔어요.";
    case "paused":
      return "소개를 잠시 쉬고 있어요.";
    case "waiting":
      return firstWait?.stage === "supply"
        ? "첫 소개를 준비하고 있어요."
        : "아직 새 소개가 없어요.";
  }
}

function HomePage() {
  const { me, ready } = useMe();
  const navigate = useNavigate();
  const live = useMemberHome(me?.id, ready && Boolean(me && me.onboarding_step >= 7));
  const serverState = live.data?.state ?? null;
  const currentProfile = serverState?.me ?? me;
  const candidate = serverState?.candidate ?? null;
  const meeting = serverState?.meeting ?? null;
  const noShow = serverState?.pending_no_show?.responded_at
    ? null
    : (serverState?.pending_no_show ?? null);
  const queued = serverState?.queued_intros ?? 0;
  const introTickets = serverState?.ticket_summary?.intro_available ?? 0;
  const introPaymentsEnabled = live.data?.payments ?? null;
  const requestCount = serverState?.request_count ?? 0;
  const loading = live.isPending && !live.isPaused;
  const loadError = (live.isError || live.isPaused) && !live.data;
  // 환불 기한 카운트다운용. 서버 시각이 권위이고 이건 표시 전용이다.
  const [now, setNow] = useState<number | null>(null);
  const serverClockOffset = useRef(0);

  useEffect(() => {
    if (ready && !me) navigate({ to: "/" });
  }, [ready, me, navigate]);

  // 하이드레이션 불일치를 피하려고 마운트 후에만 시각을 잡는다.
  useEffect(() => {
    setNow(Date.now() + serverClockOffset.current);
    const t = window.setInterval(() => setNow(Date.now() + serverClockOffset.current), 60_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    const serverTime = Date.parse(serverState?.as_of ?? "");
    if (Number.isFinite(serverTime)) {
      serverClockOffset.current = serverTime - Date.now();
      setNow(Date.now() + serverClockOffset.current);
    }
  }, [serverState?.as_of]);

  const isMale = me?.gender === "male";
  const primaryState = serverState?.primary_state;
  const needsPhone = primaryState === "identity_required" || primaryState === "phone_required";
  const photoCount = currentProfile?.photo_paths?.length ?? 0;
  const needsPhotos = primaryState === "photos_required";
  const blocksNewIntro = Boolean(
    primaryState &&
    [
      "profile_incomplete",
      "policy_required",
      "identity_required",
      "phone_required",
      "photos_required",
      "photos_pending",
    ].includes(primaryState),
  );

  /**
   * 약속 시각이 지났는데 아직 성사 여부를 답하지 않은 상태.
   * now 가 null 인 첫 렌더(하이드레이션 대비)에는 판정하지 않는다.
   */
  const awaitingOutcome = Boolean(
    meeting?.confirmed_at &&
    meeting.scheduled_at &&
    !meeting.completed_at &&
    now !== null &&
    new Date(meeting.scheduled_at).getTime() < now,
  );

  const holding = Boolean(serverState?.introduction_resume_at);
  const waitingForRequest =
    primaryState === "waiting" &&
    !holding &&
    !isMale &&
    Boolean(serverState?.intro_progress?.has_likes);
  const followup = serverState?.haru_followup;
  const cue =
    !live.isError &&
    !live.isPaused &&
    meeting?.confirmed_at &&
    !meeting.cancelled_at &&
    !meeting.completed_at
      ? beforeDateCue(
          meeting.scheduled_at,
          now,
          currentProfile?.profile_public_signals,
          candidate?.profile_public_signals,
        )
      : null;
  const headline = loadError
    ? "상태를 확인할 수 없어요."
    : primaryState
      ? primaryState === "waiting" && holding
        ? "오늘의 만남에 집중해 보세요."
        : waitingForRequest
          ? "호감을 보냈어요."
          : stateHeadline(primaryState, serverState?.first_intro_wait)
      : "지금 상태를 확인하고 있어요.";
  const hasPriorityContent = Boolean(
    loading ||
    loadError ||
    meeting ||
    (!isMale && requestCount > 0) ||
    (blocksNewIntro &&
      ["photos_pending", "profile_incomplete", "policy_required"].includes(primaryState ?? "")) ||
    candidate ||
    (isMale && queued > 0),
  );

  if (ready && me && me.onboarding_step < 7) return <ProfilePreparationHome profile={me} />;

  if (!ready || !me) {
    return (
      <AppScreen>
        <ScreenSkeleton />
      </AppScreen>
    );
  }

  // Keep the last account-scoped letter readable during a failed background refresh.
  // Only offer changes to matching criteria while the snapshot is live.
  const waitingSnapshot =
    !hasPriorityContent &&
    !holding &&
    !waitingForRequest &&
    primaryState === "waiting" &&
    !currentProfile?.paused_at;
  const waitingForIntro = waitingSnapshot && !live.isError && !live.isPaused;
  const owner = currentProfile ?? me;
  const wait = serverState?.first_intro_wait;
  const writing =
    waitingSnapshot &&
    owner.role === "member" &&
    !noShow &&
    !followup &&
    (!wait || wait.stage === "supply" || wait.stage === "curation");
  const letter =
    !meeting &&
    !noShow &&
    !loadError &&
    !loading &&
    (primaryState === "intro_available" || primaryState === "intro_delivered") &&
    Boolean(candidate?.id || (isMale && queued > 0));
  const needsPreferences =
    Object.keys(publicProfileSignals(owner.profile_public_signals)).length < 2;
  return (
    <AppScreen
      action={<NotificationBell />}
      keyboardAware
      footer={<div id="assistant-home-composer" />}
    >
      <section
        className={
          letter
            ? "home-greeting epi-greeting"
            : writing
              ? "home-greeting epi-waiting"
              : "home-greeting assistant-home-greeting"
        }
        aria-label="애프터 안내"
        aria-busy={loading}
      >
        <span className="home-manager-signature">
          <LogoMark className="size-6.5 text-current" />
          {BRAND.name}
        </span>
        <h1>
          {writing ? (
            <>
              {owner.name ? owner.name + "님, " : ""}반가워요.
              <br />
              {wait ? "첫" : "다음"} 소개를 준비하고 있어요.
            </>
          ) : (
            headline
          )}
        </h1>
        {cue && primaryState === "meeting_confirmed" && (
          <p className="reading-body mt-2 text-foreground">{cue}</p>
        )}
        {followup &&
          !live.isError &&
          !live.isPaused &&
          !blocksNewIntro &&
          !noShow &&
          !awaitingOutcome && (
            <Link
              className="mt-3 flex min-h-12 items-center justify-between gap-3 rounded-surface bg-reading-paper px-4 py-3 text-sm text-reading-ink pressable"
              to="/feedback"
              search={{ meetingId: followup.meetingId }}
            >
              {followup.state === "review"
                ? "지난 만남은 어땠어요? 다음 소개에 참고할게요."
                : followup.state === "confirmed"
                  ? "두 번째 약속이 정해졌어요. 일정 보기"
                  : followup.state === "waiting"
                    ? "두 번째 약속을 제안했어요. 일정 보기"
                    : "두 분 다 다시 만나고 싶대요. 두 번째 약속 잡기"}
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </Link>
          )}
        {writing && serverState ? (
          <>
            {(live.isError || live.isPaused) && (
              <LiveRefreshNotice retry={() => void live.refetch()} />
            )}
            <WaitingLetter owner={owner} wait={wait} asOf={serverState.as_of} now={now} />
          </>
        ) : !loading && !loadError ? (
          <div className="home-progress">
            {!live.isError && !live.isPaused && primaryState === "waiting" ? (
              !holding &&
              !waitingForRequest &&
              !hasPriorityContent &&
              serverState?.first_intro_wait ? (
                <ManagerWaitUpdate wait={serverState.first_intro_wait} now={now} />
              ) : (
                <div className="mt-0.5 text-sm leading-normal text-muted-foreground">
                  <p>
                    {holding
                      ? "다음 소개는 만남 당일이 지난 뒤 다시 준비해요. 후기는 나중에 남겨도 괜찮아요."
                      : waitingForRequest
                        ? AFTER_LIKE_GUIDE
                        : "지금은 기다리셔도 돼요. 새 소개가 도착하면 여기와 알림함에 표시돼요."}
                  </p>
                </div>
              )
            ) : null}
          </div>
        ) : null}
      </section>

      {!writing && (live.isError || live.isPaused) && live.data ? (
        <LiveRefreshNotice retry={() => void live.refetch()} />
      ) : null}

      {!loadError && noShow ? (
        <div className="mt-5">
          <NoShowPrompt
            key={noShow.id}
            report={noShow}
            onInteractionStart={live.beginInteraction}
            onResolved={() =>
              live.update((previous) => ({
                ...previous,
                state: { ...previous.state, pending_no_show: null },
              }))
            }
          />
        </div>
      ) : null}

      {/*
        안내와 "지금 할 일"을 한 카드로 합쳤다.
        따로 두면 같은 내용을 두 번 말하게 된다 — 예전 "다음 단계" 리스트와 같은 중복이었다.
        확정 상태처럼 카드 자체가 정보를 다 담는 경우엔 별도 안내를 보태지 않는다.
      */}
      {letter ? (
        <IntroLetter
          key={"letter-" + me.id}
          owner={me.id}
          name={owner.name}
          target={candidate?.id ?? null}
          queued={!candidate && isMale}
          tickets={introTickets}
          paid={introPaymentsEnabled}
          reason={
            serverState?.intro_evidence?.source === "selection"
              ? null
              : serverState?.viewer_intro_reason || serverState?.intro_evidence?.reason
          }
          author={introReasonAuthor(serverState?.intro_evidence)}
          refresh={() => live.refetch()}
        >
          {candidate && (
            <CandidatePreview
              key={candidate.id}
              candidate={candidate}
              isMale={isMale}
              viewerReason={serverState?.viewer_intro_reason}
              evidence={serverState?.intro_evidence}
              priority={serverState?.intro_priority}
              viewer={currentProfile}
            />
          )}
        </IntroLetter>
      ) : hasPriorityContent ? (
        <div className="mt-5">
          {loading ? (
            <ScreenSkeleton />
          ) : loadError ? (
            <div role="alert" className="rounded-surface border border-border bg-card p-6">
              <p className="text-sm text-muted-foreground">현재 진행 상태를 불러오지 못했습니다.</p>
              <Button className="mt-4" variant="outline" onClick={() => void live.refetch()}>
                다시 확인
              </Button>
            </div>
          ) : awaitingOutcome && meeting ? (
            <AfterMeetingCard
              key={meeting.id}
              meeting={meeting}
              counterpart={candidate}
              onInteractionStart={live.beginInteraction}
              onDone={(m) =>
                live.update((previous) => ({
                  ...previous,
                  state: { ...previous.state, meeting: m },
                }))
              }
            />
          ) : meeting?.confirmed_at ? (
            <ConfirmedCard meeting={meeting} counterpart={candidate} />
          ) : meeting?.prefs_submitted_at ? (
            // S7: 확정 전까지는 대화가 열리지 않는다 — 자동 안내로 전달한다.
            isMale ? (
              <GuideNote
                action={
                  <CardAction to="/schedule" search={{ meetingId: meeting.id }}>
                    날짜 고르기
                  </CardAction>
                }
              >
                가능한 날짜를 받아왔어요. 하나를 고르시면 대화가 열립니다.
              </GuideNote>
            ) : (
              <GuideNote>보내주신 날짜를 전달했어요. 상대가 고르면 대화가 열립니다.</GuideNote>
            )
          ) : !isMale && requestCount > 0 ? (
            // 여러 남성이 동시에 티켓을 쓸 수 있다 — 한 건만 보여주면 나머지는
            // 답을 못 받고 24시간 뒤 자동 환불된다.
            <GuideNote action={<CardAction to="/requests">만남 요청 보기</CardAction>}>
              {requestCount > 1
                ? `만나고 싶다는 요청이 ${requestCount}건 도착했어요. 각각 따로 답하실 수 있습니다.`
                : meeting?.proposed_slots?.length
                  ? meeting.proposed_slots.map((iso) => {
                      const { date, time } = formatMeetTimeParts(iso);
                      return (
                        <time key={iso} dateTime={iso} className="block text-base font-medium">
                          {date} {time}
                        </time>
                      );
                    })
                  : "가능한 날짜를 확인하고 답해 주세요."}
            </GuideNote>
          ) : meeting ? (
            <>
              <WaitingCard
                now={now}
                deadlineAt={serverState?.deadline_at ?? null}
                paid={introPaymentsEnabled === true}
              />
              <Link
                to="/chats"
                className="mt-2 flex min-h-11 items-center gap-2 text-sm font-semibold"
              >
                요청·약속 확인
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </>
          ) : blocksNewIntro ? (
            primaryState === "photos_pending" ? (
              <div className="text-sm leading-relaxed">
                {serverState?.first_intro_wait && !live.isError && !live.isPaused ? (
                  <ManagerWaitUpdate wait={serverState.first_intro_wait} now={now} />
                ) : (
                  "사진을 먼저 확인한 뒤 소개를 준비해요. 24시간 안에 1차 검토를 목표로 하고 있어요."
                )}
                <Link to="/support" className="mt-2 block font-semibold text-foreground">
                  검토 문의하기
                </Link>
              </div>
            ) : primaryState === "profile_incomplete" ? (
              <GuideNote action={<CardAction to="/profile-edit">프로필 확인하기</CardAction>}>
                아직 확인할 정보가 있어요.
              </GuideNote>
            ) : primaryState === "policy_required" ? (
              <GuideNote action={<CardAction to="/consent">내용 확인하기</CardAction>}>
                새 소개를 받으려면 현재 약관에 동의해 주세요.
              </GuideNote>
            ) : null
          ) : candidate ? (
            /*
            "답은 상대에게 바로 보이지 않습니다" 는 여성의 평가에만 맞는 말이다. 남성에게
            여기 오는 candidate 는 이미 연 소개라 답할 것이 없다 — 예전에는 둘 다에게
            같은 안내가 붙어 남성 화면이 사실과 다른 말을 했다.
          */
            <CandidatePreview
              key={candidate.id}
              candidate={candidate}
              isMale={isMale}
              viewerReason={serverState?.viewer_intro_reason}
              evidence={serverState?.intro_evidence}
              priority={serverState?.intro_priority}
              viewer={currentProfile}
            />
          ) : isMale && queued > 0 ? (
            /*
            큐에 카드가 도착한 상태. 여는 데 소개 티켓 1장이 들어가므로 홈에서
            바로 열지 않고 /intro 의 확인 화면으로 보낸다 — 돈이 빠지는 행동을
            링크 한 번으로 일으키지 않는다.
          */
            <section
              aria-label="도착한 소개"
              className="introduction-arrival intro-cover space-y-3"
            >
              {serverState?.viewer_intro_reason ? (
                <IntroductionReason
                  reason={serverState.intro_evidence?.reason ?? serverState.viewer_intro_reason}
                  evidence={serverState.intro_evidence}
                  priority={serverState.intro_priority}
                />
              ) : null}
              {introTickets > 0 || introPaymentsEnabled === false ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    {introPaymentsEnabled === false
                      ? "베타 기간에는 무료로 열 수 있어요."
                      : introPaymentsEnabled === true
                        ? "미리보기는 무료예요. 전체 프로필을 열 때 소개 티켓 1장을 써요."
                        : "전체 프로필을 열기 전에 이용 조건을 확인해 주세요."}
                  </p>
                  <Link to="/intro" className="intro-preview-action pressable">
                    소개 미리보기
                  </Link>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    {introPaymentsEnabled === null
                      ? "티켓 안내를 확인해 주세요."
                      : "열람에는 소개 티켓 1장이 필요해요."}
                  </p>
                  <Link
                    to="/store"
                    search={{ kind: "intro" }}
                    className="intro-preview-action pressable"
                  >
                    {introPaymentsEnabled === null ? "티켓 확인하기" : "소개 티켓 구매하기"}
                  </Link>
                </>
              )}
            </section>
          ) : null}
        </div>
      ) : null}

      {waitingForIntro && owner.role === "member" ? (
        <WaitingGuide male={isMale} owner={owner.id} />
      ) : null}

      {waitingForIntro && needsPreferences ? (
        <IntroPreferencePrompt
          key={owner.id + JSON.stringify(owner.profile_public_signals)}
          member={owner}
        />
      ) : waitingForIntro && wait?.stage !== "supply" && owner.role === "member" ? (
        <IntroCriteria owner={owner.id} />
      ) : null}

      {waitingForIntro && serverState?.first_intro_wait?.stage === "supply" && (
        <Link
          to="/settings"
          hash="meeting-areas"
          className="pressable inline-flex min-h-11 items-center justify-center gap-1 text-sm font-medium text-muted-foreground"
        >
          만날 수 있는 지역 더 고르기 <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      )}

      {(needsPhone || needsPhotos) && !loading && !loadError && blocksNewIntro ? (
        <section className="mt-8 rounded-surface bg-muted p-4" aria-labelledby="home-ready-title">
          <h2 id="home-ready-title" className="text-sm font-semibold text-foreground">
            새 소개를 받으려면
          </h2>
          <div className="mt-2 space-y-1">
            {needsPhone ? (
              <Link
                to="/verify-phone"
                className="flex min-h-14 items-center justify-between gap-3 py-3 text-sm text-foreground"
              >
                <span>
                  {primaryState === "identity_required" ? "본인·성인 확인" : "휴대폰 인증"}
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            ) : null}
            {needsPhotos ? (
              <Link
                to="/profile-edit"
                className="flex min-h-14 items-center justify-between gap-3 py-3 text-sm text-foreground"
              >
                <span>
                  {currentProfile?.photo_state === "rejected" ? "사진 다시 올리기" : "사진 추가"}
                </span>
                {photoCount < MIN_PHOTOS ? (
                  <span className="ml-auto text-xs text-muted-foreground">
                    {photoCount}/{MIN_PHOTOS}장
                  </span>
                ) : null}
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}

      <AssistantDock
        key={me.id}
        showIdentity={false}
        payments={live.isError || live.isPaused ? null : introPaymentsEnabled}
        introReason={
          live.isError || live.isPaused
            ? null
            : (serverState?.intro_evidence?.reason ?? serverState?.viewer_intro_reason)
        }
        waitUpdate={
          !waitingForRequest && !holding && serverState?.first_intro_wait
            ? waitReply(serverState.first_intro_wait, now)
            : undefined
        }
        hasMeeting={
          loading || loadError || live.isError || live.isPaused ? undefined : Boolean(meeting)
        }
        hasOpenIntro={
          loading || loadError || live.isError || live.isPaused
            ? undefined
            : Boolean(serverState?.has_open_intro)
        }
        state={loadError || live.isError || live.isPaused ? undefined : (primaryState ?? undefined)}
        status={
          live.isError || live.isPaused
            ? "연결이 끊겨 최신 상태를 확인하지 못했어요. 위의 다시 확인하기를 눌러주세요."
            : headline
        }
        counterpartId={candidate?.id}
      />
    </AppScreen>
  );
}

/** 소개가 도착한 상태 — 상세는 /intro 가 담당하므로 여기선 최소한만 보여준다. */
function CandidatePreview({
  candidate,
  isMale,
  viewerReason,
  evidence,
  priority,
  viewer,
}: {
  candidate: PublicProfile;
  viewerReason?: string | null;
  evidence: HomeStateV2["intro_evidence"];
  priority: HomeStateV2["intro_priority"];
  isMale: boolean;
  viewer: {
    interests: string[] | null;
    topics: string[] | null;
    profile_public_signals?: unknown;
    profile_story?: unknown;
    headline?: string | null;
    intro?: string | null;
  } | null;
}) {
  const path = candidate.photo_paths?.[0] ?? candidate.photo_url;
  const src = usePhotoUrl(path);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const { visible } = useMemberIntroduction(candidate.id ?? "");
  const signals = introductionSignals(viewer ?? {}, candidate);
  const styles = comparePublicSignals(
    viewer?.profile_public_signals,
    candidate.profile_public_signals,
  );
  const aiConnection = visible?.connections[0];
  const portrait = visible?.portrait[0];
  const useAi =
    !viewerReason &&
    (evidence?.source === "selection" || !evidence) &&
    Boolean(aiConnection || portrait);
  const quotation =
    aiConnection?.otherSources[0]?.quote ??
    portrait?.sources.find((source) => source.person === "other")?.quote;
  const managerReading = useAi
    ? (aiConnection?.text ?? portrait?.text)
    : (evidence?.reason ?? viewerReason);
  const answer = validProfileStory(candidate.profile_story)
    ? candidate.profile_story.sections[0]?.answer
    : null;
  const previewQuote = candidate.headline?.trim() || answer;
  const showMemberPreview = !managerReading || (!useAi && evidence?.source === "selection");
  const shared = styles.common[0]?.values[0] ?? signals.interests[0] ?? signals.topics[0];
  const readingEvidence =
    useAi && managerReading
      ? {
          reaction_ref: evidence?.reaction_ref,
          resonated: evidence?.resonated,
          reason: managerReading,
          source: "reading",
          label: "상대가 공개한 답변에서 읽은 점",
          quote: quotation ?? null,
        }
      : evidence;
  return (
    <section
      aria-label="소개 프로필"
      className="introduction-arrival intro-cover intro-with-portrait"
    >
      <div className="intro-portrait">
        {src && src !== failedSrc ? (
          <img
            src={src}
            alt={`${candidate.name ?? "상대"} 프로필 사진`}
            onError={() => setFailedSrc(src)}
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <UserRound className="m-auto size-10" aria-hidden="true" />
        )}
        <div className="intro-identity">
          <h2 tabIndex={-1}>
            {candidate.name}
            {candidate.age !== null ? <span>{candidate.age}</span> : null}
          </h2>
          {candidate.job ? <p>{candidate.job}</p> : null}
        </div>
      </div>
      <div className="epi-caption">
        {showMemberPreview && previewQuote ? (
          <figure className="home-profile-excerpt">
            <figcaption className="sr-only">{candidate.name ?? "상대"}님의 프로필에서</figcaption>
            <blockquote className="reading-body line-clamp-2">“{previewQuote}”</blockquote>
          </figure>
        ) : showMemberPreview && shared ? (
          <p className="mt-3 text-sm text-muted-foreground">두 분 모두 고른 취향 · {shared}</p>
        ) : null}
        {managerReading ? (
          <div className="intro-reading">
            <IntroductionReason
              reason={managerReading}
              portrait={useAi && !aiConnection}
              evidence={readingEvidence}
              pair={viewer ? { self: viewer, other: candidate } : undefined}
              priority={priority}
              preview
            />
          </div>
        ) : null}
        <Link to="/intro" className="intro-preview-action pressable">
          {isMale ? "프로필 이어보기" : "프로필 읽어보기"}
        </Link>
      </div>
    </section>
  );
}

/**
 * 만남을 요청하고 상대 응답을 기다리는 상태. 유료 모드에서만 티켓 반환을 말한다.
 * 24시간 무응답이면 요청이 종료되므로(P3) 남은 시간을 실제로 보여준다 —
 * 지금까지는 "24시간 안에 오지 않으면" 이라는 정적 문구뿐이었다.
 * 상대가 24시간 안에 요청을 읽지 않았으면 서버가 기한을 72시간으로 늘려 준다
 * (meeting_request_deadline). deadlineAt 은 그 값을 그대로 받는다.
 */
function WaitingCard({
  now,
  deadlineAt,
  paid,
}: {
  now: number | null;
  deadlineAt: string | null;
  paid: boolean;
}) {
  const left = now === null || deadlineAt === null ? null : remaining(deadlineAt, now);

  return (
    <div className="rounded-surface bg-card px-5 py-5 shadow-card">
      <p className="flex items-center gap-1.5 text-3xs font-semibold text-muted-foreground">
        <Clock className="size-3.5" aria-hidden="true" />
        만남 요청
      </p>
      <p className="mt-2.5 text-sm leading-relaxed text-foreground">
        {deadlineAt === null ? (
          "상대의 답변을 기다리고 있어요."
        ) : left ? (
          <>
            <span className="font-semibold">{left}</span> 안에 답이 없으면{" "}
            {paid ? "사용한 만남 티켓이 돌아옵니다." : "이 요청은 종료돼요."}
          </>
        ) : paid ? (
          "답변 기한이 지났어요. 사용한 만남 티켓이 곧 돌아옵니다."
        ) : (
          "답변 기한이 지났어요. 요청 상태가 정리되는 중입니다."
        )}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        상대가 요청을 아직 읽지 못했다면 운영자가 직접 알리고, 요청한 지 3일까지 기다려요.
      </p>
    </div>
  );
}

/**
 * 약속 시각이 지난 만남 — 종료 후 상태를 분리해 다음 행동을 안내한다.
 *
 * 홈의 상태 기계가 confirmed_at 에서 끝나 있어서, 이틀 지난 약속에도 "만남이
 * 잡혔어요"와 지난 시각에 대한 "열립니다"가 그대로 남았다. 그리고 북극성인
 * 첫 만남 성사율의 유일한 원천(mark_met)에 닿는 길이 대화방 안 텍스트 링크
 * 하나뿐이었다(UX-11). 이 카드가 그 두 가지를 같이 해결한다.
 */
function AfterMeetingCard({
  meeting,
  counterpart,
  onDone,
  onInteractionStart,
}: {
  meeting: Meeting;
  counterpart: PublicProfile | null;
  onDone: (m: Meeting) => void;
  onInteractionStart: () => () => void;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const who = counterpart?.name ? `${counterpart.name}님과` : "";

  return (
    <div className="overflow-hidden rounded-surface bg-card shadow-card">
      <div className="px-5 pt-5 pb-4">
        <p className="text-3xs font-semibold text-muted-foreground">지난 만남</p>
        <p className="headline mt-2 text-xl">{who ? `${who} 만나셨나요?` : "만나셨나요?"}</p>
        {meeting.scheduled_at ? (
          <p className="mt-1.5 text-sm text-muted-foreground">
            {formatWhen(meeting.scheduled_at)} · {meeting.place_name}
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2 px-5 pb-5">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            navigate({ to: "/feedback", search: { meetingId: meeting.id, met: "no" } })
          }
          className="min-h-12 rounded-control border border-border text-sm font-semibold transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
        >
          못 만났어요
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            const release = onInteractionStart();
            setBusy(true);
            try {
              // 북극성 기록. 성사 여부만 먼저 받고, 자세한 후기는 다음 화면에서.
              onDone(await markMet(meeting.id));
              toast.success("기록했습니다. 어떠셨는지도 여쭤볼게요.");
              navigate({ to: "/feedback", search: { meetingId: meeting.id } });
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "기록에 실패했습니다.");
            } finally {
              setBusy(false);
              release();
            }
          }}
          className="app-primary-button min-h-12 rounded-control bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
        >
          {busy ? "기록하는 중…" : "만났어요"}
        </button>
      </div>
    </div>
  );
}

/** 만남이 확정된 상태 — 날짜·장소·사적 대화 오픈 시각을 홈이 책임진다. */
function ConfirmedCard({
  meeting,
  counterpart,
}: {
  meeting: Meeting;
  counterpart: PublicProfile | null;
}) {
  const [mapUrl, setMapUrl] = useState<string | null>(null);
  useEffect(() => {
    setMapUrl(null);
    if (!meeting.place_id) return;
    let alive = true;
    meetPlacesForMe()
      .then((places) => {
        if (alive)
          setMapUrl(places.find((place) => place.id === meeting.place_id)?.map_url ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [meeting.place_id]);
  return (
    <section className="home-appointment" aria-label="다음 약속">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="min-w-0 break-keep font-semibold">
          {counterpart?.name ? `${counterpart.name}님과의 약속` : "다음 약속"}
        </h2>
        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold">
          <Check className="size-3.5" aria-hidden="true" />
          확정
        </span>
      </div>
      <MeetingSummary
        scheduledAt={meeting.scheduled_at}
        placeName={meeting.place_name}
        placeUrl={mapUrl}
        prominent
      />
      <Link
        to="/chat/$id"
        params={{ id: meeting.id }}
        className="home-appointment-action pressable"
      >
        약속 보기
        <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </section>
  );
}

/** 자동 안내 카드 안에 들어가는 단일 행동 버튼. */
function CardAction({
  to,
  search,
  children,
}: {
  to: string;
  search?: Record<string, string>;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      search={search}
      /*
        카드 안에 뜬 알약이 아니라 **카드 밑변 전체**를 쓰는 막대다. 안에 뜬
        버튼은 카드 속의 또 다른 카드로 읽혀서, 읽을 것과 누를 것의 경계가
        흐려졌다. CandidatePreview 의 링크와 같은 모양으로 맞춘다.
      */
      className="app-primary-button flex min-h-14 items-center justify-center gap-2 bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
      <ArrowRight className="size-4" aria-hidden="true" />
    </Link>
  );
}
