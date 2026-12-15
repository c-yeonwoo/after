import { useEffect, useRef, useState } from "react";
import { offlineAdvice } from "../../../supabase/functions/_shared/assistant-guidance";
import { privateAssistantSafety } from "../../../supabase/functions/_shared/assistant-private";
import { Send } from "lucide-react";
import { askTemporaryAssistant, type TemporaryExchange } from "@/lib/privateAssistant";
import { Button } from "@/components/ui/button";
import { AssistantTextarea } from "./AssistantTextarea";
import { ConversationFrame } from "./ConversationFrame";
import { revealInConversation } from "@/lib/assistantScroll";
import { ManagerMessage } from "./ManagerMessage";

type Props = {
  compact: boolean;
  embedded: boolean;
  initialQuestion: string;
  revision: number;
  available: boolean;
  onEnd: () => void;
};

// The transcript belongs to this mounted view. It never goes through the
// regular draft handoff, query cache, activity feed or saved-memory actions.
export function TemporaryConsultation({
  compact,
  embedded,
  initialQuestion,
  revision,
  available,
  onEnd,
}: Props) {
  const [input, setInput] = useState(initialQuestion);
  const [turns, setTurns] = useState<TemporaryExchange[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const lastReply = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const request = useRef<{ text: string; id: string } | null>(null);

  useEffect(() => {
    const discard = () => {
      pending.current?.abort();
      pending.current = null;
      request.current = null;
      setInput("");
      setTurns([]);
      setBusy(false);
      setError("");
    };
    if (!available) discard();
    window.addEventListener("pagehide", discard);
    return () => {
      window.removeEventListener("pagehide", discard);
      pending.current?.abort();
      pending.current = null;
    };
  }, [available]);

  useEffect(() => {
    if (turns.length) revealInConversation(lastReply.current, "nearest");
  }, [turns.length]);

  const send = async () => {
    const text = input.trim();
    if (!available || !text || pending.current) return;
    const safety = privateAssistantSafety(text, { execution: false });
    if (safety) {
      setError("");
      setTurns((previous) => [...previous, { question: text, answer: safety }]);
      request.current = null;
      setInput("");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    if (request.current?.text !== text) request.current = { text, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      const answer = await askTemporaryAssistant(
        text,
        // A local safety response is not context for the next model request.
        turns.filter((turn) => !privateAssistantSafety(turn.question, { execution: false })),
        request.current.id,
        revision,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setTurns((previous) => [...previous, { question: text, answer }]);
      setInput("");
      request.current = null;
    } catch (cause) {
      if (controller.signal.aborted) return;
      const code = cause instanceof Error ? cause.message : "";
      // A lost response cannot be replayed because its content was never saved.
      if (code === "duplicate_request") request.current = null;
      const basic = offlineAdvice(text);
      setError(
        basic && ["daily_limit", "generation_failed", "not_configured"].includes(code)
          ? "맞춤 답변 대신 기본 팁을 드릴게요. " + basic
          : code === "daily_limit"
            ? "오늘 상담 한도를 모두 사용했어요."
            : code === "duplicate_request"
              ? "이 답변은 보관하지 않아 다시 열 수 없어요. 새로 물어볼 수 있어요."
              : "답변을 받지 못했어요. 질문은 이 화면에만 남아 있어요.",
      );
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <ConversationFrame
      compact={compact}
      embedded={embedded}
      settingsMode={false}
      temporary
      footer={
        available ? (
          <form
            className="assistant-composer flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <AssistantTextarea
              inputRef={field}
              className="assistant-textarea min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base"
              autoComplete="off"
              aria-label="기억하지 않을 상담 내용"
              placeholder="여기서만 나눌 이야기"
              maxLength={1000}
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
            />
            <Button
              type="submit"
              size="icon"
              className="size-11 shrink-0"
              aria-label="임시 상담 보내기"
              disabled={busy || !input.trim()}
            >
              <Send className="size-4" />
            </Button>
          </form>
        ) : undefined
      }
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">기억하지 않기 켜짐</p>
        <Button variant="ghost" onClick={onEnd}>
          대화 끝내기
        </Button>
      </div>
      <p className="mb-4 text-sm leading-relaxed text-muted-foreground">
        {available
          ? "답변할 때만 AI에 보내요. 화면을 떠나면 사라지고 다음 상담이나 소개에 쓰이지 않아요."
          : "상담 설정이 바뀌었거나 연결이 끊겼어요. 대화를 끝내고 다시 열어 주세요."}
      </p>
      {available && (
        <div className="space-y-4" aria-label="임시 대화">
          {turns.map((turn, i) => (
            <div key={i}>
              <div className="assistant-user-message">
                <p className="whitespace-pre-wrap break-words">{turn.question}</p>
              </div>
              <ManagerMessage className="mt-3" text={turn.answer} />
            </div>
          ))}
          {busy && (
            <p role="status" className="text-sm">
              하루가 답하고 있어요…
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
          <div ref={lastReply} />
        </div>
      )}
    </ConversationFrame>
  );
}
