import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/lib/supabase";
import { useSecondDatePlan } from "@/lib/secondDate";

const dateLabel = new Intl.DateTimeFormat("ko-KR", {
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Seoul",
});
function koreanInput(iso: string) {
  return new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 16);
}
export function SecondDate({ meetingId, userId }: { meetingId: string; userId: string }) {
  const plan = useSecondDatePlan(meetingId, userId);
  const [draft, setDraft] = useState<{ when: string; place: string; revision: number } | null>(
    null,
  );
  const [closing, setClosing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const d = plan.data;
  async function respond(action: "propose" | "accept" | "close") {
    if (!d || busy) return;
    setBusy(true);
    setError("");
    const release = plan.beginInteraction();
    try {
      const { error: failure } = await supabase.rpc("respond_second_date", {
        p_meeting_id: meetingId,
        p_revision:
          action === "propose" && draft
            ? draft.revision
            : action === "close" && closing !== null
              ? closing
              : d.revision,
        p_action: action,
        ...(action === "propose" && draft
          ? { p_when: new Date(draft.when + "+09:00").toISOString(), p_place: draft.place.trim() }
          : {}),
      });
      if (failure) throw failure;
      setDraft(null);
      setClosing(null);
    } catch (failure) {
      const code = typeof failure === "object" && failure && "code" in failure ? failure.code : "";
      if (code === "PT409") {
        setDraft(null);
        setClosing(null);
      }
      setError(
        code === "23505"
          ? "이미 약속이 있는 시간이에요. 다른 일정을 제안해 주세요."
          : code === "PT409"
            ? "일정이 바뀌었어요. 최신 제안을 확인해 주세요."
            : "저장하지 못했어요. 시간과 장소를 확인하고 다시 시도해 주세요.",
      );
    } finally {
      release();
      setBusy(false);
    }
  }
  if (plan.isError)
    return (
      <Button variant="ghost" onClick={() => void plan.refetch()}>
        약속 소식 다시 확인
      </Button>
    );
  if (!d) return null;
  return (
    <section
      aria-label="두 번째 약속"
      className="app-elevated mt-5 space-y-3 rounded-surface bg-card p-5 text-left"
    >
      <h2 className="text-lg font-medium">
        {d.closed
          ? "두 번째 약속을 정리했어요"
          : d.confirmed
            ? "두 번째 약속이 정해졌어요"
            : "두 분 모두 다시 만나고 싶다고 하셨어요"}
      </h2>
      {!d.closed && (
        <>
          <p className="text-sm text-muted-foreground">
            {!d.proposedAt
              ? "아직 두 분의 시간이 겹치지 않아요. 편한 날짜와 장소를 먼저 제안해 주세요."
              : d.confirmed
                ? "두 분이 확인한 일정이에요."
                : d.mine
                  ? "내 일정을 확인했어요. 상대도 확인하면 약속이 정해져요."
                  : "두 분에게 제안된 일정이에요. 편한 시간인지 확인해 주세요."}
          </p>
          {d.proposedAt && (
            <p>
              <time dateTime={d.proposedAt}>{dateLabel.format(new Date(d.proposedAt))}</time>
              <br />
              {d.place ?? "만날 장소를 제안해 주세요."}
            </p>
          )}
          {draft && !d.confirmed ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void respond("propose");
              }}
            >
              <label className="block text-sm">
                날짜와 시간 (한국시간)
                <Input
                  type="datetime-local"
                  required
                  value={draft.when}
                  onChange={(e) => setDraft({ ...draft, when: e.target.value })}
                />
              </label>
              <label className="block text-sm">
                만날 장소
                <Input
                  required
                  maxLength={120}
                  value={draft.place}
                  onChange={(e) => setDraft({ ...draft, place: e.target.value })}
                />
              </label>
              <Button
                disabled={
                  busy ||
                  !draft.place.trim() ||
                  !draft.when ||
                  !(Date.parse(draft.when + "+09:00") > Date.now())
                }
                type="submit"
              >
                이 일정 제안하기
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setDraft(null)}>
                돌아가기
              </Button>
            </form>
          ) : (
            !d.confirmed && (
              <div className="flex flex-wrap gap-2">
                {!d.mine && d.place && d.proposedAt && Date.parse(d.proposedAt) > Date.now() && (
                  <Button disabled={busy} onClick={() => void respond("accept")}>
                    이 일정 좋아요
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setClosing(null);
                    setDraft({
                      when: d.proposedAt ? koreanInput(d.proposedAt) : "",
                      place: d.place ?? "",
                      revision: d.revision,
                    });
                  }}
                >
                  {d.proposedAt ? "다른 일정 제안" : "날짜와 장소 제안"}
                </Button>
              </div>
            )
          )}
          {(!draft || d.confirmed) &&
            (!d.confirmed || (d.proposedAt && Date.parse(d.proposedAt) > Date.now())) &&
            (closing ? (
              <div>
                <p className="text-sm">두 분의 약속을 취소할까요?</p>
                <Button variant="outline" disabled={busy} onClick={() => void respond("close")}>
                  약속 취소하기
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => setClosing(null)}>
                  유지하기
                </Button>
              </div>
            ) : (
              <Button variant="ghost" disabled={busy} onClick={() => setClosing(d.revision)}>
                약속 취소
              </Button>
            ))}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
