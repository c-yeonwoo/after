import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown } from "lucide-react";

import { AssistantMark } from "@/components/assistant/AssistantMark";
import { Button } from "@/components/ui/button";
import type { episodePrompt } from "@/lib/profileEpisode";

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
          aria-describedby={onSend ? undefined : "story-detail-question"}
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

type Episode = NonNullable<ReturnType<typeof episodePrompt>>;

export function EpisodeField({
  episode,
  onChange,
  onOpen,
}: {
  episode: Episode;
  onChange: (value: string) => void;
  onOpen?: () => void;
}) {
  const [show, setShow] = useState(episode.expanded);
  if (!show && !episode.detail)
    return (
      <Button
        type="button"
        variant="ghost"
        className="mt-2 px-0 text-sm"
        onClick={() => {
          setShow(true);
          onOpen?.();
        }}
      >
        <AssistantMark className="size-5!" /> 하루와 한 줄 더 쓰기
        <ChevronDown aria-hidden="true" />
      </Button>
    );
  return (
    <div className={episode.marker.where === "review" ? "mb-3 ml-8" : "mt-4"}>
      {episode.marker.where === "inline" && (
        <div className="flex items-center gap-2 text-sm font-medium">
          <AssistantMark className="size-6!" />
          하루
          <span className="text-xs font-normal text-muted-foreground">선택</span>
        </div>
      )}
      <label
        id="story-detail-question"
        htmlFor="story-detail"
        className="mt-2 mb-3 block break-keep text-base leading-6 tracking-[-0.02em]"
      >
        {episode.question}
        {episode.marker.where === "review" && (
          <span className="ml-1 text-xs text-muted-foreground">선택</span>
        )}
      </label>
      <AnswerField
        label="한 줄 덧붙이기"
        value={episode.detail}
        limit={episode.limit}
        placeholder="짧게 답해도 좋아요"
        onChange={onChange}
      />
    </div>
  );
}

export function HaruStoryTurn({
  value,
  guide,
  onChange,
  episode,
  onOffer,
  onDetail,
}: {
  value: string;
  guide: string;
  onChange: (text: string) => void;
  episode: Episode | null;
  onOffer: () => void;
  onDetail: (text: string) => void;
}) {
  const [sent, setSent] = useState(!!value.trim());
  const input = useRef<HTMLDivElement>(null);
  const editing = !sent || (!value.trim() && !episode);
  const edit = () => {
    setSent(false);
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
            onSend={() => {
              setSent(true);
              if (episode?.expanded) onOffer();
            }}
          />
        </>
      ) : (
        <>
          {(!episode || episode.opening || !episode.detail) && value.trim() && (
            <div className="ml-auto flex w-fit max-w-[92%] items-end gap-2 rounded-[1.4rem] rounded-br-md bg-(--interview-answer) pl-4 pr-1">
              <p className="min-w-0 py-3 text-base leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {episode?.opening || value}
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
          )}
          {episode?.offered && <EpisodeField episode={episode} onChange={onDetail} />}
        </>
      )}
    </div>
  );
}
