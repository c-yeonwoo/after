import { HUBS } from "./brand";
import { WEEKDAY_TIMES } from "./meet";

const dayMs = 86400000;
const seoul = 9 * 3600000;
const days = "일월화수목금토";
export const stationNames = [...new Set(HUBS.flatMap((hub) => [...hub.stations]))].sort(
  (a, b) => b.length - a.length,
);
const weekdayNumbers = [1, 2, 3, 4, 5];
const unique = <T>(values: T[]) => [...new Set(values)];
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const koreanDate = (iso: string) => key(Date.parse(iso) + seoul);
const validTimes = WEEKDAY_TIMES.map(({ value }) => value);

export type DateParts = {
  week?: "이번 주" | "다음 주";
  dates?: string[];
  time?: string;
  from?: boolean;
  station?: string;
  exit?: string;
  weekdays?: number[];
  issue?: string;
};

export function stationLabel(s: string) {
  return s.endsWith("역") ? s : s + "역";
}

export function stationIn(text: string): string | undefined {
  // Only dictionary values can become a public venue. Never send a chat excerpt.
  return stationNames.find(
    (s) =>
      text.includes(stationLabel(s)) ||
      text.match(
        new RegExp(
          "(?:^|[\\s,])" +
            s +
            "(?:에서|근처|쪽|이면|이 |이$|이랑|은|보다는|말고|으로|로|이랑|[\\s,.!?]|$)",
        ),
      ),
  );
}

export function readDates(input: string, now: number): DateParts {
  const raw = input.normalize("NFKC");
  const t = raw
    .replace(/\s/g, "")
    .replace(/여섯시/g, "6시")
    .replace(/일곱시/g, "7시")
    .replace(/여덟시/g, "8시");
  const result: DateParts = {};
  const today = Math.floor((now + seoul) / dayMs) * dayMs;
  const weekday = new Date(today).getUTCDay() || 7;
  const monday = today - (weekday - 1) * dayMs;
  const next = /다음주|담주/.test(t);
  const thisWeek = /이번주|금주/.test(t);
  if (next || thisWeek) result.week = next ? "다음 주" : "이번 주";
  const start = monday + (next ? 7 : 0) * dayMs;
  const preferredArea = raw.split(/보다(?:는)?|말고|대신/).at(-1) ?? raw;
  const station = stationIn(preferredArea);
  if (stationIn(raw) && !station && preferredArea !== raw)
    return { issue: "어느 역으로 바꿀까요? 원하는 역 한 곳을 알려주세요." };
  if (
    (/역(?:은|이|에|에서|근처|쪽|으로|도|[\s,]|$)/.test(preferredArea) && !station) ||
    (station && stationIn(preferredArea.replace(stationLabel(station), "").replace(station, "")))
  )
    return {
      issue: "만날 역을 한 곳만 알려주세요. 목록에 없는 곳은 달력에서 직접 적을 수 있어요.",
    };
  if (station) result.station = station;
  const exit = t.match(/(\d{1,2}(?:-\d)?)번출구/);
  if (exit) result.exit = exit[1];
  if (/다다음주|다음달|내년|주말|토요일|일요일|평일낮|오전|새벽|점심|한낮|낮\d/.test(t))
    return { issue: "평일 저녁에만 조율할 수 있어요. 다른 날을 알려주세요." };
  if ((next && thisWeek) || /\d시(?:간)?(?:전|까지)|\d시\d{1,2}(?![\d분])/.test(t))
    return { issue: "어느 날 몇 시가 좋으세요? 한 번에 한 주와 시작 시각 하나만 알려주세요." };
  if (/\d시간/.test(t)) return { issue: "몇 시에 시작하면 될까요? 시작 시간을 알려주세요." };
  const times = [...t.matchAll(/(\d{1,2})(?:시(?:(반)|(\d{1,2})분)?|:(\d\d))/g)];
  if (times.length > 1)
    return {
      issue:
        "먼저 같은 시간에 가능한 날끼리 알려주세요. 예를 들면 ‘목요일과 금요일 저녁 7시’처럼요.",
    };
  if (times.length) {
    const [, hour, half, minute, colon] = times[0];
    const h = Number(hour);
    const m = half ? "30" : (minute ?? colon ?? "00").padStart(2, "0");
    result.time = (h >= 1 && h <= 8 ? h + 12 : h) + ":" + m;
    if (!validTimes.includes(result.time))
      return { issue: "저녁 6시 반, 7시, 7시 반, 8시 중 언제가 편하세요?" };
    result.from = /이후|부터|넘어서/.test(t);
  }
  const explicit = [...t.matchAll(/(?:(\d{1,2})월)?(\d{1,2})일(?!요일)/g)];
  const relative = [...t.matchAll(/오늘|내일|모레/g)];
  let values: number[] = [];
  for (const [, month, day] of explicit) {
    const d = new Date(today);
    const mo = month ? Number(month) - 1 : d.getUTCMonth();
    const ms = Date.UTC(d.getUTCFullYear(), mo, Number(day));
    if (new Date(ms).getUTCMonth() !== mo || mo < 0 || mo > 11 || Number(day) < 1)
      return { issue: "달력에 없는 날짜예요. 월과 일을 다시 알려주세요." };
    values.push(
      ms < today && month && mo === 0 && d.getUTCMonth() === 11
        ? Date.UTC(d.getUTCFullYear() + 1, 0, Number(day))
        : ms,
    );
  }
  for (const [word] of relative)
    values.push(today + ["오늘", "내일", "모레"].indexOf(word) * dayMs);
  const named = [...t.matchAll(/([월화수목금])요?일/g)].map((m) => days.indexOf(m[1]));
  const combined = [
    ...raw.matchAll(/(?:^|주\s*|[\s,])([월화수목금]{2,5})(?=\s|요?일|저녁|오후|만|은|중|에|$)/g),
  ].flatMap((m) => [...m[1]].map((s) => days.indexOf(s)));
  const excluded = [
    ...[...t.matchAll(/((?:[월화수목금]요일){2,})(?:은|는|만)?(?:빼고|제외)/g)].flatMap((m) => [
      ...m[1].matchAll(/([월화수목금])요일/g),
    ]),
    ...t.matchAll(/([월화수목금])(?:요일|요|일)?(?:은|는|만)?(?:빼고|빼줘|제외|말고|안돼|어려워)/g),
  ].map((m) => days.indexOf(m[1]));
  const picked = unique([...named, ...combined]).filter((d) => !excluded.includes(d));
  if (
    values.length &&
    (excluded.length ||
      (picked.length && values.some((ms) => !picked.includes(new Date(ms).getUTCDay()))))
  )
    return { issue: "날짜와 요일을 함께 확인하기 어려워요. 원하는 날만 다시 알려주세요." };
  const broad = /평일|아무날|아무때/.test(t) || excluded.length > 0;
  if (!values.length && (picked.length || broad)) {
    result.weekdays = (picked.length ? picked : weekdayNumbers)
      .filter((d) => !excluded.includes(d))
      .sort();
    values = result.weekdays.map(
      (day) =>
        start + (day - 1) * dayMs + (!next && !thisWeek && !broad && day < weekday ? 7 * dayMs : 0),
    );
    if (broad && /매주|평소/.test(t))
      values = values.map((ms) => (ms < today ? ms + 7 * dayMs : ms));
    else if (broad) values = values.filter((ms) => ms >= today);
    if (!values.length) return { issue: "이번 주에 남은 평일이 없어요. 다음 주는 어떠세요?" };
  }
  if (
    values.some(
      (ms) =>
        ms < today || !weekdayNumbers.includes(new Date(ms).getUTCDay()) || ms > today + 21 * dayMs,
    )
  )
    return { issue: "지나지 않은 평일로, 오늘부터 3주 안에서 다시 알려주세요." };
  if (values.length) result.dates = unique(values.map(key)).sort();
  return result;
}

