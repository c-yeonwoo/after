import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ReviewError } from "@/components/admin/ReviewWorkspace";
import { useReviewGuard, useReviewQueue } from "@/components/admin/useReviewWorkspace";
import { Tag } from "@/components/admin/ui";
import { DRINKING_OPTIONS, SMOKING_OPTIONS } from "@/components/onboarding/basics";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  ALREADY_RESOLVED,
  fetchPairReasonDetail,
  savePairReason,
  type PairReasonPerson,
  type PairReasonStatus,
} from "@/lib/admin";
import { writtenReasonAuthor } from "@/lib/introReasonAuthor";
import { pairReasonWarnings } from "@/lib/pairReasonWarnings";
import { publicSignalRows } from "../../../supabase/functions/_shared/profile-signals";

const MAX = 120;
const STATUS_LABEL: Record<PairReasonStatus, string> = {
  ready: "작성됨",
  stale: "재확인 필요",
  missing: "아직 없음",
};

export function PairReasonTag({ status }: { status: PairReasonStatus }) {
  return <Tag tone={status === "ready" ? "muted" : "alert"}>{STATUS_LABEL[status]}</Tag>;
}

type Editing = { dirty: boolean; busy: boolean };

/** 두 사람의 글을 읽으면서 소개 이유를 쓰는 자리. 부모가 쓰던 글의 이탈을 막는다. */
export function PairReasonPanel({
  maleId,
  femaleId,
  onSaved,
  onEditingChange,
}: {
  maleId: string;
  femaleId: string;
  onSaved: () => void;
  onEditingChange: (editing: Editing) => void;
}) {
  const fetchDetail = useCallback(
    () => fetchPairReasonDetail(maleId, femaleId),
    [maleId, femaleId],
  );
  const { data, loading, error, load } = useReviewQueue(fetchDetail);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const written = data?.reason ?? "";
  const value = draft ?? written;
  const dirty = value.trim() !== written.trim();
  useEffect(() => onEditingChange({ dirty, busy }), [dirty, busy, onEditingChange]);
  useEffect(() => () => onEditingChange({ dirty: false, busy: false }), [onEditingChange]);

  if (!data)
    return error ? (
      <ReviewError loading={loading} retry={() => void load()} />
    ) : (
      <p role="status" className="py-6 text-sm text-muted-foreground">
        두 분의 글을 불러오는 중…
      </p>
    );

  const changed = data.male_changed || data.female_changed;
  const clearing = !value.trim() && Boolean(written);
  const warnings = pairReasonWarnings(value, [data.male.name, data.female.name]);
  const canSave = !data.opened && !error && (dirty || (changed && Boolean(value.trim())));

  async function save() {
    if (lock.current || !data || !canSave) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await savePairReason(maleId, femaleId, value, data.source);
      toast.success(clearing ? "소개 이유를 지웠습니다." : "소개 이유를 저장했습니다.");
      await load();
      setDraft(null);
      onSaved();
    } catch (cause) {
      if ((cause as { code?: string })?.code === ALREADY_RESOLVED) {
        // 쓰던 문장은 남기고, 바뀐 글을 다시 읽게 한다.
        setDraft(value);
        await load();
        onSaved();
        setNotice(
          "읽는 동안 글이 바뀌었거나 이미 열린 소개예요. 지금 글을 다시 불러왔으니 확인한 뒤 저장해 주세요.",
        );
      } else {
        setNotice("저장하지 못했어요. 쓰던 문장은 그대로 두었어요.");
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0" aria-busy={busy}>
      {error && <ReviewError loading={loading} retry={() => void load()} />}
      <section className="app-elevated rounded-surface bg-card p-4">
        <label htmlFor="pair-reason" className="text-sm font-semibold">
          두 분에게 전할 소개 이유
        </label>
        <p className="mt-1 break-keep text-xs leading-relaxed text-muted-foreground">
          두 분이 같은 문장을 읽어요. 두 분이 직접 적은 내용만 한두 문장으로 써 주세요.
        </p>
        {changed && !data.opened && (
          <p role="status" className="mt-3 break-keep text-sm text-primary-strong">
            이유를 쓴 뒤{" "}
            {data.male_changed && data.female_changed
              ? "두 분의 글이"
              : `${(data.male_changed ? data.male.name : data.female.name) ?? "회원"}님의 글이`}{" "}
            바뀌어 회원에게 보이지 않아요. 다시 읽고 고치거나 그대로 사용해 주세요.
          </p>
        )}
        {data.opened ? (
          <p className="mt-3 text-sm text-muted-foreground">
            이미 열린 소개예요. 두 분에게는 열 때 보인 문장이 그대로 남아 있어요.
          </p>
        ) : (
          <>
            <Textarea
              id="pair-reason"
              className="mt-3 text-base"
              rows={3}
              maxLength={MAX}
              value={value}
              disabled={busy}
              aria-describedby="pair-reason-help"
              onChange={(event) => {
                setDraft(event.target.value);
                setNotice("");
              }}
            />
            <div
              id="pair-reason-help"
              className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground"
            >
              <span>회원에게는 “{writtenReasonAuthor(data.origin ?? "operator")}”로 표시돼요.</span>
              <span className="tabular-nums">
                {value.length}/{MAX}
              </span>
            </div>
            {warnings.map((warning) => (
              <p key={warning} role="status" className="mt-2 break-keep text-sm text-destructive">
                {warning}
              </p>
            ))}
            {notice && (
              <p role="alert" className="mt-2 break-keep text-sm">
                {notice}
              </p>
            )}
            <Button
              className="mt-3"
              size="sm"
              disabled={busy || loading || !canSave}
              onClick={() => void save()}
            >
              {busy
                ? "저장 중…"
                : clearing
                  ? "이유 지우기"
                  : changed && !dirty
                    ? "그대로 사용"
                    : "이유 저장"}
            </Button>
          </>
        )}
      </section>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <PersonCard person={data.male} role="남성" changed={data.male_changed} />
        <PersonCard person={data.female} role="여성" changed={data.female_changed} />
      </div>
      <p className="mt-3 break-keep text-xs leading-relaxed text-muted-foreground">
        원래 답은 회원이 공개하기로 고른 답만 보여요. 에피의 추가 질문에 쓴 답은 프로필을 게시할 때
        지워져 여기에 나오지 않아요.
      </p>
    </div>
  );
}

function PersonCard({
  person,
  role,
  changed,
}: {
  person: PairReasonPerson;
  role: string;
  changed: boolean;
}) {
  const answers = new Map(person.answers.map((answer) => [answer.id, answer]));
  const signals = publicSignalRows(person.signals);
  const legacy = [...(person.interests ?? []), ...(person.topics ?? [])];
  const facts = [
    person.age === null ? null : `${person.age}세`,
    person.job,
    person.mbti,
    SMOKING_OPTIONS.find((option) => option.id === person.smoking)?.label,
    DRINKING_OPTIONS.find((option) => option.id === person.drinking)?.label,
  ].filter(Boolean);
  return (
    <section className="app-elevated min-w-0 rounded-surface bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">
          {person.name ?? "이름 없음"}
          <span className="ml-1.5 font-normal text-muted-foreground">{role}</span>
        </h3>
        {changed && <Tag tone="alert">글이 바뀜</Tag>}
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{facts.join(" · ")}</p>
      <Words label="제목" text={person.headline} />
      <Words label="요약" text={person.summary} />
      {person.sections.map((section) => {
        const original = answers.get(section.id);
        answers.delete(section.id);
        return (
          <div key={section.id} className="mt-4 border-t border-border pt-3">
            <p className="text-xs font-medium text-muted-foreground">{section.question}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
              {section.answer}
            </p>
            {original && <Original answer={original} />}
          </div>
        );
      })}
      {[...answers.values()].map((answer) => (
        <Original key={answer.id} answer={answer} />
      ))}
      {!person.interviewed ? (
        <p className="mt-4 text-xs text-muted-foreground">
          예전 방식으로 쓴 프로필이라 비교할 원래 답이 없어요.
        </p>
      ) : person.answers.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">
          공개하기로 고른 원래 답이 남아 있지 않아요.
        </p>
      ) : null}
      {signals.map((row) => (
        <Words key={row.id} label={row.label} text={row.values.join(" · ")} />
      ))}
      {legacy.length > 0 && <Words label="관심사와 대화 주제" text={legacy.join(" · ")} />}
    </section>
  );
}

