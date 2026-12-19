import { IntroCriteria } from "@/components/assistant/IntroCriteria";
import { OpenAITransferNotice } from "@/components/assistant/OpenAITransferNotice";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Check, ChevronDown, ChevronLeft } from "lucide-react";

import { ProfileDetail } from "@/components/app/ProfileDetail";
import { Chip } from "@/components/onboarding/Chip";
import { EpisodeField, HaruStoryTurn } from "@/components/onboarding/HaruStoryTurn";
import { StepShell } from "@/components/onboarding/StepShell";
import type { Basics } from "@/components/onboarding/basics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  generateProfileStory,
  loadProfileInterviewDraft,
  saveProfileInterviewDraft,
  type Profile,
  type StoryGenerationResult,
} from "@/lib/api";
import {
  FOLLOWUP_LABELS,
  hasStoryMaterial,
  migrateInterviewV2,
  sourceIdsFor,
  type ProfileInterviewV3Data,
} from "@/lib/profileInterviewV3";
import { hasContactDetail } from "@/lib/profileInterview";
import {
  INTERVIEW_CHOICE_PAGES,
  approvedProfileSignals,
} from "../../../supabase/functions/_shared/profile-signals";
import { PROFILE_INTERVIEW_PROMPTS } from "@/lib/profileInterviewPrompts";
import { addEpisode, episodePrompt } from "@/lib/profileEpisode";
import {
  consistencyPrompts,
  selectedProfileInput,
  firstReplyAdvice,
  firstMeetingTip,
  conditionalSummary,
  profileDraftHint,
  profileAnswerCoaching,
  profileCoachingSources,
  type ProfileCoachingSource,
} from "@/lib/profileCoaching";
import { isProfileFiller } from "../../../supabase/functions/_shared/profile-editing";
import { toProfileView } from "@/lib/profileView";
import {
  CHOICE_QUESTIONS,
  STORY_QUESTIONS,
  storyFromAnswers,
  validProfileStory,
  type ProfileStoryV3,
  type StorySectionId,
} from "@/lib/profileStory";

type SaveStatus = "saved" | "saving" | "error" | "conflict";
const CORE_KEYS: StorySectionId[] = ["daily_life", "getting_closer", "conversation"];
const INTERVIEW_STAGES: string[] = [
  "start",
  "choices0",
  "choices1",
  "choices2",
  "story0",
  "story1",
  "story2",
  "analyzing",
  "followups",
  "understanding",
  "review",
  "preview",
];

const HELD_DRAFT = "내 답변과 뜻이 달라질 수 있어 초안을 보류했어요.";

function resultError(result: StoryGenerationResult): string {
  if (result.status === "needs_input") return "내 이야기를 조금만 더 알려주세요.";
  if (result.status !== "error") return "";
  switch (result.code) {
    case "budget_exhausted":
      return "지금은 AI 작성 지원을 쉬고 있어요. 답변은 저장돼 있어요. 직접 작성으로 프로필을 완성할 수 있어요.";
    case "rate_limited":
    case "daily_limit":
      return "오늘은 소개글 생성 횟수를 모두 사용했어요. 직접 정리하거나 내일 다시 시도해 주세요.";
    case "config_error":
    case "provider_request_invalid":
      return "소개글 생성 설정을 확인하고 있어요. 답변은 저장되어 있어요.";
    case "grounding_failed":
      return HELD_DRAFT;
    case "invalid_output":
      return "소개글을 다듬는 과정이 끝나지 않았어요. 다시 시도해 주세요.";
    default:
      return "소개글을 다듬는 데 문제가 생겼어요. 답변은 저장되어 있어요.";
  }
}

