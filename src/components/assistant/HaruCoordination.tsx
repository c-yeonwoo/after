import { useQuery } from "@tanstack/react-query";
import { assistantRpc } from "@/lib/privateAssistant";
import { useHaruCoordination } from "@/lib/useHaruCoordination";
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUp } from "lucide-react";
import { MeetingPolicyNote } from "@/components/app/MeetingPolicyNote";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { revealInConversation } from "@/lib/assistantScroll";
import { privateAssistantSafety } from "../../../supabase/functions/_shared/assistant-private";
import { ManagerMessage } from "./ManagerMessage";
import { AssistantActions } from "./AssistantActions";
import { AssistantTextarea } from "./AssistantTextarea";

export function HaruCoordination({ chat }: { chat: ReturnType<typeof useHaruCoordination> }) {
  const { turns, busy, approve, owner } = chat;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!turns.length && !busy) return;
    const frame = requestAnimationFrame(() => revealInConversation(end.current, "end"));
    return () => cancelAnimationFrame(frame);
  }, [turns, busy]);
  if (!turns.length && !busy) return null;
  return (
    <section className="mt-2 space-y-4" aria-label="에피와 진행 중인 일" aria-live="polite">
      {turns.map(({ question, plan }, index) => {
        const current = index === turns.length - 1;
        const action = current ? plan.action : undefined;
        return (
          <div key={index}>
            {question ? <div className="assistant-user-message mb-2">{question}</div> : null}
            <ManagerMessage text={plan.text}>
              {action ? (
                <div className="mt-3">
                  {action.details.length ? (
                    <ul className="space-y-1 rounded-control bg-surface-subtle px-3 py-2.5 text-sm leading-snug font-medium break-keep text-foreground">
                      {action.details.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                  {action.fields.policy ? <MeetingPolicyNote /> : null}
                  <Button
                    className="mt-2 w-full touch-manipulation whitespace-normal"
                    type="button"
                    onClick={() => approve()}
                    disabled={busy}
                  >
                    {action.label}
                  </Button>
                </div>
              ) : null}
              {current && plan.link ? (
                <AssistantActions actions={[plan.link]} draft={{ owner, text: question }} />
              ) : null}
              {current && plan.draft ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => chat.submit("취소")}
                  className="mt-1 min-h-11 w-full touch-manipulation text-sm font-medium text-muted-foreground"
                >
                  초안 닫기
                </button>
              ) : null}
            </ManagerMessage>
          </div>
        );
      })}
      {busy ? (
        <p className="text-sm text-muted-foreground" role="status">
          최신 상태를 확인하고 있어요…
        </p>
      ) : null}
      <div ref={end} className="h-1" />
    </section>
  );
}

export function HaruMeetingSheet({
  owner,
  peer,
  name,
  onClose,
}: {
  owner: string;
  peer: string;
  name: string;
  onClose: (sent: boolean) => void;
}) {
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const consent = useQuery({
    queryKey: ["schedule-consent", owner],
    queryFn: () => assistantRpc<number | null>("assistant_temporary_revision"),
    retry: false,
    gcTime: 0,
  });
  const chat = useHaruCoordination({
    allowInterpretation: Boolean(consent.data && !consent.isError),
    owner,
    peer,
    enabled: true,
    meetingOnly: true,
    state: "intro_delivered",
  });
  const sent = chat.turns.at(-1)?.plan.link === "appointments";
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !chat.busy) onClose(sent);
      }}
    >
      <SheetContent
        side="bottom"
        className="mx-auto flex max-h-[95dvh] max-w-lg flex-col gap-2 rounded-t-3xl px-5 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <SheetTitle>{name} 님과의 약속</SheetTitle>
        <SheetDescription className={chat.turns.length ? "sr-only" : undefined}>
          시간과 장소를 알려주세요. 확인 후에만 보내요.
        </SheetDescription>
        <div data-assistant-scroll className="min-h-0 overflow-y-auto overscroll-contain">
          {!chat.turns.length ? (
            <ManagerMessage text="언제가 편하세요? ‘다음 주 화목 저녁 7시 강남역’처럼 말씀해 주세요." />
          ) : null}
          <HaruCoordination chat={chat} />
          {notice ? (
            <p role="status" className="mt-2 text-sm">
              {notice}
            </p>
          ) : null}
        </div>
        {sent ? (
          <Button onClick={() => onClose(true)}>홈에서 확인하기</Button>
        ) : (
          <>
            <form
              className="assistant-composer flex shrink-0 items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!input.trim() || chat.busy) return;
                const safe = privateAssistantSafety(input, { execution: false });
                if (safe) {
                  chat.clear();
                  setNotice(safe);
                  return;
                }
                if (chat.submit(input)) {
                  setInput("");
                  setNotice("");
                } else setNotice("어떤 날 몇 시가 좋은지, 어느 역이 편한지 알려주세요.");
              }}
            >
              <AssistantTextarea
                aria-label="에피에게 일정 말하기"
                inputRef={ref}
                maxLength={300}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={chat.busy}
                className="assistant-textarea min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-6"
                placeholder={chat.placeholder}
              />
              <Button
                size="icon"
                type="submit"
                aria-label="일정 전달"
                disabled={!input.trim() || chat.busy}
              >
                <ArrowUp className="size-4" />
              </Button>
            </form>
            <Link
              to="/ticket"
              className="flex min-h-11 shrink-0 items-center justify-center text-sm font-medium text-muted-foreground"
            >
              달력에서 직접 고르기
            </Link>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
