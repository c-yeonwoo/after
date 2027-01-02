import { TICKET_RETURN } from "@/lib/ticketTerms";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Ticket } from "lucide-react";
import { toast } from "sonner";

import { AppScreen } from "@/components/app/AppScreen";
import { GuideNote } from "@/components/app/GuideNote";
import { MeetRequestForm } from "@/components/app/MeetRequestForm";
import { Button } from "@/components/ui/button";
import { BRAND, MEETING_TICKET_PRICE_LABEL } from "@/lib/brand";
import { formatMeetTime } from "@/lib/meet";
import { haptics } from "@/lib/native";
import {
  getOpenIntroWithCandidate,
  getMeetingByIntro,
  myPendingTicketOrder,
  paymentsEnabled,
  requestTicketOrder,
  unusedTicketCount,
  type Meeting,
  type TicketOrder,
} from "@/lib/api";

export const Route = createFileRoute("/ticket")({
  head: () => ({
    meta: [
      { title: `만남 준비 — ${BRAND.name}` },
      {
        name: "description",
        content: "평일 저녁의 만남 후보와 장소를 함께 제안합니다.",
      },
      { property: "og:title", content: `만남 준비 — ${BRAND.name}` },
      { property: "og:description", content: "퇴근 후의 만남을 함께 준비합니다." },
    ],
  }),
  component: TicketPage,
});

function TicketPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [introId, setIntroId] = useState<string | null>(null);
  const [counterpartName, setCounterpartName] = useState<string | null>(null);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [tickets, setTickets] = useState(0);
  const [order, setOrder] = useState<TicketOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState<boolean | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);
  async function load() {
    setLoadFailed(false);
    setLoading(true);
    try {
      const opened = await getOpenIntroWithCandidate();
      setIntroId(opened?.intro.id ?? null);
      setCounterpartName(opened?.candidate.name ?? null);
      setMeeting(opened ? await getMeetingByIntro(opened.intro.id) : null);
      // 종류를 반드시 넘긴다(s19). 안 넘기면 소개 티켓까지 세어, 만남 티켓이
      // 0장인데 "보유 1장" 이 뜨고 사용 버튼을 눌러야 P0002 를 만난다.
      setTickets(await unusedTicketCount("meeting"));
      const payments = await paymentsEnabled();
      const pending = await myPendingTicketOrder("meeting", payments);
      setOrder(pending);
      setPaid(payments);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const waiting = Boolean(meeting) && !meeting?.prefs_submitted_at;
  const readyToSchedule = Boolean(meeting?.prefs_submitted_at) && !meeting?.confirmed_at;

  if (loadFailed)
    return (
      <AppScreen title="만남 준비" hideTabs back="/intro">
        <p role="alert" className="mt-8 text-sm">
          만남 요청과 티켓을 확인하지 못했어요.
        </p>
        <Button className="mt-3" variant="outline" onClick={() => void load()}>
          다시 확인하기
        </Button>
      </AppScreen>
    );
  if (loading || paid === null) {
    return (
      <AppScreen title="만남 준비" hideTabs back="/intro">
        <p className="mt-16 text-center text-sm text-muted-foreground">불러오는 중입니다…</p>
      </AppScreen>
    );
  }

  if (!meeting && introId && (!paid || tickets > 0)) {
    return (
      <MeetRequestForm
        introId={introId}
        counterpartName={counterpartName}
        beta={!paid}
        tickets={tickets}
        onRequested={(m) => {
          setMeeting(m);
          haptics.success();
        }}
      />
    );
  }

  return (
    <AppScreen title={paid ? "만남 티켓" : "만남 준비"} hideTabs back="/intro">
      <div className="mt-3">
        <GuideNote introduce assistant>
          {meeting?.cancelled_at
            ? "취소된 약속이에요."
            : meeting?.completed_at
              ? "종료된 약속이에요."
              : waiting
                ? meeting?.proposed_slots?.length
                  ? "후보를 보냈어요. 상대가 하나를 고르면 바로 알려드릴게요."
                  : "가능한 날을 여쭤보았습니다. 답이 오면 알려드릴게요."
                : readyToSchedule
                  ? "가능한 날짜가 도착했습니다. 하나를 정하면 대화가 열립니다."
                  : meeting?.confirmed_at
                    ? "약속이 확정되었습니다. 대화에서 세부 내용을 나눠 보세요."
                    : "평일 저녁 후보와 장소를 보내면, 상대가 하나를 고르는 순간 약속이 정해져요."}
        </GuideNote>
      </div>

      {!meeting ? (
        <div className="app-elevated mt-6 overflow-hidden rounded-surface bg-card">
          <div className="bg-selection px-6 py-6 text-selection-foreground">
            <Ticket className="size-5 text-selection-foreground" aria-hidden="true" />
            <div className="mt-3 flex items-baseline justify-between gap-3">
              <p className="text-lg font-semibold text-selection-foreground">
                {paid ? "만남 티켓 1장" : "만남 조율"}
              </p>
              <p className="text-lg font-semibold text-selection-foreground">
                {paid ? MEETING_TICKET_PRICE_LABEL : "베타 무료"}
              </p>
            </div>
            <p className="mt-1 text-xs text-selection-foreground">한 사람과의 만남을 조율합니다.</p>
          </div>
          <ul className="space-y-2.5 px-6 py-5 text-sm">
            {[
              paid
                ? TICKET_RETURN.meeting
                : "상대가 거절하거나 24시간 안에 답이 없으면 요청이 종료됩니다. 상대가 요청을 아직 읽지 못했다면 운영자가 직접 알리고 3일까지 기다립니다",
              "평일 저녁 후보와 장소를 한 번에 보냅니다",
              "상대가 하나를 고르면 약속이 정해지고 대화가 열립니다",
            ].map((t) => (
              <li key={t} className="flex gap-2.5 text-foreground">
                <Check className="mt-0.5 size-4 shrink-0 text-primary-strong" aria-hidden="true" />
                <span className="leading-relaxed">{t}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {meeting?.cancelled_at || meeting?.completed_at ? (
        <Button className="mt-4 w-full" onClick={() => navigate({ to: "/chats" })}>
          만남 목록으로
        </Button>
      ) : waiting ? (
        <div className="mt-7 rounded-surface bg-surface-subtle px-6 py-8 text-center">
          <p className="text-sm font-medium">답변을 기다리는 중입니다</p>
          {meeting?.proposed_slots?.length ? (
            <ul className="my-3 space-y-1 text-sm font-semibold" aria-label="보낸 날짜">
              {meeting.proposed_slots.map((slot) => (
                <li key={slot}>{formatMeetTime(slot)}</li>
              ))}
            </ul>
          ) : null}
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {paid
              ? TICKET_RETURN.meeting
              : "상대가 후보 하나를 고르면 약속이 정해집니다. 답이 없으면 이 요청은 종료돼요."}
          </p>
        </div>
      ) : readyToSchedule && meeting ? (
        <Button
          className="mt-7 w-full"
          size="lg"
          onClick={() => navigate({ to: "/schedule", search: { meetingId: meeting.id } })}
        >
          날짜 고르기
        </Button>
      ) : meeting ? (
        <Button className="mt-7 w-full" size="lg" onClick={() => navigate({ to: "/chats" })}>
          대화방으로 이동
        </Button>
      ) : !paid && !introId ? (
        <div className="mt-7 rounded-surface bg-surface-subtle px-6 py-8 text-center">
          <p className="text-sm font-medium">먼저 소개를 확인해 주세요</p>
          <p className="mt-2 text-xs text-muted-foreground">
            베타 기간에는 소개를 연 뒤 티켓 신청 없이 만남을 요청할 수 있습니다.
          </p>
          <Button className="mt-5 w-full" onClick={() => navigate({ to: "/intro" })}>
            소개 확인하기
          </Button>
        </div>
      ) : order && paid ? (
        <div className="mt-7 rounded-surface border border-brand-200 bg-selection px-6 py-7 text-center">
          <p className="text-sm font-semibold text-foreground">결제를 기다리는 주문이 있습니다</p>
          <p className="mt-2 text-xs text-muted-foreground">
            결제가 끝나면 만남 티켓을 바로 사용할 수 있습니다.
          </p>
          <Button
            className="mt-4 w-full"
            onClick={() => navigate({ to: "/checkout", search: { orderId: order.order_id } })}
          >
            결제 이어하기
          </Button>
        </div>
      ) : order ? (
        <div className="mt-7 rounded-surface border border-brand-200 bg-selection px-6 py-7 text-center">
          <p className="text-sm font-semibold text-foreground">신청을 받았습니다</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            만남 티켓이 준비되면 이 화면에서 바로 사용하실 수 있습니다. 그때까지 소개는 그대로 열려
            있고, 넘어가지 않습니다.
          </p>
        </div>
      ) : (
        <>
          {/*
            결제 연동 전에도 누를 수 있는 것이 있어야 한다. 예전에는 비활성 버튼
            하나("보유한 티켓이 없습니다")가 전부여서 사이클이 여기서 끊겼다 —
            가격만 보여주고 살 방법을 주지 않는 화면이었다(진단 UX-7).
            보낼 수 없는 알림을 약속하지 않는다. 확인 가능한 사실만 적는다.
          */}
          <Button
            className="mt-7 w-full"
            size="lg"
            disabled={busy || (paid === true && !import.meta.env.VITE_TOSS_CLIENT_KEY)}
            onClick={async () => {
              setBusy(true);
              try {
                const created = await requestTicketOrder(1, "meeting");
                if (created.payment_required) {
                  navigate({ to: "/checkout", search: { orderId: created.order_id } });
                } else {
                  setOrder(created);
                  toast.success("신청을 받았습니다.");
                }
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "신청에 실패했습니다.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "처리하는 중…" : paid ? "만남 티켓 결제하기" : "만남 티켓 신청하기"}
          </Button>
          <p className="mt-3 text-center text-xs leading-relaxed text-muted-foreground">
            {paid
              ? import.meta.env.VITE_TOSS_CLIENT_KEY
                ? `만남 티켓 한 장 ${MEETING_TICKET_PRICE_LABEL}. 결제가 끝나면 바로 사용하실 수 있습니다.`
                : "결제창을 준비하고 있습니다."
              : "베타 기간에는 결제를 받지 않습니다. 신청하시면 운영팀 확인 후 무료로 넣어 드립니다."}{" "}
            티켓을 기다리는 동안 이 소개는 그대로 열려 있습니다.
          </p>
        </>
      )}
      {meeting && !meeting.cancelled_at && !meeting.completed_at ? (
        <Link
          to="/support"
          search={{ meetingId: meeting.id }}
          className="mt-4 flex min-h-11 items-center justify-center text-sm text-muted-foreground underline underline-offset-4"
        >
          약속 조율 도움받기
        </Link>
      ) : null}
    </AppScreen>
  );
}
