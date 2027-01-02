import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, Clock3, Sparkles } from "lucide-react";
import { LetterArt } from "@/components/app/LetterArt";
import { epiDiscovery } from "@/lib/epiDiscovery";
import type { Profile, FirstIntroWait } from "@/lib/api";

const format = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function WaitingLetter({
  owner,
  wait,
  now,
  asOf,
}: {
  owner: Profile;
  wait?: FirstIntroWait | null;
  now: number | null;
  asOf: string;
}) {
  // 「오늘의 발견」은 화면에서 내렸다(2027-01-02 결정). 규칙으로 고른 문장인데 에피가
  // 새로 읽어 낸 것처럼 보였다. 다시 보여 주려면 이 값을 true 로 바꾼다.
  const showDiscovery = false;
  const discovery = showDiscovery ? epiDiscovery(owner, asOf) : null;
  const long = discovery && discovery.detail.length > 84;
  const next = wait?.next_check_at;
  const overdue = next && Date.parse(next) <= (now ?? Date.parse(asOf));
  return (
    <>
      <div className="epi-desk">
        <LetterArt writing />
      </div>
      <section
        className="epi-track"
        aria-label={wait ? "첫 소개 준비 소식" : "다음 소개 준비 소식"}
      >
        <ol aria-label="소개 준비 단계">
          <li>
            <Check size={15} aria-hidden="true" />
            프로필 확인
          </li>
          <li aria-current="step">상대 찾는 중</li>
          <li>소개 도착</li>
        </ol>
        {next && Number.isFinite(Date.parse(next)) ? (
          <div className="home-check-time">
            <Clock3 size={15} aria-hidden="true" />
            <span>
              {overdue ? "재확인 대기 중 · 예정 시각" : "다음 확인"}{" "}
              <time dateTime={next}>{format.format(new Date(next))}</time>
            </span>
          </div>
        ) : (
          <p>
            {wait
              ? "다음 확인 시각은 아직 정해지지 않았어요."
              : "소개가 도착하면 알림함에서 확인할 수 있어요."}
          </p>
        )}
        {wait?.reviewed_at && wait.review_step && (
          <div className="epi-reviewed">
            <p>
              {wait.review_step === "profile"
                ? "운영팀이 공개 프로필을 확인했어요."
                : "운영팀이 만남 선호를 확인했어요."}
            </p>
            <span>
              최근 확인 ·{" "}
              <time dateTime={wait.reviewed_at}>{format.format(new Date(wait.reviewed_at))}</time>
            </span>
          </div>
        )}
      </section>
      {discovery ? (
        <details className="epi-discovery" key={discovery.detail}>
          <summary className="pressable">
            <span className="epi-reason-label">
              <Sparkles size={16} aria-hidden="true" />
              오늘의 발견
              <ChevronDown size={16} aria-hidden="true" />
            </span>
            <span className="epi-reading">
              {long ? (
                <span className="epi-long-answer">“{discovery.detail}”</span>
              ) : (
                <mark>“{discovery.detail}”</mark>
              )}{" "}
              {discovery.insight}
            </span>
          </summary>
          <div className="epi-opener">
            <p>첫 인사는 이렇게 건네보세요</p>
            <p>“{discovery.opener}”</p>
            <Link to="/profile" className="pressable">
              내 프로필 보기
            </Link>
          </div>
        </details>
      ) : (
        <Link className="epi-discovery epi-invite pressable" to="/profile-edit">
          <span className="epi-reason-label">
            <Sparkles size={16} aria-hidden="true" />
            에피의 질문
          </span>
          <span className="epi-reading">요즘 쉬는 날, 가장 기다려지는 순간은 언제예요?</span>
          <span>내 프로필에 이야기 더하기</span>
        </Link>
      )}
    </>
  );
}
