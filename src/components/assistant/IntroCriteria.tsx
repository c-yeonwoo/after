import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  canRequire,
  choose,
  criteriaFields,
  criteriaLines,
  hasAnswers,
  matchesSection,
  toggleRequired,
  type Criteria,
  type CriteriaKey,
  type Section,
} from "@/lib/introCriteria";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

type Step = Section | "review" | "erase";
type Props = { owner: string; placement?: "onboarding" | "me" };

export function IntroCriteria(props: Props) {
  return <MemberCriteria {...props} key={props.owner} />;
}

function MemberCriteria({ owner, placement = "me" }: Props) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!saving) setOpen(next);
      }}
    >
      <SheetTrigger asChild>
        <button
          type="button"
          className="pressable mt-4 flex w-full items-center gap-3 rounded-surface bg-card p-4 text-left app-elevated"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted">
            <LockKeyhole className="size-5" strokeWidth={1.7} aria-hidden />
          </span>
          <span className="flex-1">
            <span className="block text-base font-medium">
              {saved || placement === "me" ? "내 소개 기준" : "어떤 분을 만나고 싶어요?"}
            </span>
            <span className="mt-0.5 block text-sm text-muted-foreground">
              {saved
                ? "비공개 · 선택한 조건 확인하기"
                : placement === "me"
                  ? "비공개 · 선호와 꼭 필요한 조건"
                  : "선택 사항 · 상대에겐 보이지 않아요"}
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="mx-auto flex max-h-[92dvh] max-w-lg flex-col gap-0 rounded-t-3xl border-0 p-0 text-foreground"
      >
        {open && (
          <Editor
            owner={owner}
            saving={saving}
            onSaving={setSaving}
            onFinish={(kept) => {
              setSaved(kept);
              setOpen(false);
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

const headings = {
  wants: "어떤 분을 만나고 싶어요?",
  traits: "나는 어떤 편인가요?",
  review: "에피가 이해한 나",
  erase: "소개 기준을 지울까요?",
};

function Editor({
  owner,
  saving,
  onSaving,
  onFinish,
}: {
  owner: string;
  saving: boolean;
  onSaving: (value: boolean) => void;
  onFinish: (kept: boolean) => void;
}) {
  const query = useQueryClient();
  const [data, setData] = useState<Criteria | null>(null);
  const [step, setStep] = useState<Step>("wants");
  const [editing, setEditing] = useState(false);
  const [quickEdit, setQuickEdit] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<"read" | "write" | "conflict" | null>(null);
  const [expanded, setExpanded] = useState<CriteriaKey | null>(null);
  const locked = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const result = await supabase.rpc("my_intro_criteria", { p_owner: owner });
        if (!active) return;
        if (result.error || !result.data) throw new Error("read");
        const snapshot = result.data as unknown as Criteria;
        setData(snapshot);
        setQuickEdit(false);
        setEditing(!snapshot.confirmedAt);
        setStep(snapshot.confirmedAt ? "review" : "wants");
        setAgreed(false);
      } catch {
        if (active) setError("read");
      }
    }
    void read();
    return () => {
      active = false;
    };
  }, [owner, reload]);

  useEffect(() => {
    if (!expanded) {
      scroll.current?.scrollTo(0, 0);
      return;
    }
    // Keep the whole expanded row above the sticky actions, including on a direct edit.
    const frame = requestAnimationFrame(() => {
      scroll.current?.querySelector("[data-expanded]")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [step, editing, expanded]);
  const go = (target: Step, id: CriteriaKey | null = null) => {
    setExpanded(id);
    if (target !== "erase") setAgreed(false);
    setError(null);
    setStep(target);
    if (target === "traits" || target === "wants") setEditing(true);
  };
  async function persist(clear = false) {
    if (
      !data ||
      locked.current ||
      (!clear && (!hasAnswers(data) || !agreed)) ||
      (clear && !data.confirmedAt)
    )
      return;
    locked.current = true;
    onSaving(true);
    setError(null);
    try {
      const { error } = await supabase.rpc("save_intro_criteria", {
        p_owner: owner,
        p_revision: data.revision,
        p_wants: clear ? {} : data.wants,
        p_traits: clear ? {} : data.traits,
        p_must: clear ? [] : data.must,
        p_agree: !clear,
      });
      if (error) {
        setError(error.code === "PT409" ? "conflict" : "write");
        return;
      }
      void query.invalidateQueries({ queryKey: ["member-home", owner] });
      toast.success(clear ? "비공개 소개 기준을 지웠어요." : "다음 소개부터 반영할게요.");
      onFinish(!clear);
    } catch {
      setError("write");
    } finally {
      locked.current = false;
      onSaving(false);
    }
  }
  const failure = error === "read" || error === "conflict";
  return (
    <>
      <div className="px-5 pb-3 pt-5">
        <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <LockKeyhole className="size-3.5" aria-hidden />
          비공개 소개 기준
        </p>
        <SheetTitle className="pr-6 text-xl font-semibold">{headings[step]}</SheetTitle>
        <SheetDescription className="mt-1.5 break-keep text-sm">
          {step === "wants"
            ? "중요한 것만 골라 주세요. 잘 맞는 분을 먼저 찾아볼게요."
            : step === "traits"
              ? "상대가 원하는 모습과도 맞춰 봐요. 답하기 편한 것만 골라도 돼요."
              : step === "erase"
                ? "선호와 나의 답변만 지워요. 공개 프로필과 이미 시작한 만남은 그대로예요."
                : data?.due
                  ? "마지막 확인 후 90일이 지났어요. 달라진 것만 고쳐 주세요."
                  : "선호는 순서에만, 꼭 필요한 조건은 소개 여부에 반영해요."}
        </SheetDescription>
      </div>
      <div ref={scroll} className="min-h-0 overflow-y-auto overscroll-contain px-5">
        {failure ? (
          <div role="alert" className="py-5 text-sm">
            {error === "conflict"
              ? "다른 화면에서 바뀌었어요. 최신 기준을 확인해 주세요."
              : "소개 기준을 불러오지 못했어요."}
            <Button
              type="button"
              className="mt-3 w-full"
              onClick={() => {
                setData(null);
                setError(null);
                setReload((n) => n + 1);
              }}
            >
              다시 불러오기
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="py-5 text-sm">
            불러오는 중…
          </p>
        ) : step === "wants" || step === "traits" ? (
          <Questions
            key={step}
            data={data}
            change={setData}
            section={step}
            expanded={expanded}
            expand={setExpanded}
          />
        ) : step === "review" ? (
          <>
            <Summary
              data={data}
              edit={(target, id) => {
                if (locked.current) return;
                setQuickEdit(true);
                go(target, id);
              }}
            />
            {editing && hasAnswers(data) && (
              <label className="my-3 flex cursor-pointer items-start gap-2 rounded-control bg-muted p-3 text-sm">
                <input
                  type="checkbox"
                  checked={agreed}
                  className="mt-0.5 size-5 shrink-0 accent-primary"
                  disabled={saving}
                  onChange={(e) => setAgreed(e.target.checked)}
                />
                <span>
                  소개 기준 수집·이용에 동의해요 (선택)
                  <span className="mt-1 block break-keep text-xs leading-relaxed text-muted-foreground">
                    위 답은 삭제하거나 탈퇴할 때까지 서로의 소개 여부와 순서를 정할 때만 써요.
                    상대와 외부 AI에 보내지 않아요. 동의하지 않아도 소개받을 수 있어요.
                  </span>
                </span>
              </label>
            )}
            {data.confirmedAt && (
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                className="w-full"
                onClick={() => go("erase")}
              >
                비공개 답변 모두 삭제
              </Button>
            )}
          </>
        ) : null}
      </div>
      <div className="px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {error === "write" && (
          <p className="mb-2 text-sm text-destructive" role="alert">
            저장하지 못했어요. 다시 시도해 주세요.
          </p>
        )}
        {data && !failure && (
          <div className="flex gap-2">
            {step === "erase" ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => go("review")}
                >
                  취소
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="flex-1"
                  disabled={saving}
                  onClick={() => void persist(true)}
                >
                  삭제하기
                </Button>
              </>
            ) : step === "review" ? (
              !editing ? (
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => {
                    if (data.due) setEditing(true);
                    else onFinish(true);
                  }}
                >
                  {data.due ? "이대로 다시 확인" : "확인"}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setQuickEdit(false);
                      go("traits");
                    }}
                  >
                    이전
                  </Button>
                  <Button
                    type="button"
                    disabled={saving || !agreed || !hasAnswers(data)}
                    className="flex-1"
                    onClick={() => void persist()}
                  >
                    {saving ? "저장 중…" : "소개 기준 저장"}
                  </Button>
                </>
              )
            ) : (
              <>
                {!quickEdit && step === "traits" && (
                  <Button type="button" variant="ghost" onClick={() => go("wants")}>
                    이전
                  </Button>
                )}
                <Button
                  type="button"
                  className="flex-1"
                  disabled={step === "traits" && !hasAnswers(data) && !data.confirmedAt}
                  onClick={() => go(step === "wants" && !quickEdit ? "traits" : "review")}
                >
                  {step === "wants" && !quickEdit ? "내 생활 습관 고르기" : "선택한 내용 확인"}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function Questions({
  data,
  change,
  section,
  expanded,
  expand,
}: {
  data: Criteria;
  change: (d: Criteria) => void;
  section: Section;
  expanded: CriteriaKey | null;
  expand: (id: CriteriaKey | null) => void;
}) {
  return (
    <div className="space-y-1 py-1">
      {criteriaFields
        .filter((field) => matchesSection(field, section))
        .map((field) => {
          const { id, title, choices } = field;
          const value = data[section][id];
          const active = id === expanded;
          const required = section === "wants" && data.must.includes(id);
          return (
            <div
              key={id}
              data-expanded={active || undefined}
              className={cn("rounded-control", active && "bg-muted")}
            >
              <button
                type="button"
                aria-expanded={active}
                onClick={() => expand(active ? null : id)}
                className="flex min-h-12 w-full items-center gap-2 px-3 py-2 text-left text-sm"
              >
                <span className="shrink-0 font-medium">{title}</span>
                <span className="ml-auto break-keep text-right text-muted-foreground">
                  {required && <span className="mr-1 font-medium text-primary-strong">필수</span>}
                  {value ? (choices as Record<string, string>)[value] : "선택"}
                </span>
                <ChevronDown
                  className={cn("size-4 shrink-0 text-muted-foreground", active && "rotate-180")}
                  aria-hidden
                />
              </button>
              {active && (
                <div className="px-3 pb-3">
                  {id === "age" && (
                    <p className="mb-2 text-xs text-muted-foreground">출생 연도를 기준으로 봐요.</p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(choices).map(([key, label]) => (
                      <button
                        type="button"
                        key={key}
                        aria-pressed={value === key}
                        onClick={() => change(choose(data, section, id, key))}
                        className={cn(
                          "pressable inline-flex min-h-11 items-center gap-1 rounded-full bg-card px-3 text-sm",
                          value === key && "bg-foreground text-background",
                        )}
                      >
                        {value === key && <Check className="size-4" aria-hidden />}
                        {label}
                      </button>
                    ))}
                  </div>
                  {value && (
                    <div className="mt-1 flex items-center justify-between gap-2 text-sm">
                      {section === "wants" && canRequire(field) && (
                        <label className="flex min-h-11 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-5 accent-primary"
                            checked={required}
                            onChange={() => change(toggleRequired(data, id))}
                          />
                          꼭 필요해요
                        </label>
                      )}
                      <button
                        type="button"
                        className="ml-auto min-h-11 px-2 text-muted-foreground"
                        onClick={() => change(choose(data, section, id, value))}
                      >
                        선택 해제
                      </button>
                    </div>
                  )}
                  {required && (
                    <p className="break-keep text-xs text-muted-foreground">
                      이 조건에 맞는다고 확인된 분만 소개해요. 답하지 않은 분도 제외돼요.
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}

function Summary({
  data,
  edit,
}: {
  data: Criteria;
  edit: (step: Section, id?: CriteriaKey) => void;
}) {
  const groups = [
    ["wants", true, "꼭 필요한 조건"],
    ["wants", false, "이런 분을 먼저"],
    ["traits", false, "나의 모습"],
  ] as const;
  return (
    <div className="space-y-3 py-1">
      {groups.map(([section, mandatory, title]) => {
        const lines = criteriaLines(data, section, mandatory);
        if (!lines.length && mandatory) return null;
        return (
          <div key={title} className="rounded-control bg-muted px-4 py-2">
            <button
              type="button"
              className="flex min-h-11 w-full items-center justify-between text-sm font-medium"
              onClick={() => edit(section)}
            >
              {title}
              <span className="text-muted-foreground">{lines.length ? "수정" : "추가"}</span>
            </button>
            {mandatory && (
              <p className="text-xs text-muted-foreground">이 조건에 답하지 않은 분도 제외돼요.</p>
            )}
            {lines.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => edit(section, item.id)}
                className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm"
              >
                <span className="text-muted-foreground">{item.title}</span>
                <span className="ml-auto break-keep text-right">{item.label}</span>
                <ChevronRight className="size-4 shrink-0" aria-hidden />
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
