import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";

import { AssistantMark } from "@/components/assistant/AssistantMark";
import { Button } from "@/components/ui/button";
import { profileAnswerCoaching } from "@/lib/profileCoaching";
import type { StorySectionId } from "@/lib/profileStory";

function AnswerField({
  label,
  placeholder,
  value,
  limit,
  onChange,
  onSend,
}: {
  label: string;
  placeholder: string;
  value: string;
  limit: number;
  onChange: (text: string) => void;
  onSend?: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [value]);
  return (
    <div className="rounded-[1.35rem] bg-(--interview-answer) px-4 py-1 focus-within:ring-2 focus-within:ring-ring">
      <div className="flex items-end gap-2">
        <textarea
          ref={field}
          aria-label={label}
          id={onSend ? "story-answer" : "story-detail"}
          rows={1}
          maxLength={limit}
          placeholder={placeholder}
          className="my-2 min-h-6 max-h-40 min-w-0 flex-1 resize-none bg-transparent text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground"
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
        {onSend && value.trim() ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-3"
            aria-label="하루에게 답하기"
            onClick={onSend}
          >
            <span className="grid size-8 place-items-center rounded-full bg-foreground text-background">
              <ArrowUp aria-hidden="true" />
            </span>
          </Button>
        ) : !onSend && !value ? (
          <span className="my-2 text-xs leading-6 text-muted-foreground">선택</span>
        ) : null}
      </div>
      {limit - value.length <= 40 ? (
        <output className="block pb-1 text-right text-xs tabular-nums text-muted-foreground">
          {limit - value.length}자 남음
        </output>
      ) : null}
    </div>
  );
}

/** Keep the exchange in one existing answer. Never save Haru's question as the member's text. */
export function HaruStoryTurn({
  id,
  value,
  guide,
  onChange,
}: {
  id: StorySectionId;
  value: string;
  guide: string;
  onChange: (text: string) => void;
}) {
  const [sent, setSent] = useState(value.trim() ? value : null);
  const input = useRef<HTMLDivElement>(null);
  const opening = sent ?? "";
  const detail = value.slice(opening.length + 1);
  const prompt = profileAnswerCoaching(id, opening);
  const canExpand = !!prompt && !opening.includes("\n") && opening.length < 299;
  const editing = !sent || !value.trim();
  const edit = () => {
    setSent(null);
    requestAnimationFrame(() => input.current?.querySelector("textarea")?.focus());
  };
  return (
    <div className="mt-6" ref={input}>
      {editing ? (
        <>
          <p className="mb-4 break-keep text-sm leading-relaxed text-muted-foreground">{guide}</p>
          <AnswerField
            label="내 답변"
            value={value}
            limit={300}
            placeholder="편하게 들려주세요"
            onChange={onChange}
            onSend={() => setSent(value)}
          />
        </>
      ) : (
        <>
          <div className="ml-auto flex w-fit max-w-[92%] items-end gap-2 rounded-[1.4rem] rounded-br-md bg-(--interview-answer) pl-4 pr-1">
            <p className="min-w-0 py-3 text-base leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {canExpand ? opening : value}
            </p>
            <Button
              type="button"
              variant="ghost"
              className="shrink-0 px-3 text-xs font-medium"
              aria-label="내 답변 수정"
              onClick={edit}
            >
              수정
            </Button>
          </div>
          {canExpand ? (
            <div className="mt-7">
              <div className="flex items-center gap-2 text-sm font-medium">
                <AssistantMark className="size-6!" />
                하루
              </div>
              <p
                role="status"
                className="mt-2 mb-4 break-keep text-[1.0625rem] leading-relaxed tracking-[-0.02em]"
              >
                {prompt}
              </p>
              <AnswerField
                label="한 줄 덧붙이기"
                value={detail}
                limit={299 - opening.length}
                placeholder="한 줄 덧붙이기"
                onChange={(text) => onChange(text ? opening + "\n" + text : opening)}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