function Words({ label, text }: { label: string; text: string | null }) {
  if (!text?.trim()) return null;
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p>
    </div>
  );
}

function Original({ answer }: { answer: PairReasonPerson["answers"][number] }) {
  return (
    <div className="mt-2 rounded-control bg-surface-subtle p-3">
      <p className="text-xs font-medium text-muted-foreground">원래 답</p>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed">
        {answer.text}
      </p>
      {!answer.verified && (
        <p className="mt-1 text-xs text-primary-strong">
          회원이 직접 쓴 문장인지 확인되지 않은 부분이 있어요.
        </p>
      )}
    </div>
  );
}

/** 저장하지 않은 소개 순서를 두고 이유만 쓸 수 있도록 큐레이션 위에 연다. */
export function PairReasonDialog({
  pair,
  onClose,
  onSaved,
}: {
  pair: { maleId: string; femaleId: string } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState<Editing>({ dirty: false, busy: false });
  const { ask, dialog } = useReviewGuard(editing.dirty, editing.busy);
  return (
    <>
      <Dialog open={pair !== null} onOpenChange={(open) => !open && ask(onClose)}>
        <DialogContent className="max-w-4xl">
          <DialogTitle className="pr-8">소개 이유</DialogTitle>
          <DialogDescription className="sr-only">
            두 회원의 공개 글과 원래 답을 읽고 소개 이유를 씁니다.
          </DialogDescription>
          {pair && (
            <PairReasonPanel
              key={`${pair.maleId}:${pair.femaleId}`}
              maleId={pair.maleId}
              femaleId={pair.femaleId}
              onSaved={onSaved}
              onEditingChange={setEditing}
            />
          )}
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
