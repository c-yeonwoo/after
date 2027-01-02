import { useEffect, useRef, useState, type ComponentProps } from "react";
import { HaruCoordination } from "./HaruCoordination";
import { useHaruCoordination } from "@/lib/useHaruCoordination";
import { HomeComposer } from "./HomeComposer";
import { AssistantConversation } from "./AssistantConversation";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUp, MessageCircle } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { AssistantMark } from "./AssistantMark";
import { ManagerMessage } from "./ManagerMessage";
import { AssistantActions } from "./AssistantActions";
import { assistantIntent, type AssistantIntent } from "@/lib/assistant";
import { assistantReply } from "@/lib/assistantExperience";
import { privateAssistantSafety } from "../../../supabase/functions/_shared/assistant-private";
import { useAssistantFlags } from "@/lib/useAssistantFlags";
import { useMe } from "@/lib/me";
import { setAssistantDraft } from "@/lib/assistantDraft";

export function AssistantDock(props: Omit<ComponentProps<typeof LegacyAssistantDock>, "flags">) {
  const { me } = useMe();
  const flags = useAssistantFlags(me?.id);
  /*
    에피 기능이 모두 꺼져 있으면 홈의 입력창과 빠른 도움 칩을 그리지 않는다
    (2027-01-02 결정). 꺼진 채로는 정해진 안내 문장만 답하는데 입력창은 AI 비서처럼
    보였다. 기능 스위치가 하나라도 켜지면 예전대로 나타난다. 켜졌는지 모르는
    동안(불러오는 중)에도 그리지 않는다 — 곧 사라질 입력창을 보여 주지 않기 위해서다.
  */
  const enabled =
    flags.data &&
    (flags.data.chat ||
      flags.data.memory ||
      flags.data.schedule ||
      flags.data.introduction ||
      flags.data.profileEdit);
  if (!enabled && !(flags.isError || flags.isPaused)) return null;
  if (!flags.data && me && me.onboarding_step >= 7) {
    return (
      <div className="py-4 text-sm text-muted-foreground" role="status">
        {flags.isError || flags.isPaused ? "대화를 불러오지 못했어요." : "대화를 불러오고 있어요…"}
        {flags.isError || flags.isPaused ? (
          <button
            type="button"
            className="ml-2 min-h-11 font-semibold text-primary-strong"
            onClick={() => void flags.refetch()}
          >
            다시 확인
          </button>
        ) : null}
      </div>
    );
  }
  // Keep the conversation mounted through a transient capability read failure.
  // Its own RPC enforces live consent/flags before any send.
  if (me && me.onboarding_step >= 7 && flags.data?.chat) {
    return (
      <AssistantConversation
        key={me.id}
        owner={me.id}
        compact
        context={props}
        unconsented={<LegacyAssistantDock {...props} flags={flags} />}
        showIdentity={props.showIdentity}
      />
    );
  }
  return <LegacyAssistantDock key={me?.id} {...props} flags={flags} />;
}