function SourceNotes({ sources, label }: { sources: ProfileCoachingSource[]; label: string }) {
  if (!sources.length) return null;
  return (
    <details className="group mt-2 text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-control py-2 font-medium text-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <dl className="space-y-4 pb-3 pt-1">
        {sources.map((source) => (
          <div key={source.id}>
            <dt className="text-xs leading-relaxed text-muted-foreground">{source.label}</dt>
            <dd className="mt-1 break-words whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {source.text}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function ProfileInterviewV3({
  userId,
  member,
  basics,
  editing,
  progressStep,
  progressTotal,
  onBack,
  onDone,
}: {
  userId: string;
  member: Profile | null;
  basics: Basics;
  editing: boolean;
  progressStep: number;
  progressTotal: number;
  onBack: () => void;
  onDone: (
    revision: number,
    runId?: number,
    decision?: "accepted" | "edited" | "discarded",
  ) => Promise<void>;
}) {
  const [data, setData] = useState<ProfileInterviewV3Data>(() =>
    migrateInterviewV2(null, member, basics),
  );
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const advancingRef = useRef(false);
  const [editingCopy, setEditingCopy] = useState(false);
  const revisionRef = useRef(0);
  const lastSavedRef = useRef<string | null>(null);
  const currentDataRef = useRef(data);
  currentDataRef.current = data;
  const queueRef = useRef<Promise<number>>(Promise.resolve(0));
  const publishingRef = useRef(false);
  const requestingRef = useRef(false);
  const conflictRef = useRef(false);
  const initialInputsRef = useRef({ member, basics });
  const loadStartedRef = useRef(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const row = await loadProfileInterviewDraft(userId);
      if (row) {
        const next = migrateInterviewV2(
          row.data,
          initialInputsRef.current.member,
          initialInputsRef.current.basics,
        );
        setData(next);
        revisionRef.current = row.revision;
        lastSavedRef.current = JSON.stringify(row.data);
        setEditingCopy(next.mode === "manual");
      }
      setLoaded(true);
    } catch {
      setLoadError(true);
    }
  }, [userId]);

  useEffect(() => {
    if (loadStartedRef.current) return;
    loadStartedRef.current = true;
    void load();
  }, [load]);

  const persist = useCallback((snapshot: ProfileInterviewV3Data) => {
    const next = queueRef.current
      .catch(() => revisionRef.current)
      .then(async () => {
        if (conflictRef.current) throw new Error("다른 화면에서 수정한 내용이 있어요.");
        setSaveStatus("saving");
        try {
          const revision = await saveProfileInterviewDraft(
            snapshot as unknown as import("@/lib/database.types").Json,
            revisionRef.current,
          );
          revisionRef.current = revision;
          lastSavedRef.current = JSON.stringify(snapshot);
          setSaveStatus(
            JSON.stringify(snapshot) === JSON.stringify(currentDataRef.current)
              ? "saved"
              : "saving",
          );
          return revision;
        } catch (caught) {
          if ((caught as { code?: string }).code === "PT409") {
            conflictRef.current = true;
            setSaveStatus("conflict");
          } else setSaveStatus("error");
          throw caught;
        }
      });
    queueRef.current = next;
    return next;
  }, []);

  useEffect(() => {
    if (
      !loaded ||
      publishingRef.current ||
      conflictRef.current ||
      JSON.stringify(data) === lastSavedRef.current
    )
      return;
    setSaveStatus("saving");
    const timer = window.setTimeout(() => {
      // Publication uses the final saved revision. A previously scheduled
      // autosave must not increment it while onDone is still in flight.
      if (
        !publishingRef.current &&
        !advancingRef.current &&
        !requestingRef.current &&
        JSON.stringify(data) === JSON.stringify(currentDataRef.current)
      )
        void persist(data).catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [data, loaded, persist]);

  const advance = async (next: ProfileInterviewV3Data) => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    setAdvancing(true);
    setActionError("");
    try {
      await persist(next);
      currentDataRef.current = next;
      setData(next);
      setSaveStatus("saved");
    } catch {
      setActionError("저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      advancingRef.current = false;
      setAdvancing(false);
    }
  };

  const editInput = (patch: Partial<ProfileInterviewV3Data>) => {
    setData((current) => ({
      ...current,
      ...patch,
      sourceRevision: current.sourceRevision + 1,
      understandingConfirmed: false,
      generatedStory: null,
      generatedRunId: undefined,
      privateCoach: null,
    }));
  };

  const updateEpisode = (prompt: NonNullable<ReturnType<typeof episodePrompt>>, detail: string) => {
    setActionError("");
    editInput({
      answers: { ...data.answers, [prompt.marker.section]: addEpisode(prompt.opening, detail) },
      episode: prompt.marker,
    });
  };
  const offer = (prompt: NonNullable<ReturnType<typeof episodePrompt>>) => ({
    ...prompt.marker,
    openingLength: data.answers[prompt.marker.section].length,
  });

  // Keep the older follow-up screens for interrupted saved drafts.
  const reviewAnswers = () => {
    if (requestingRef.current || advancingRef.current) return;
    if (!hasStoryMaterial(data)) {
      setActionError("선택한 항목이나 짧은 이야기 하나가 필요해요. 직접 쓰셔도 좋아요.");
      return;
    }
    const prompt = episodePrompt(data);
    void advance({
      ...data,
      stage: "review",
      episode: data.episode ?? (prompt?.expanded ? offer(prompt) : undefined),
      understanding: [],
      contradictions: [],
      followupIds: [],
      generationError: undefined,
    });
  };

  const generate = async () => {
    if (requestingRef.current || advancingRef.current) return;
    if (!hasStoryMaterial(data)) {
      setActionError("소개할 이야기를 하나만 더 알려주세요.");
      return;
    }
    requestingRef.current = true;
    setBusy(true);
    setActionError("");
    const snapshot = data;
    try {
      await persist(snapshot);
      const result = await generateProfileStory({
        mode: "compose",
        ...selectedProfileInput(snapshot),
      });
      if (result.status === "success" && "story" in result && validProfileStory(result.story)) {
        await advance({
          ...snapshot,
          stage: "preview",
          story: result.story,
          generatedStory: result.story,
          generatedRunId: result.runId,
          privateCoach: result.privateCoach ?? null,
          mode: "interview",
          storySourceRevision: snapshot.sourceRevision,
          generationError: undefined,
        });
        setEditingCopy(false);
      } else
        setActionError(resultError(result) || "소개글을 확인하지 못했어요. 다시 시도해 주세요.");
    } catch {
      setActionError("답변을 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      requestingRef.current = false;
      setBusy(false);
    }
  };

  const manual = () => {
    const approved = selectedProfileInput(data);
    let story =
      data.story && data.storySourceRevision === data.sourceRevision
        ? data.story
        : storyFromAnswers(approved.answers);
    // A failed check must never put the rejected rewrite in the editor.
    // Keep the author's literal reply and its public context, even for a
    // fragment like “바나나우유요”. The user still reviews before saving.
    if (held && approved.episode?.rhythm && !story.headline) {
      const reply = approved.answers.daily_life?.trim();
      if (reply && reply.length >= 5) {
        story = { ...story, headline: approved.episode.rhythm, summary: reply };
      }
    }
    void advance({
      ...data,
      stage: "preview",
      mode: "manual",
      story,
      storySourceRevision: data.sourceRevision,
      generatedStory: null,
      generatedRunId: undefined,
      privateCoach: null,
    });
    setEditingCopy(true);
  };

  const picked = useMemo(() => sourceIdsFor(data), [data]);
  const publishable = profileCoachingSources(data, picked, "public").filter(
    (s) => !isProfileFiller(s.text),
  );
  const held = data.stage === "review" && actionError === HELD_DRAFT;
  const retryPrompt =
    held && !data.episode && publishable.some((s) => s.id === "answer:conversation")
      ? profileAnswerCoaching("conversation", data.answers.conversation)
      : null;
  const story = data.story;
  const preview = toProfileView({
    name: basics.name,
    birth: basics.birth,
    job: basics.job,
    mbti: basics.mbti,
    smoking: basics.smoking,
    drinking: basics.drinking,
    hub_id: member?.hub_id ?? null,
    photo_url: basics.photos[0] ?? null,
    photo_paths: basics.photos,
    headline: story?.headline ?? "",
    intro: story?.summary ?? "",
    profile_story: story,
    profile_public_signals: approvedProfileSignals(data.choices, data.publicIds),
    interests: [],
    match_tags: [],
    topics: [],
    details: {},
  });

  const indicator =
    loaded && data.stage !== "start" ? (
      <p
        aria-live="polite"
        className={`flex items-center gap-1 text-xs font-normal ${saveStatus === "error" || saveStatus === "conflict" ? "text-destructive" : "text-muted-foreground"}`}
      >
        {saveStatus === "saved" && <Check aria-hidden="true" className="size-3.5" />}
        {saveStatus === "saving"
          ? "저장 중…"
          : saveStatus === "saved"
            ? "저장됨"
            : "저장 확인 필요"}
      </p>
    ) : null;
  const shell = (
    title: string,
    description: string,
    children: ReactNode,
    eyebrow = "하루와 프로필 준비",
    turn?: { back: () => void; count: string; actions: ReactNode },
  ) => (
    <StepShell
      interview={{
        count: turn?.count,
        back: turn && (
          <Button
            variant="ghost"
            size="icon"
            className="-ml-3 text-foreground [&_svg]:size-5"
            aria-label="이전"
            disabled={busy || advancing || saveStatus === "conflict"}
            onClick={turn.back}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
        ),
      }}
      step={progressStep}
      total={progressTotal}
      progressLabel="프로필 작성"
      progress={
        (progressStep -
          1 +
          (INTERVIEW_STAGES.indexOf(data.stage === "error" ? "analyzing" : data.stage) + 1) /
            (INTERVIEW_STAGES.length + 1)) /
        progressTotal
      }
      transitionKey={data.stage}
      eyebrow={eyebrow}
      eyebrowAction={indicator}
      title={title}
      description={description}
    >
      <fieldset
        disabled={busy || advancing || saveStatus === "conflict"}
        aria-busy={busy || advancing}
        className="min-w-0"
      >
        {children}
      </fieldset>
      {actionError && data.stage !== "review" ? (
        <p role="alert" className="mt-5 text-sm text-destructive">
          {actionError}
        </p>
      ) : null}
      {saveStatus === "conflict" ? (
        <div
          role="alert"
          className="mt-5 space-y-3 rounded-control border border-destructive p-4 text-sm"
        >
          <p>다른 화면에서 수정했어요. 입력은 이 화면에 남아 있습니다.</p>
          <Button variant="outline" onClick={() => window.location.reload()}>
            저장된 내용 보기
          </Button>
        </div>
      ) : saveStatus === "error" ? (
        <div role="alert" className="mt-5 text-sm text-destructive">
          <p>저장되지 않았어요. 입력한 내용은 이 화면에 남아 있어요.</p>
          <Button
            variant="outline"
            className="mt-3"
            disabled={busy || advancing}
            onClick={() => {
              setActionError("");
              void persist(data).catch(() => undefined);
            }}
          >
            다시 저장하기
          </Button>
        </div>
      ) : null}
      {turn && (
        <fieldset
          disabled={busy || advancing || saveStatus === "conflict"}
          className="mt-auto min-w-0 pt-9"
        >
          {turn.actions}
        </fieldset>
      )}
    </StepShell>
  );

  if (!loaded)
    return shell(
      "프로필을 불러오고 있어요",
      "",
      loadError ? (
        <Button onClick={() => void load()}>다시 시도</Button>
      ) : (
        <p className="text-sm text-muted-foreground">잠시만요…</p>
      ),
    );

  if (data.stage === "start")
    return shell(
      "내 이야기를 시작해 볼까요?",
      "세 가지 이야기를 들려주세요. 공개할 답을 고르면 하루가 소개글로 다듬어 드려요.",
      <>
        {data.story ? (
          <p className="mb-5 text-sm text-muted-foreground">
            이전에 쓴 프로필은 마지막에 다시 확인할 수 있어요.
          </p>
        ) : null}
        <Button
          size="lg"
          className="w-full"
          onClick={() => void advance({ ...data, stage: "choices0" })}
        >
          시작하기
        </Button>
        <Button size="lg" variant="outline" className="mt-3 w-full" onClick={manual}>
          직접 쓰기
        </Button>
        <Button variant="ghost" className="mt-5" onClick={onBack}>
          이전
        </Button>
      </>,
    );

  if (data.stage.startsWith("choices")) {
    const page = Number(data.stage.slice(-1));
    const questions = INTERVIEW_CHOICE_PAGES[page as 0 | 1 | 2].map((id) =>
      CHOICE_QUESTIONS.find((question) => question.id === id)!,
    );
    return shell(
      "나에게 편한 방식",
      [
        "일상과 첫 만남에서 편한 쪽을 알려주세요.",
        "연락·약속은 어떤 방식이 편한가요? 이 두 답은 공개하지 않아요.",
        "어떤 관계와 배려가 편한지 골라주세요. 건너뛰어도 괜찮아요.",
      ][page],
      <>
        <div className="space-y-5">
          {questions.map((question) => (
            <div key={question.id} className="py-1">
              <fieldset className="min-w-0">
                <legend className="break-keep text-base font-semibold leading-snug text-foreground">
                  {question.title}
                </legend>
                <p className="mt-1 text-xs text-muted-foreground">
                  {question.max === 1 ? "한 가지" : `최대 ${question.max}가지`} · 선택
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {question.options.map((option) => (
                    <Chip
                      key={option}
                      selected={(data.choices[question.id] ?? []).includes(option)}
                      onClick={() => {
                        const current = data.choices[question.id] ?? [];
                        const next = current.includes(option)
                          ? current.filter((item) => item !== option)
                          : [...current, option].slice(-question.max);
                        editInput({
                          choices: { ...data.choices, [question.id]: next },
                          publicIds: [
                            ...new Set([
                              ...data.publicIds,
                              ...(["contact", "planning"].includes(question.id)
                                ? []
                                : next.map(
                                    (item) =>
                                      `choice:${question.id}:${(question.options as readonly string[]).indexOf(item)}`,
                                  )),
                            ]),
                          ],
                        });
                      }}
                    >
                      {option}
                    </Chip>
                  ))}
                </div>
                <label
                  htmlFor={`custom-${question.id}`}
                  className="mt-4 block text-xs text-muted-foreground"
                >
                  직접 적기 · 선택
                </label>
                <Input
                  id={`custom-${question.id}`}
                  className="mt-2 text-base"
                  maxLength={100}
                  value={data.choiceCustom[question.id] ?? ""}
                  placeholder="내 말로 적어도 좋아요"
                  onChange={(event) =>
                    editInput({
                      choiceCustom: { ...data.choiceCustom, [question.id]: event.target.value },
                      publicIds: [
                        ...new Set([
                          ...data.publicIds,
                          ...(["contact", "planning"].includes(question.id)
                            ? []
                            : [`choice:${question.id}:custom`]),
                        ]),
                      ],
                    })
                  }
                />
                {["contact", "planning"].includes(question.id) ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    이 답은 기본적으로 프로필에 공개되지 않아요.
                  </p>
                ) : null}
              </fieldset>
            </div>
          ))}
        </div>
        <div className="mt-8 flex gap-2">
          <Button
            variant="ghost"
            onClick={() =>
              void advance({
                ...data,
                stage:
                  page === 0 ? "start" : (`choices${page - 1}` as ProfileInterviewV3Data["stage"]),
              })
            }
          >
            이전
          </Button>
          <Button
            size="lg"
            className="flex-1"
            onClick={() =>
              void advance({
                ...data,
                stage:
                  page === 2 ? "story0" : (`choices${page + 1}` as ProfileInterviewV3Data["stage"]),
              })
            }
          >
            다음
          </Button>
        </div>
      </>,
      `선택 ${page + 1} / 3`,
    );
  }

  if (data.stage.startsWith("story")) {
    const index = Number(data.stage.slice(-1));
    const question = STORY_QUESTIONS[index];
    const prompt = PROFILE_INTERVIEW_PROMPTS[question.id];
    const value = data.answers[question.id];
    const episode = episodePrompt(data, question.id);
    const last = index === CORE_KEYS.length - 1;
    return shell(
      prompt.question,
      "",
      <HaruStoryTurn
        key={question.id}
        episode={episode}
        onOffer={() => {
          if (episode && !data.episode)
            setData((current) => ({
              ...current,
              episode: offer(episode),
            }));
        }}
        onDetail={(detail) => episode && updateEpisode(episode, detail)}
        guide={prompt.guide}
        value={value}
        onChange={(answer) => {
          setActionError("");
          editInput({
            answers: { ...data.answers, [question.id]: answer },
            episode: data.episode?.section === question.id ? undefined : data.episode,
          });
        }}
      />,
      `이야기 ${index + 1} / 3`,
      {
        count: `${index + 1} / 3`,
        actions: (
          <>
            <Button
              size="lg"
              className="w-full"
              onClick={
                last
                  ? reviewAnswers
                  : () =>
                      void advance({
                        ...data,
                        stage: `story${index + 1}` as ProfileInterviewV3Data["stage"],
                      })
              }
            >
              {last ? "답변 모아보기" : "다음 이야기"}
            </Button>
            {last && (
              <Button variant="ghost" className="mt-1 w-full" onClick={manual}>
                직접 소개글 쓰기
              </Button>
            )}
          </>
        ),
        back: () =>
          void advance({
            ...data,
            stage:
              index === 0 ? "choices2" : (`story${index - 1}` as ProfileInterviewV3Data["stage"]),
          }),
      },
    );
  }

  if (data.stage === "analyzing" || data.stage === "error")
    return shell(
      "답변을 이어서 볼까요?",
      "남겨둔 이야기에서 공개할 내용만 골라주세요.",
      <>
        <Button size="lg" className="w-full" onClick={reviewAnswers}>
          답변 모아보기
        </Button>
        <Button
          variant="ghost"
          className="mt-2 w-full"
          onClick={() => void advance({ ...data, stage: "story2" })}
        >
          답변 수정
        </Button>
        <Button variant="ghost" className="w-full" onClick={manual}>
          직접 소개글 쓰기
        </Button>
      </>,
    );

  if (data.stage === "followups")
    return shell(
      "조금만 더 들려주세요",
      "첫 대화의 실마리가 될 수 있어요. 건너뛰어도 괜찮아요.",
      <>
        <div className="space-y-5">
          {data.followupIds.map((id) => (
            <div key={id}>
              <label htmlFor={`followup-${id}`} className="break-keep text-base font-semibold">
                {FOLLOWUP_LABELS[id]}
              </label>
              <Textarea
                id={`followup-${id}`}
                className="mt-3 text-base"
                rows={3}
                maxLength={300}
                value={data.followups[id] ?? ""}
                onChange={(event) =>
                  editInput({
                    followups: { ...data.followups, [id]: event.target.value },
                    publicIds: [...new Set([...data.publicIds, `followup:${id}`])],
                  })
                }
              />
            </div>
          ))}
        </div>
        <Button
          size="lg"
          className="mt-8 w-full"
          onClick={() => void advance({ ...data, stage: "understanding" })}
        >
          계속하기
        </Button>
        <Button
          variant="ghost"
          className="mt-3 w-full"
          onClick={() => void advance({ ...data, stage: "understanding" })}
        >
          건너뛰기
        </Button>
      </>,
    );

  if (data.stage === "understanding")
    return shell(
      "이렇게 이해했어요",
      "내 뜻과 같은가요? 원래 답변도 펼쳐볼 수 있어요.",
      <>
        {data.understanding.length ? (
          <ul className="space-y-1">
            {data.understanding.map((fact, index) => (
              <li key={index} className="py-4 text-base leading-relaxed">
                {fact.text}
                <SourceNotes
                  sources={profileCoachingSources(data, fact.sourceIds, "owner")}
                  label="참고한 내 답변 보기"
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            다음 화면에서 소개할 이야기를 직접 골라 주세요.
          </p>
        )}
        {data.contradictions.length ? (
          <div className="mt-5 rounded-control bg-muted p-4">
            <p className="text-sm font-semibold">한 번만 확인해 주세요</p>
            {data.contradictions.map((item) => (
              <p key={item} className="mt-2 text-sm">
                {item}
              </p>
            ))}
          </div>
        ) : null}
        <Button
          size="lg"
          className="mt-8 w-full"
          onClick={() => void advance({ ...data, stage: "review", understandingConfirmed: true })}
        >
          {data.understanding.length ? "맞아요" : "이야기 고르기"}
        </Button>
        <Button
          variant="outline"
          className="mt-3 w-full"
          onClick={() => void advance({ ...data, stage: "story0" })}
        >
          내 이야기 수정
        </Button>
      </>,
    );

  if (data.stage === "review") {
    const episode = episodePrompt(data);
    const episodeId = episode ? "answer:" + episode.marker.section : null;
    const optionalRow =
      data.episode?.where === "review" && data.episode.rhythm
        ? "answer:" + data.episode.section
        : null;
    const extraId = episodeId ?? optionalRow;
    const reviewIds = extraId && !picked.includes(extraId) ? [extraId, ...picked] : picked;
    const checks = consistencyPrompts(
      publishable.map((s) => s.text).join("\n"),
      basics.smoking,
      basics.drinking,
    );
    return shell(
      "프로필에 담을 이야기",
      "선택한 답변만 소개글로 다듬어요. 공개하지 않을 내용은 빼주세요.",
      <>
        {checks.map((text) => (
          <p key={text} role="status" className="mb-3 break-keep text-sm text-muted-foreground">
            {text}
          </p>
        ))}
        <div className="space-y-1">
          {reviewIds
            .filter((id) => !id.startsWith("choice:contact") && !id.startsWith("choice:planning"))
            .map((id) => {
              const text = id.startsWith("answer:")
                ? data.answers[id.slice(7) as StorySectionId]
                : id.startsWith("followup:")
                  ? data.followups[id.slice(9)]
                  : (() => {
                      const parts = id.split(":");
                      return parts[2] === "custom"
                        ? data.choiceCustom[parts[1]]
                        : data.choices[parts[1]]?.find(
                            (option) =>
                              CHOICE_QUESTIONS.find((q) => q.id === parts[1])?.options[
                                Number(parts[2])
                              ] === option,
                          );
                    })();
              const followup = episodeId === id ? episode : null;
              const emptyOptional = id === optionalRow && (!text || isProfileFiller(text));
              if (!followup && !emptyOptional && (!text || isProfileFiller(text))) return null;
              return (
                <div key={id}>
                  <label className="flex min-h-12 cursor-pointer items-start gap-3 py-3 text-sm leading-relaxed">
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0 accent-selection"
                      checked={data.publicIds.includes(id)}
                      onChange={(event) => {
                        setActionError("");
                        const checked = event.currentTarget.checked;
                        setData((current) => ({
                          ...current,
                          publicIds: checked
                            ? [...new Set([...current.publicIds, id])]
                            : current.publicIds.filter((item) => item !== id),
                          sourceRevision: current.sourceRevision + 1,
                          story: null,
                          generatedStory: null,
                          generatedRunId: undefined,
                          privateCoach: null,
                        }));
                      }}
                    />
                    <span className="min-w-0 break-keep whitespace-pre-line [overflow-wrap:anywhere]">
                      {followup || emptyOptional ? followup?.opening || "한 줄 더 담기" : text}
                    </span>
                  </label>
                  {followup && (
                    <EpisodeField
                      episode={followup}
                      onOpen={() =>
                        setData((current) => ({ ...current, episode: offer(followup) }))
                      }
                      onChange={(detail) => updateEpisode(followup, detail)}
                    />
                  )}
                </div>
              );
            })}
        </div>
        {actionError && (
          <div
            role="alert"
            className="mt-5 break-keep rounded-control bg-muted p-4 text-sm leading-relaxed"
          >
            <p>{actionError}</p>
            {retryPrompt ? <p className="mt-1 font-medium">{retryPrompt}</p> : null}
          </div>
        )}
        {held && data.episode ? (
          <Button size="lg" className="mt-4 w-full" onClick={manual}>
            내 답변으로 이어 쓰기
          </Button>
        ) : held ? (
          <Button
            size="lg"
            className="mt-4 w-full"
            onClick={() => void advance({ ...data, stage: "story2" })}
          >
            이야기 한 줄 보태기
          </Button>
        ) : (
          <>
            <p className="mt-4 text-sm leading-relaxed">
              선택한 답변과 키워드를 OpenAI에 보내 소개글과 첫 대화 팁을 만들어요.
            </p>
            <OpenAITransferNotice />
            <Button
              size="lg"
              className="mt-4 w-full"
              disabled={busy || !publishable.length}
              onClick={() => void generate()}
            >
              {busy ? "프로필을 다듬는 중…" : "국외 이전에 동의하고 프로필 만들기"}
            </Button>
          </>
        )}
        {!publishable.length ? (
          <p className="mt-2 text-sm text-muted-foreground" role="status">
            공개할 이야기를 하나 고르거나 직접 적어 주세요.
          </p>
        ) : null}
        {!(held && data.episode) && (
          <Button size="lg" variant="outline" className="mt-3 w-full" onClick={manual}>
            직접 정리하기
          </Button>
        )}
        <Button
          variant="ghost"
          className="mt-3 w-full"
          onClick={() => void advance({ ...data, stage: "story2" })}
        >
          답변 수정
        </Button>
      </>,
    );
  }

  const updateStory = (next: ProfileStoryV3) =>
    setData((current) => ({ ...current, story: next, privateCoach: null }));
  const updateSection = (id: StorySectionId, answer: string) => {
    const current = story ?? storyFromAnswers({});
    const meta = STORY_QUESTIONS.find((item) => item.id === id)!;
    const sections = current.sections.filter((section) => section.id !== id);
    if (answer.trim())
      sections.push({
        id,
        questionId: meta.questionId,
        questionVersion: 1,
        question: meta.question,
        answer,
      });
    sections.sort((a, b) => CORE_KEYS.indexOf(a.id) - CORE_KEYS.indexOf(b.id));
    updateStory({ ...current, sections });
  };
  const complete =
    story &&
    validProfileStory(story) &&
    story.summary.trim().length >= 5 &&
    !hasContactDetail(JSON.stringify(story)) &&
    data.storySourceRevision === data.sourceRevision;
  const coach = data.privateCoach;
  const unchangedStory =
    story && data.generatedStory && JSON.stringify(story) === JSON.stringify(data.generatedStory)
      ? story
      : null;
  const personalTip = unchangedStory ? firstMeetingTip(unchangedStory, coach) : null;
  const draftHint = unchangedStory ? profileDraftHint(unchangedStory) : null;
  const suggestion = unchangedStory && draftHint ? conditionalSummary(unchangedStory) : null;
  const replyTip = firstReplyAdvice(
    story?.sections.find((s) => s.id === "conversation")?.answer ?? "",
  );
  return shell(
    "이렇게 소개할까요?",
    "상대에게 보여줄 모습이에요. 확인하고 저장해 주세요.",
    <>
      {data.generatedStory ? (
        <div className="mb-6 text-sm leading-relaxed">
          {story && !editingCopy && (draftHint || story.summary !== data.generatedStory.summary) ? (
            <div role="status" aria-atomic="true">
              <p className="font-medium text-foreground">
                {story.summary === data.generatedStory.summary
                  ? "현재 카드 문장"
                  : "수정한 카드 문장"}
              </p>
              <p className="mt-1 break-keep [overflow-wrap:anywhere]">{story.summary}</p>
            </div>
          ) : (
            <p className="font-medium text-foreground">선택한 답변을 AI가 다듬은 초안이에요</p>
          )}
          {suggestion && story && !editingCopy ? (
            <div className="mt-3">
              <p className="font-medium text-foreground">바라는 모습이라면 이렇게 바꿔 보세요</p>
              <p className="mt-1 break-keep [overflow-wrap:anywhere]">{suggestion}</p>
              <Button
                type="button"
                variant="outline"
                className="mt-2"
                disabled={busy}
                onClick={() => updateStory({ ...story, summary: suggestion })}
              >
                이 문장으로 카드 수정
              </Button>
            </div>
          ) : draftHint || unchangedStory ? (
            <p className="mt-1 break-keep text-muted-foreground">
              {draftHint ??
                "내가 실제로 했던 말처럼 들리는지 읽어 보세요. 다른 부분은 직접 고칠 수 있어요."}
            </p>
          ) : null}
          <SourceNotes sources={publishable} label="프로필 재료로 고른 내 답변 보기" />
        </div>
      ) : null}
      {story ? <ProfileDetail p={preview} /> : null}
      {(personalTip || replyTip) && !editingCopy && complete ? (
        <details className="group mt-4 text-sm leading-relaxed">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-control py-2 font-medium text-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {personalTip
              ? "나만 보는 팁 · 상대가 이렇게 물어볼 수 있어요"
              : "나만 보는 팁 · 답장이 오면 이렇게 이어 보세요"}
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
          </summary>
          {personalTip ? (
            <div className="space-y-2 pb-3">
              <p className="break-keep text-base text-foreground [overflow-wrap:anywhere]">
                “{personalTip.opener}”
              </p>
              <p className="break-keep text-muted-foreground [overflow-wrap:anywhere]">
                {personalTip.reply}
              </p>
            </div>
          ) : (
            <p className="break-keep pb-2 text-muted-foreground">{replyTip}</p>
          )}
        </details>
      ) : null}
      {editingCopy ? (
        <fieldset disabled={busy} className="mt-7 min-w-0 space-y-5">
          <p className="text-sm leading-relaxed text-muted-foreground">
            여기서는 상대에게 보여줄 문장만 고쳐요. 인터뷰에서 남긴 원래 답변은 바뀌지 않아요.
          </p>
          <div>
            <label htmlFor="story-headline" className="text-sm font-semibold">
              한 줄 소개
            </label>
            <Input
              id="story-headline"
              className="mt-2 text-base"
              maxLength={35}
              value={story?.headline ?? ""}
              onChange={(event) =>
                updateStory({ ...(story ?? storyFromAnswers({})), headline: event.target.value })
              }
            />
          </div>
          <div>
            <label htmlFor="story-summary" className="text-sm font-semibold">
              카드에서 보일 짧은 소개
            </label>
            <Textarea
              id="story-summary"
              rows={3}
              className="mt-2 text-base"
              maxLength={300}
              value={story?.summary ?? ""}
              onChange={(event) =>
                updateStory({ ...(story ?? storyFromAnswers({})), summary: event.target.value })
              }
            />
          </div>
          {STORY_QUESTIONS.map((question) => (
            <div key={question.id}>
              <label
                htmlFor={`section-${question.id}`}
                className="break-keep text-sm font-semibold"
              >
                {question.question}
              </label>
              <Textarea
                id={`section-${question.id}`}
                rows={4}
                className="mt-2 text-base"
                maxLength={240}
                value={story?.sections.find((section) => section.id === question.id)?.answer ?? ""}
                onChange={(event) => updateSection(question.id, event.target.value)}
              />
            </div>
          ))}
          <Button variant="outline" onClick={() => setEditingCopy(false)}>
            수정 마치기
          </Button>
        </fieldset>
      ) : (
        <Button
          variant="outline"
          disabled={busy}
          className="mt-7 w-full"
          onClick={() => setEditingCopy(true)}
        >
          프로필 수정
        </Button>
      )}
      {data.generatedStory && !unchangedStory ? (
        <Button
          variant="ghost"
          className="mt-3 w-full"
          disabled={busy}
          onClick={() => updateStory(data.generatedStory!)}
        >
          처음 제안한 글 다시 보기
        </Button>
      ) : null}
      {complete && !editingCopy && <IntroCriteria owner={userId} placement="onboarding" />}
      <Button
        size="lg"
        className="mt-6 w-full"
        disabled={!complete || busy || saveStatus === "conflict"}
        onClick={async () => {
          if (!complete || publishingRef.current) return;
          publishingRef.current = true;
          setBusy(true);
          setActionError("");
          try {
            const revision = await persist(data);
            await onDone(
              revision,
              data.generatedRunId,
              data.generatedRunId
                ? JSON.stringify(story) === JSON.stringify(data.generatedStory)
                  ? "accepted"
                  : "edited"
                : undefined,
            );
          } catch {
            setActionError("저장하지 못했어요. 다시 시도해 주세요.");
          } finally {
            publishingRef.current = false;
            setBusy(false);
          }
        }}
      >
        {busy ? "저장 중…" : "프로필 저장하기"}
      </Button>
      {!complete ? (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {!story?.sections.length ? "질문 하나에 답을 적어 주세요. " : ""}한 줄 소개 3자, 카드 소개
          5자, 답변 5자 이상이 필요해요. 연락처·링크는 적을 수 없어요.
        </p>
      ) : null}
      <Button
        variant="ghost"
        className="mt-3 w-full"
        disabled={busy}
        onClick={() =>
          void advance({ ...data, stage: data.mode === "manual" ? "start" : "review" })
        }
      >
        이전
      </Button>
    </>,
  );
}
