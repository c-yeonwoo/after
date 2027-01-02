import {
  publicSignalRows,
  comparePublicSignals,
} from "../../../supabase/functions/_shared/profile-signals";
import { Check, Quote } from "lucide-react";
import type { ReactNode } from "react";
import { ProfilePhotos } from "@/components/app/ProfilePhotos";
import { cn } from "@/lib/utils";
import type { ProfileStoryV3 } from "@/lib/profileStory";
import type { ConciergeProfile } from "@/lib/profileConcierge";
import { ProfileBasis } from "@/components/app/ProfileBasis";
import { ProfileConcierge } from "@/components/app/ProfileConcierge";

export type ProfileView = {
  name: string;
  age: number | null;
  job: string;
  mbti?: string;
  smoking?: string;
  drinking?: string;
  area?: string;
  /** Storage 경로들. 첫 장이 대표. */
  photos: string[];
  headline: string;
  intro: string;
  story?: ProfileStoryV3 | null;
  publicSignals?: Record<string, string[]>;
  interests: string[];
  matchTags: string[];
  topics: string[];
  answers: { q: string; a: string }[];
};

// 한 줄 소개 → 사진 → 기본 정보 → 인터뷰. 동일한 읽기 순서를 모든 프로필에 쓴다.

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pt-4 first:pt-0">
      <h3 className="text-base leading-snug font-semibold text-foreground">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** 칩 대신 문장형 목록 — 봉랍색 가운뎃점 하나만 장식이다. */