function LegacyAssistantDock({
  status,
  payments,
  waitUpdate,
  introReason,
  counterpartId,
  state,
  hasMeeting,
  hasOpenIntro,
  showIdentity = true,
  flags,
}: {
  status: string;
  payments?: boolean | null;
  waitUpdate?: string;
  introReason?: string | null;
  counterpartId?: string | null;
  state?: string;
  hasMeeting?: boolean;
  hasOpenIntro?: boolean;
  showIdentity?: boolean;
  flags: ReturnType<typeof useAssistantFlags>;
}) {
  const { me } = useMe();
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [intent, setIntent] = useState<AssistantIntent | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const [answeredFor, setAnsweredFor] = useState<string>();
  const cardKey = JSON.stringify([state, counterpartId, introReason]);
  const [safety, setSafety] = useState<string | null>(null);
  const commands = useHaruCoordination({
    owner: me?.id ?? "",
    enabled: Boolean(
      me && me.onboarding_step >= 7 && flags.data?.schedule && !flags.isPaused && !flags.isError,
    ),
    state,
    peer: counterpartId,
    profileEdit: flags.data?.profileEdit,
  });
  const replyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (intent || safety) replyRef.current?.scrollIntoView({ block: "nearest" });
  }, [intent, safety, lastQuestion]);
  const inputIntent = assistantIntent(input.trim());
  const awaitingCapabilities =
    flags.isPending && ["unknown", "edit", "edit_story", "coach_profile"].includes(inputIntent);
  const reply =
    intent && (intent !== "intro_reason" || answeredFor === cardKey)
      ? assistantReply(
          intent,
          {
            gender: me?.gender ?? null,
            complete: Boolean(me && me.onboarding_step >= 7),
            status,
            state,
            payments,
            introReason,
            waitUpdate,
            ownProfile: me,
            counterpartId,
            hasMeeting,
            hasOpenIntro,
            schedule: Boolean(flags.data?.schedule && !flags.isError && !flags.isPaused),
            introduction: Boolean(flags.data?.introduction && !flags.isError && !flags.isPaused),
            memory: Boolean(flags.data?.memory && !flags.isError && !flags.isPaused),
            profileEdit: Boolean(flags.data?.profileEdit && !flags.isError && !flags.isPaused),
          },
          lastQuestion ?? "",
        )
      : null;
  return (
    <section className="assistant-dock" aria-label="에피에게 물어보기">
      {showIdentity ? (
        <div className="flex items-center gap-2.5">
          <AssistantMark />
          <div>
            <h2 className="text-base font-semibold">{BRAND.assistantName}</h2>
            <p className="mt-1 text-xs text-muted-foreground">소개·프로필·약속 이용을 안내해요.</p>
          </div>
        </div>
      ) : null}
      {state !== "intro_available" && state !== "intro_delivered" ? (
        <div className="assistant-quick-actions" role="group" aria-label="빠른 도움">
          {(
            [
              ["profile", "내 프로필"],
              ["prepare", "대화 팁"],
              ["schedule", "일정 정리"],
            ] as const
          )
            .filter(
              ([key]) =>
                (key !== "schedule" || hasMeeting === true) &&
                (key !== "prepare" || (state === "meeting_confirmed" && flags.data?.introduction)),
            )
            .map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="assistant-quick-chip pressable"
                aria-pressed={intent === key}
                onFocus={(event) =>
                  event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })
                }
                onClick={() => {
                  setSafety(null);
                  setLastQuestion(null);
                  if (key === "schedule" && commands.submit("약속 일정 정리해줘")) {
                    setIntent(null);
                    return;
                  }
                  commands.clear();
                  setIntent(key);
                }}
              >
                <span className="assistant-quick-chip-label">
                  <MessageCircle aria-hidden="true" className="mr-1.5 size-3.5" />
                  {label}
                </span>
              </button>
            ))}
        </div>
      ) : null}
      {safety || reply ? (
        <div ref={replyRef}>
          <ManagerMessage text={safety ?? reply?.text ?? ""} className="mt-4" role="status">
            {!safety && reply ? (
              <AssistantActions
                actions={reply.actions}
                counterpartId={counterpartId}
                draft={me && lastQuestion ? { owner: me.id, text: lastQuestion } : undefined}
              />
            ) : null}
          </ManagerMessage>
        </div>
      ) : null}
      <HaruCoordination chat={commands} />
      <HomeComposer>
        <form
          className="assistant-composer flex items-center gap-2"
          aria-busy={awaitingCapabilities || commands.busy}
          onSubmit={(event) => {
            event.preventDefault();
            const text = input.trim();
            if (text && !commands.busy) {
              // Harm/privacy checks precede navigation. Transaction requests still
              // lead to explicit structured confirmation, never an automatic write.
              const refusal = privateAssistantSafety(text, { execution: false });
              if (refusal) {
                commands.clear();
                setLastQuestion(null);
                setSafety(refusal);
                setIntent(null);
                setInput("");
                return;
              }
              if (commands.submit(text)) {
                setSafety(null);
                setLastQuestion(null);
                setIntent(null);
                setInput("");
                return;
              }
              const next = assistantIntent(text);
              if (
                ["unknown", "coach_profile", "edit", "edit_story"].includes(next) &&
                flags.isPending
              )
                return;
              if (
                next === "edit_story" &&
                me?.onboarding_step &&
                me.onboarding_step >= 7 &&
                flags.data?.profileEdit &&
                !flags.isError &&
                !flags.isPaused
              ) {
                setAssistantDraft(me.id, text);
                void navigate({ to: "/assistant-profile" });
              } else if (
                (next === "unknown" || next === "coach_profile") &&
                me &&
                flags.data?.chat &&
                !flags.isError &&
                !flags.isPaused
              ) {
                setAssistantDraft(me.id, text);
                void navigate({ to: "/assistant", search: { panel: "chat" } });
              } else {
                setSafety(null);
                setLastQuestion(text);
                setAnsweredFor(next === "intro_reason" ? cardKey : undefined);
                setIntent(next);
              }
              setInput("");
            }
          }}
        >
          <input
            aria-label="에피에게 물어볼 내용"
            placeholder={commands.enabled ? commands.placeholder : "에피에게 소개·약속 물어보기"}
            disabled={commands.busy}
            value={input}
            maxLength={300}
            enterKeyHint="send"
            onChange={(event) => setInput(event.target.value)}
            className="min-w-0 flex-1 rounded-control bg-transparent px-3 py-2 text-base placeholder:text-muted-foreground outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim() || awaitingCapabilities || commands.busy}
            aria-label="에피에게 질문하기"
            aria-busy={commands.busy}
            className="app-primary-button pressable flex size-11 shrink-0 items-center justify-center rounded-control bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:bg-muted disabled:text-muted-foreground"
          >
            <ArrowUp className="size-5" />
          </button>
        </form>
      </HomeComposer>
    </section>
  );
}
