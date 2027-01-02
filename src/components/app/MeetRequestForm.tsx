import { TicketReturnNote } from "@/components/app/TicketReturnNote";
import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { MapPin, X } from "lucide-react";
import { toast } from "sonner";

import { AppScreen } from "@/components/app/AppScreen";
import { MEETING_TICKET_PRICE_LABEL } from "@/lib/brand";
import { Button } from "@/components/ui/button";
import { MeetingPolicyNote } from "@/components/app/MeetingPolicyNote";
import { Input } from "@/components/ui/input";
import { meetPlacesForMe, requestMeeting, type Meeting, type MeetPlace } from "@/lib/api";
import {
  calendarDays,
  formatDayKey,
  formatMeetTime,
  isWeekendKey,
  meetingIso,
  WEEKDAY_TIMES,
} from "@/lib/meet";
import { cn } from "@/lib/utils";
import { suggestedMeetingSlots } from "@/lib/meetWindow";

const MAX_SLOTS = 3;

/** 서버가 거절한 이유를 사용자 문장으로. PostgREST 에러는 Error 가 아니라 객체다. */
function requestError(err: unknown) {
  const raw =
    typeof err === "object" &&
    err !== null &&
    typeof (err as { message?: unknown }).message === "string"
      ? (err as { message: string }).message
      : "";
  if (raw.includes("between 3 hours and 21 days"))
    return "후보는 3시간 뒤부터 3주 안의 시간으로 골라 주세요.";
  if (raw.includes("weekday evenings")) return "평일 저녁 시간으로 다시 골라 주세요.";
  if (raw.includes("place not available"))
    return "그 장소는 지금 고를 수 없어요. 다른 곳을 골라 주세요.";
  if (raw.includes("place required")) return "만날 곳을 적어 주세요.";
  if (raw.includes("no unused ticket")) return "쓸 수 있는 만남 티켓이 없어요.";
  if (raw.includes("intro not open")) return "이 소개는 이미 닫혔어요.";
  if (raw.includes("an appointment is still in progress"))
    return "진행 중인 약속이 있어 지금은 요청할 수 없어요. 티켓은 사용되지 않았어요.";
  return "요청을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

const KIND_LABEL: Record<string, string> = {
  cafe: "카페",
  restaurant: "식당",
  bar: "바",
  etc: "기타",
};

/**
 * 만남 요청 — 평일 저녁 후보 최대 3개 + 장소 하나 (D1-B, s51).
 *
 * 예전에는 티켓을 쓰면 여성이 가능한 날짜를 보내고, 남성이 그중 하나를 고른 뒤 장소를
 * 빈칸에 적었다. 왕복 두 번이었고 장소는 늘 남성의 숙제였다. 이제 요청 한 번에 후보와
 * 장소가 같이 가고, 여성은 하나를 누르면 끝난다.
 *
 * 후보는 **평일 저녁**만 고를 수 있다 — "퇴근 후, 회사 근처" 가 이 서비스의 약속이다.
 * 장소는 운영팀이 권역마다 골라 둔 목록에서 고른다. 목록이 아직 비어 있으면 직접 적는다.
 */
export function MeetRequestForm({
  introId,
  counterpartName,
  beta,
  tickets,
  onRequested,
}: {
  introId: string;
  counterpartName: string | null;
  beta: boolean;
  tickets: number;
  onRequested: (m: Meeting) => void;
}) {
  // 달력은 클라이언트에서만 만든다(하이드레이션 — meet.ts 주석).
  const [days, setDays] = useState<string[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [slots, setSlots] = useState<string[]>([]);
  const [places, setPlaces] = useState<MeetPlace[] | null>(null);
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [placeName, setPlaceName] = useState("");
  const [busy, setBusy] = useState(false);
  const [suggested, setSuggested] = useState<string[]>([]);

  useEffect(() => {
    setDays(
      calendarDays(3)
        .filter((d) => d.selectable && !isWeekendKey(d.key))
        .slice(0, 10)
        .map((d) => d.key),
    );
    meetPlacesForMe(introId)
      .then(setPlaces)
      .catch(() => setPlaces([]));
    suggestedMeetingSlots(introId)
      .then(setSuggested)
      .catch(() => setSuggested([]));
  }, [introId]);

  const sortedSlots = useMemo(() => [...slots].sort(), [slots]);
  const placeReady = placeId !== null || placeName.trim().length > 0;
  const ready = slots.length > 0 && placeReady && !busy;
  const recommended = suggested
    .filter(
      (slot, index, all) =>
        all.findIndex((other) => other.slice(0, 10) === slot.slice(0, 10)) === index,
    )
    .slice(0, 5);

  function toggleSlot(iso: string) {
    setSlots((list) =>
      list.includes(iso)
        ? list.filter((s) => s !== iso)
        : list.length >= MAX_SLOTS
          ? list
          : [...list, iso],
    );
  }

  return (
    <AppScreen
      title="만남 요청"
      back="/intro"
      hideTabs
      keyboardAware
      footer={
        <div className="meeting-response-actions">
          {slots.length && placeReady ? <MeetingPolicyNote /> : null}
          {!beta ? (
            <p className="mb-2 text-xs text-muted-foreground">
              만남 티켓 1장 {MEETING_TICKET_PRICE_LABEL} · 보유 {tickets}장
            </p>
          ) : null}
          <Button
            className="w-full"
            size="lg"
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              try {
                const m = await requestMeeting(
                  introId,
                  sortedSlots,
                  placeId ? { placeId } : { placeName: placeName.trim() },
                );
                toast.success("요청을 보냈어요. 상대가 고르면 바로 약속이 정해져요.");
                onRequested(m);
              } catch (err) {
                toast.error(requestError(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy
              ? "보내는 중…"
              : slots.length && !placeReady
                ? "만날 곳을 정해 주세요"
                : slots.length > 0
                  ? beta
                    ? `후보 ${slots.length}개로 무료 요청하기`
                    : `후보 ${slots.length}개로 요청하기 · 만남 티켓 1장`
                  : "후보를 골라 주세요"}
          </Button>
        </div>
      }
    >
      <section
        className="meeting-date-surface mt-2 rounded-surface p-4"
        aria-labelledby="request-date-title"
      >
        <h2 id="request-date-title" className="headline text-xl">
          언제 만날까요?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          평일 저녁 후보를 {MAX_SLOTS}개까지 고르세요.
          {counterpartName ? ` ${counterpartName}님이` : " 상대가"} 하나를 고르면 바로 약속이
          정해져요.
        </p>

        <div className="mt-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="날짜">
          {days.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={day === k}
              onClick={() => setDay(k)}
              className={cn(
                "pressable min-h-12 shrink-0 rounded-control border px-3.5 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                day === k
                  ? "border-selection bg-selection font-semibold text-selection-foreground"
                  : "border-border bg-card text-foreground",
              )}
            >
              {formatDayKey(k)}
            </button>
          ))}
        </div>

        {day ? (
          <div className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label="시간">
            {WEEKDAY_TIMES.map((t) => {
              const iso = meetingIso(day, t.value);
              const on = slots.includes(iso);
              const full = !on && slots.length >= MAX_SLOTS;
              return (
                <button
                  key={t.value}
                  type="button"
                  aria-pressed={on}
                  disabled={full}
                  onClick={() => toggleSlot(iso)}
                  className={cn(
                    "pressable min-h-11 rounded-control border text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40",
                    on
                      ? "border-selection bg-selection font-semibold text-selection-foreground"
                      : "border-border bg-card text-foreground",
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        ) : null}

        {sortedSlots.length > 0 ? (
          <ul className="mt-4 space-y-2" aria-label="고른 후보">
            {sortedSlots.map((iso) => (
              <li
                key={iso}
                className="flex min-h-11 items-center justify-between gap-3 rounded-field bg-muted pl-4 pr-1 text-sm"
              >
                <span className="font-medium text-foreground">{formatMeetTime(iso)}</span>
                <button
                  type="button"
                  aria-label={`${formatMeetTime(iso)} 빼기`}
                  onClick={() => toggleSlot(iso)}
                  className="pressable grid size-11 shrink-0 place-items-center rounded-control text-muted-foreground hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {recommended.length ? (
          <div className="mt-4">
            <p className="text-sm font-semibold">서로 편한 요일이 겹쳐요</p>
            <p className="mt-1 text-xs text-muted-foreground">
              평소 가능한 시간으로 고른 후보예요. 실제 날짜는 두 분이 다시 확인합니다.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {recommended.map((iso) => (
                <button
                  key={iso}
                  type="button"
                  aria-pressed={slots.includes(iso)}
                  disabled={!slots.includes(iso) && slots.length >= MAX_SLOTS}
                  onClick={() => toggleSlot(iso)}
                  className={cn(
                    "pressable min-h-11 rounded-control border px-3 text-xs font-medium disabled:opacity-40",
                    slots.includes(iso)
                      ? "border-selection bg-selection text-selection-foreground"
                      : "border-border bg-card text-foreground",
                  )}
                >
                  {formatMeetTime(iso)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">
            <Link to="/availability" className="underline underline-offset-4">
              내 가능 시간 설정
            </Link>
            을 해두면 두 분의 일정이 겹치는 날도 보여드려요.
          </p>
        )}
      </section>

      <section className="mt-6" aria-labelledby="request-place-title">
        <h2 id="request-place-title" className="text-base font-semibold text-foreground">
          어디서 만날까요?
        </h2>
        {places === null ? (
          <p className="mt-2 text-sm text-muted-foreground">장소를 불러오는 중입니다…</p>
        ) : places.length > 0 ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              고른 장소를 상대에게 전해요. 예약이 필요하면 직접 해주세요.
            </p>
            <div className="mt-3 space-y-2" role="radiogroup" aria-label="장소">
              {places.map((p) => (
                <div key={p.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={placeId === p.id}
                    onClick={() => setPlaceId(p.id)}
                    className={cn(
                      "pressable flex min-h-12 w-full items-start gap-3 rounded-surface border px-4 py-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      placeId === p.id
                        ? "border-selection bg-selection text-selection-foreground"
                        : "border-border bg-card",
                    )}
                  >
                    <MapPin
                      className={cn(
                        "mt-0.5 size-4 shrink-0",
                        placeId === p.id ? "text-selection-foreground" : "text-primary-strong",
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{p.name}</span>
                      <span
                        className={cn(
                          "mt-0.5 block text-xs",
                          placeId === p.id ? "text-selection-foreground" : "text-muted-foreground",
                        )}
                      >
                        {p.station}역 · {KIND_LABEL[p.kind] ?? p.kind}
                        {p.note ? ` · ${p.note}` : ""}
                      </span>
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              상대에게 전할 장소예요. 예약이 필요하면 직접 해주세요.
            </p>
            <Input
              className="mt-3"
              aria-label="만날 곳"
              placeholder="예: 역삼역 3번 출구 근처 카페"
              maxLength={60}
              value={placeName}
              onChange={(e) => setPlaceName(e.target.value)}
            />
          </>
        )}
      </section>

      {beta ? (
        <p className="mt-5 break-keep text-sm leading-relaxed text-foreground">
          상대가 거절하거나 24시간 안에 답하지 않으면 요청이 종료돼요. 지금은 무료라 차감되는 티켓이
          없어요. 상대가 요청을 아직 읽지 못했다면 운영자가 직접 알리고, 요청한 지 3일까지 기다려요.
        </p>
      ) : (
        <TicketReturnNote kind="meeting" className="mt-5" />
      )}
    </AppScreen>
  );
}