function Lines({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((t) => (
        <li key={t} className="flex gap-2.5 text-base leading-relaxed text-foreground">
          <span aria-hidden="true" className="text-primary-strong">
            ·
          </span>
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

function InterviewAnswer({ question, answer }: { question: string; answer: string }) {
  return (
    <section className="profile-interview">
      <h4 className="profile-question">{question}</h4>
      <p data-selectable className="profile-answer">
        {answer}
      </p>
    </section>
  );
}

export function ProfileDetail({
  p,
  viewer,
  own = false,
  assistantSignature,
  introductionNote,
  introductionTarget,
  readingFirst = false,
  introduced = false,
}: {
  p: ProfileView;
  viewer?: ConciergeProfile;
  own?: boolean;
  assistantSignature?: ReactNode;
  introductionNote?: ReactNode;
  introductionTarget?: string;
  readingFirst?: boolean;
  /** 자격 확인을 마치고 실제로 소개된 회원일 때만 켠다. 작성 중 미리보기에는 켜지 않는다. */
  introduced?: boolean;
}) {
  // Keep one subscription. Without a specific reason, lead with the verified reading, if available.
  const reading =
    viewer && !own ? (
      <ProfileConcierge
        profile={p}
        viewer={viewer}
        signature={assistantSignature}
        targetId={introductionTarget}
      />
    ) : null;
  const paragraphs = (p.intro || "")
    .split(/\n\s*\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  // 가입 기본값이 "소개글 = 한 줄 소개" 라 둘이 같은 사람이 많다. 같은 문장을 두 번 쓰지 않는다.
  if (paragraphs[0] && paragraphs[0] === p.headline?.trim()) paragraphs.shift();

  const facts = [
    { k: "직업", v: p.job },
    { k: "지역", v: p.area },
    { k: "MBTI", v: p.mbti },
    { k: "흡연", v: p.smoking },
    { k: "음주", v: p.drinking },
  ].flatMap(({ k, v }) => (v?.trim() ? [{ k, v: v.trim() }] : []));
  const styleComparison = comparePublicSignals(viewer?.publicSignals, p.publicSignals);

  const signalRows = publicSignalRows(p.publicSignals);
  const meetingStyle = signalRows.length ? (
    <section aria-label="만남 스타일" className="rounded-surface bg-muted/60 p-4">
      <h3 className="mb-3 text-base font-semibold">만남 스타일</h3>
      <dl className="space-y-3">
        {signalRows.map((row) => {
          const different = styleComparison.differences.some((item) => item.id === row.id);
          const shared =
            !own && viewer?.publicSignals?.[row.id]?.some((value) => row.values.includes(value));
          return (
            <div key={row.id}>
              <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                {row.label}
                {shared ? (
                  <span className="inline-flex items-center gap-1 font-medium text-foreground">
                    <Check className="size-3" aria-hidden="true" />
                    공통 선택
                  </span>
                ) : different && !own ? (
                  <span className="font-medium text-foreground">함께 맞춰볼 점</span>
                ) : null}
              </dt>
              <dd className="mt-1 text-sm leading-relaxed">{row.values.join(" · ")}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  ) : null;
  const interviewHeading = !own ? (
    <h3 className="flex items-center gap-2 text-lg font-semibold leading-snug">
      <Quote aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      {p.name ? `${p.name}님의 이야기` : "상대의 이야기"}
    </h3>
  ) : (
    <h3 className="text-base font-semibold leading-snug text-foreground">내가 들려준 이야기</h3>
  );

  return (
    <article className={cn("profile-sheet space-y-6", !own && "peer-profile")}>
      <header>
        <h2 className="text-[1.875rem] leading-[1.25] font-semibold tracking-[-0.03em] text-foreground">
          {p.name}
          {p.age ? (
            <span className="ml-2 font-sans text-base font-medium text-muted-foreground">
              {p.age}
            </span>
          ) : null}
        </h2>
        {p.headline ? (
          <blockquote className="mt-2">
            <p data-selectable className="reading-body text-pretty text-foreground">
              {p.headline}
            </p>
          </blockquote>
        ) : null}
      </header>

      {readingFirst ? reading : introductionNote}
      <ProfilePhotos key={p.photos.join("|")} paths={p.photos} name={p.name} />

      {facts.length > 0 ? (
        <dl className="profile-facts grid grid-cols-2 min-[360px]:grid-cols-3 gap-x-3 gap-y-4">
          {facts.map((f) => (
            <div key={f.k}>
              <dt className="text-xs text-muted-foreground">{f.k}</dt>
              <dd className="mt-1 break-keep break-words text-sm leading-snug font-medium">
                {f.v}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {introduced ? <ProfileBasis /> : null}

      {own ? meetingStyle : null}

      {readingFirst ? introductionNote : reading}

      {p.story?.sections.length ? (
        <div className="profile-stories space-y-5">
          {interviewHeading}
          {p.story.sections.map((section) => (
            <InterviewAnswer key={section.id} question={section.question} answer={section.answer} />
          ))}
        </div>
      ) : null}

      {!p.story &&
      (paragraphs.length ||
        p.interests.length ||
        p.answers.length ||
        p.matchTags.length ||
        p.topics.length) ? (
        <div className="space-y-5">
          {!own ? interviewHeading : null}
          {paragraphs.map((para) => (
            <p
              key={para}
              data-selectable
              className="break-keep break-words text-pretty text-base leading-[1.65] whitespace-pre-line text-foreground"
            >
              {para}
            </p>
          ))}

          {p.interests.length ? (
            <Section title="요즘 시간 쓰는 것">
              <Lines items={p.interests} />
            </Section>
          ) : null}

          {p.answers.length ? (
            <Section title="조금 더">
              <div className="space-y-5">
                {p.answers.map((a) => (
                  <InterviewAnswer key={a.q} question={a.q} answer={a.a} />
                ))}
              </div>
            </Section>
          ) : null}

          {p.matchTags.length ? (
            <Section title="잘 맞았던 사람">
              <Lines items={p.matchTags} />
            </Section>
          ) : null}

          {p.topics.length ? (
            <Section title="나누고 싶은 이야기">
              <Lines items={p.topics} />
            </Section>
          ) : null}
        </div>
      ) : null}
      {own ? null : meetingStyle}
      {own ? <ProfileConcierge profile={p} own signature={assistantSignature} /> : null}
    </article>
  );
}