export function mergeDates(previous: DateParts | undefined, update: DateParts): DateParts {
  if (update.issue) return { ...previous, issue: update.issue };
  const next = { ...previous, ...update, issue: undefined };
  if (update.station) next.exit = update.exit;
  if (update.week && !update.dates) {
    next.dates = undefined;
    next.weekdays = undefined;
  }
  if (update.dates) next.week = update.week;
  if (update.dates) next.weekdays = update.weekdays;
  return next;
}

export function proposeDates(parts: DateParts, shared: string[], now: number) {
  if (parts.issue || (parts.week && !parts.dates)) return { slots: [], shared: false };
  const options = shared.map((s) => new Date(s).toISOString());
  const allowed = (v: string) =>
    Date.parse(v) >= now + 3 * 3600000 && Date.parse(v) <= now + 21 * dayMs;
  const preferred = options.filter(
    (v) =>
      allowed(v) &&
      (!parts.dates || parts.dates.includes(koreanDate(v))) &&
      (!parts.time || (parts.from ? localTime(v) >= parts.time : localTime(v) === parts.time)),
  );
  const distinct = (values: string[]) =>
    values
      .filter((v, i) => values.findIndex((other) => koreanDate(other) === koreanDate(v)) === i)
      .slice(0, 3);
  if (preferred.length) return { slots: distinct(preferred), shared: true };
  if (!parts.dates?.length || !parts.time) return { slots: [], shared: false };
  const candidates = parts.dates.map((d) =>
    new Date(d + "T" + parts.time + ":00+09:00").toISOString(),
  );
  return { slots: distinct(candidates.filter(allowed)), shared: false };
}

export function localTime(iso: string) {
  return new Date(Date.parse(iso) + seoul).toISOString().slice(11, 16);
}

export function matchingSlots(parts: DateParts, slots: string[]) {
  if (parts.issue || (parts.week && !parts.dates)) return [];
  return slots.filter(
    (v) =>
      (!parts.dates || parts.dates.includes(koreanDate(v))) &&
      (!parts.time || (parts.from ? localTime(v) >= parts.time : localTime(v) === parts.time)),
  );
}
