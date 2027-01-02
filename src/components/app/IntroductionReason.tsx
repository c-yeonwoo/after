import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChevronRight, NotebookPen, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { AssistantMark } from "@/components/assistant/AssistantMark";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { introPriorityLabels, type IntroEvidence, type IntroPriority } from "@/lib/api";
import { introReasonAuthor, writtenByAssistant } from "@/lib/introReasonAuthor";
import { introReasonCopy, type ReadablePair } from "@/lib/introReasonCopy";
import { useMe } from "@/lib/me";
import { supabase } from "@/lib/supabase";

type ReasonProps = {
  reason: string;
  pair?: ReadablePair;
  evidence?: IntroEvidence | null;
  priority?: IntroPriority | null;
  onSaved?: (choice: IntroPriority) => void;
  embedded?: boolean;
  preview?: boolean;
  detailsOnly?: boolean;
  portrait?: boolean;
  /** 이 창을 읽은 다음 할 일. 홈에서는 프로필을 열고, 소개 화면에서는 창만 닫는다. */
  next?: "open" | "profile" | "back";
  /** 근거 정보 없이 문장만 받은 화면(만남 요청)에서 쓴 사람을 알려 준다. */
  author?: string;
};

export function IntroductionReason({
  reason: original,
  pair,
  evidence,
  priority,
  onSaved,
  embedded,
  preview,
  detailsOnly,
  portrait,
  next = "open",
  author,
}: ReasonProps) {
  const { me } = useMe();
  const client = useQueryClient();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [weightOverride, setWeightOverride] = useState<{
    key: string;
    value: boolean;
    initial: boolean;
  } | null>(null);
  const weightKey = JSON.stringify([me?.id, evidence?.quote]);
  const discounted =
    weightOverride?.key === weightKey && weightOverride.initial === Boolean(evidence?.discounted)
      ? weightOverride.value
      : Boolean(evidence?.discounted);
  const [error, setError] = useState("");
  const reason = introReasonCopy(original, evidence && { ...evidence, discounted }, pair);
  const label = author ?? introReasonAuthor(evidence) ?? "소개 이유";
  const byAssistant = writtenByAssistant(evidence);
  const collapsed = Boolean(evidence && me && detailsOnly);
  const words = collapsed ? (
    <span className="flex items-center gap-2 text-sm font-medium">
      <NotebookPen className="size-4 text-muted-foreground" aria-hidden="true" />
      소개 이유 자세히
      <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
    </span>
  ) : (
    <>
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-semibold text-muted-foreground">
        {preview && byAssistant ? (
          <AssistantMark className="size-5!" />
        ) : (
          <NotebookPen className="size-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />
        )}
        {label}
        {evidence && me && (
          <span className="ml-auto inline-flex items-center gap-0.5 font-medium">
            <span className="sr-only">소개 이유 </span>자세히
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </span>
        )}
      </span>
      <span className={preview ? "reading-body mt-1.5 line-clamp-2" : "reading-body mt-2 block"}>
        {reason}
      </span>
    </>
  );
  async function changeWeight() {
    if (!me || !evidence?.quote || saving) return;
    setSaving(true);
    setError("");
    try {
      const { error } = await supabase.rpc("save_intro_signal_weight", {
        p_owner: me.id,
        p_signal: evidence.quote,
        p_less: !discounted,
      });
      if (error) throw error;
      setWeightOverride({
        key: weightKey,
        value: !discounted,
        initial: Boolean(evidence.discounted),
      });
      void client.invalidateQueries({ queryKey: ["member-home", me.id], exact: true });
      toast.success(
        discounted ? "다시 공통점으로 볼게요." : "다음 소개에서는 다른 공통점을 먼저 볼게요.",
      );
    } catch {
      setError("변경하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  }
  // 이유 없이 고른 소개는 읽어 줄 근거가 없다. 다음 소개 취향만 묻는다.
  if (evidence?.source === "selection" && me)
    return (
      <IntroPrioritySetting
        priority={priority}
        description={evidence.label}
        onSaved={onSaved}
        embedded={embedded}
      />
    );
  return (
    <aside
      className={embedded ? "border-t border-border pt-4" : "intro-manager-note"}
      data-compact={collapsed || undefined}
      aria-label={portrait ? label : "소개 이유"}
    >
      {evidence && me ? (
        <Sheet
          open={open}
          onOpenChange={(opening) => {
            if (saving) return;
            if (opening) setError("");
            setOpen(opening);
          }}
        >
          <SheetTrigger asChild>
            <button
              type="button"
              className="block min-h-11 w-full rounded-control text-left focus-visible:outline-2"
            >
              {words}
            </button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="reason-sheet"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              titleRef.current?.focus({ preventScroll: true });
            }}
          >
            <div className="reason-sheet-body">
              <SheetTitle
                ref={titleRef}
                tabIndex={-1}
                className="pr-9 text-xl leading-snug tracking-tight outline-none"
              >
                {label}
              </SheetTitle>
              <SheetDescription className="mt-2 break-keep text-base leading-relaxed text-foreground [overflow-wrap:anywhere]">
                {reason}
              </SheetDescription>
              <div className="reason-source">
                <p className="text-xs font-medium text-muted-foreground">{evidence.label}</p>
                {evidence.quote && (
                  <blockquote className="mt-1.5 break-keep text-base leading-snug [overflow-wrap:anywhere]">
                    <span>“{evidence.quote}”</span>
                  </blockquote>
                )}
                {evidence.source === "shared" && evidence.quote && (
                  <button
                    type="button"
                    disabled={saving}
                    aria-pressed={discounted}
                    className="mt-0.5 inline-flex min-h-11 items-center gap-1 rounded-sm text-sm text-muted-foreground focus-visible:outline-2"
                    onClick={() => void changeWeight()}
                  >
                    {discounted ? "다시 공통점으로 고려하기" : "이 공통점은 덜 중요해요"}
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              {evidence.talking_point && (
                <div className="mt-4 rounded-control bg-muted p-4">
                  <p className="text-sm font-medium">서로 맞춰 볼 부분</p>
                  <p className="mt-1 break-keep text-sm leading-relaxed">
                    {evidence.talking_point}
                  </p>
                </div>
              )}
              {evidence.reaction_ref && (
                <ReasonReaction
                  key={me.id + evidence.reaction_ref}
                  card={evidence.reaction_ref}
                  initial={evidence.resonated}
                />
              )}
              {error && (
                <p role="alert" className="mt-3 text-sm">
                  {error}
                </p>
              )}
            </div>
            <div className="reason-sheet-action">
              {next === "open" ? (
                <Button asChild className="intro-primary-button w-full">
                  <Link to="/intro">이분 프로필 읽어보기</Link>
                </Button>
              ) : (
                <Button className="intro-primary-button w-full" onClick={() => setOpen(false)}>
                  {next === "profile" ? "이분 프로필 이어 읽기" : "이 소개로 돌아가기"}
                </Button>
              )}
            </div>
          </SheetContent>
        </Sheet>
      ) : (
        <div>{words}</div>
      )}
    </aside>
  );
}

/** 다음 소개부터 우선해서 볼 첫 만남. 지금 소개받은 사람을 읽는 창과 섞지 않는다. */
export function IntroPrioritySetting({
  priority,
  description = "지금 소개와 별개로, 다음 소개부터 우선해서 볼게요.",
  onSaved,
  embedded,
}: {
  priority?: IntroPriority | null;
  description?: string;
  onSaved?: (choice: IntroPriority) => void;
  embedded?: boolean;
}) {
  const { me } = useMe();
  const client = useQueryClient();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<IntroPriority | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!choice || !me || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("save_intro_priority", {
        p_owner: me.id,
        p_choice: choice,
      });
      if (error) throw error;
      onSaved?.(choice);
      void client.invalidateQueries({ queryKey: ["member-home", me.id], exact: true });
      setOpen(false);
      toast.success("다음 소개에 반영할게요.");
    } catch {
      setError("저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  }
  if (!me) return null;
  return (
    <aside
      className={embedded ? "border-t border-border pt-4" : "intro-manager-note"}
      data-compact
      aria-label="다음 소개 취향"
    >
      <Sheet
        open={open}
        onOpenChange={(opening) => {
          if (saving) return;
          if (opening) {
            setChoice(priority ?? null);
            setError("");
          }
          setOpen(opening);
        }}
      >
        <SheetTrigger asChild>
          <button
            type="button"
            className="block min-h-11 w-full rounded-control text-left focus-visible:outline-2"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
              다음 소개 취향 설정
              <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
            </span>
          </button>
        </SheetTrigger>
        <SheetContent
          side="bottom"
          className="reason-sheet"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            titleRef.current?.focus({ preventScroll: true });
          }}
        >
          <div className="reason-sheet-body">
            <SheetTitle
              ref={titleRef}
              tabIndex={-1}
              className="pr-9 text-xl leading-snug tracking-tight outline-none"
            >
              다음 소개 취향
            </SheetTitle>
            <SheetDescription className="mt-2 break-keep text-base leading-relaxed text-foreground [overflow-wrap:anywhere]">
              {description}
            </SheetDescription>
            <fieldset className="mt-5 min-w-0" disabled={saving}>
              <legend className="text-base font-semibold">다음엔 어떤 첫 만남이 좋으세요?</legend>
              <div className="reason-choices">
                {(Object.entries(introPriorityLabels) as [IntroPriority, string][]).map(
                  ([value, text]) => (
                    <label key={value} className="reason-choice">
                      <input
                        type="radio"
                        name="intro-priority"
                        value={value}
                        checked={choice === value}
                        onChange={() => setChoice(value)}
                        className="absolute inset-0 size-full cursor-pointer opacity-0"
                      />
                      <span>{text}</span>
                      <Check
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                        className={choice === value ? undefined : "invisible"}
                      />
                    </label>
                  ),
                )}
              </div>
            </fieldset>
            {error && (
              <p role="alert" className="mt-3 text-sm">
                {error}
              </p>
            )}
          </div>
          <div className="reason-sheet-action">
            <Button
              className="intro-primary-button w-full"
              disabled={!choice || choice === priority || saving}
              onClick={() => void save()}
            >
              {saving ? "저장 중…" : "다음 소개에 반영"}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </aside>
  );
}

function ReasonReaction({ card, initial }: { card: string; initial?: boolean | null }) {
  const { me } = useMe();
  const client = useQueryClient();
  const queryKey = ["intro-reaction", me?.id, card];
  const current = useQuery({
    queryKey,
    initialData: initial ?? null,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_intro_reason_reaction", { p_ref: card });
      if (error) throw error;
      return data as boolean | null;
    },
    retry: false,
  });
  const value = current.data;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  async function rate(next: boolean) {
    if (pending.current || (value === next && !current.isError)) return;
    pending.current = true;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("rate_intro_reason", { p_ref: card, p_resonated: next });
      if (error) throw error;
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, next);
      setNotice("의견을 남겼어요.");
      void client.invalidateQueries({ queryKey: ["member-home", me?.id], exact: true });
    } catch {
      setNotice("저장하지 못했어요. 다시 눌러 주세요.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <fieldset className="mt-4" disabled={busy}>
      <legend className="text-sm font-medium">소개 이유가 와닿았나요?</legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {([true, false] as const).map((option) => (
          <Button
            key={String(option)}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={value === option}
            className="min-h-11 aria-pressed:border-foreground"
            onClick={() => void rate(option)}
          >
            {value === option && <Check size={14} aria-hidden="true" />}
            {option ? "와닿았어요" : "잘 모르겠어요"}
          </Button>
        ))}
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {notice}
      </p>
    </fieldset>
  );
}
