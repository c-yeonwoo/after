import {
  safeScheduleMessage,
  scheduleAxes,
  scheduleHours,
  type ScheduleInput,
  type ScheduleAxis,
} from "../../supabase/functions/_shared/haru-schedule-extraction";
import type { HaruCommand, HaruDraft } from "./haruCommands";
import {
  koreanDate,
  mergeDates,
  readDates,
  stationIn,
  stationNames,
  type DateParts,
} from "./haruDates";
import { hasAxis, normalizeSchedule } from "./haruLanguage";

type Field = Exclude<ScheduleAxis, "none">;
const fields = ["day", "time", "place"] as const;
const shiftTime =
  /(?:분|시간|타임|시각).*(?:늦|당기|당겨|미루|미뤄|앞|뒤|후|이르|일찍)|(?:반시간|삼십분|30분)(?:만|정도)?(?:더|만큼)/;
const shiftDay =
  /불금|주초|주중반|주후반|주말(?:이되기|되기|바로)?(?:직?전|앞)|주(?:의)?(?:첫|마지막|시작)|전날|이튿날|다음날|며칠|하루(?:만)?(?:앞|뒤|늦|당|미)|글피/;
const uncertain =
  /안돼|안되|안될|안됨|안나|못가|싫|할지모르|모르겠|안할|하지마|하지말|말아|아마|일지도|일수도|될지도|그만|보류|봐서|예시|나중에|확실|이라면|만약|애매|취소|안맞|어려워|못맞|다시말|거같지않|했대|라고했|[“”"‘’]/;
const advice =
  /어떻게|준비물|대화|얘기|무슨옷|입을까|옷차림|먹을까|맛집|추천|고민|기분|연락|불안|무서|싫어|조언|팁|이유|도와줘|고객센터|로그인|가입|소개팅룩|만나기싫|선물|멘트|답장|뭐입|날씨/;
const signal =
  /약속|만날|만나|보자|보기로|일정|잡자|잡아|퇴근|칼퇴|저녁|요일|시반|시쯤|역에서|쯤에|날로|평일|오후|\d시|\d:\d|시간대로/;

// Interpret free speech *inside* a scheduling conversation. General chat needs
// an appointment cue first. Explicit decisions always stay in the command router.
export function scheduleTurn(
  raw: string,
  parsed: HaruCommand | null,
  prior: HaruDraft | undefined,
  sheet: boolean,
  state?: string,
): HaruCommand | null {
  if (parsed && !["meet", "change", "clarify"].includes(parsed.kind)) return parsed;
  if (prior && !["meet", "change"].includes(prior.kind)) return parsed;
  const t = raw.normalize("NFKC").replace(/\s/g, "");
  const inFlow = sheet || !!prior;
  const scheduleState = [
    "intro_available",
    "intro_delivered",
    "schedule_selection",
    "request_received",
    "meeting_confirmed",
  ].includes(state ?? "");
  if (!inFlow && !(scheduleState && (signal.test(t) || shiftDay.test(t) || shiftTime.test(t))))
    return parsed;
  if (advice.test(t) || /신고|차단|노쇼|환불/.test(t)) return parsed;
  if (uncertain.test(t)) return parsed || inFlow ? { kind: "clarify" } : null;
  if (
    !safeScheduleMessage(raw) ||
    /^(네|응|ㅇ+|ᄋ+|응좋아|좋아|그래|그렇게|맞아|아니|글쎄|오케이|확인)(?:요)?[?!.~ㅋᄏ]*$/.test(t)
  )
    return parsed ?? (inFlow ? { kind: "clarify" } : null);
  if (
    /매주|평소|주말에|토요일|일요일|오전|낮에|점심|새벽|다다음주|회식|야근|당직|출장|힘들|바빠|빠듯|안해|안가|보내지|잡지|않|불가능/.test(
      t,
    )
  )
    return parsed;
  if (
    state === "meeting_confirmed" &&
    !prior &&
    parsed?.kind !== "change" &&
    !shiftTime.test(t) &&
    !/변경|옮기|옮겨|늦춰|미루|미뤄|당겨/.test(t)
  )
    return parsed;
  const p = parsed?.parts;
  const nonliteral =
    shiftTime.test(t) ||
    shiftDay.test(t) ||
    /칠시|육시|팔시|홍입|건입|일곱반|여섯반|그때보다|같은시간|그시간에/.test(t);
  // A well-formed partial answer needs a follow-up, not a paid model call.
  if (
    parsed &&
    parsed.kind !== "clarify" &&
    !nonliteral &&
    (p?.issue ||
      p?.week ||
      p?.dates ||
      p?.time ||
      p?.station ||
      p?.exit ||
      /^(?:약속|일정|시간|만남요청|둘다|겹치는시간|이사람|이분|만나)/.test(t))
  )
    return parsed;
  if (parsed?.kind === "clarify" && !nonliteral && !/[?？]$/.test(t)) return parsed;
  if (parsed?.kind === "clarify" && /아니면|또는|랑.*중|다음주.*이번주|이번주.*다음주/.test(t))
    return parsed;
  if (t.length < 2) return parsed;
  return { kind: "extract", parts: p };
}

export function nextField(parts: DateParts, place = true): Field | undefined {
  return fields.find((key) => (place || key !== "place") && !hasAxis(parts, key));
}

export function fieldQuestion(axis: Field) {
  return {
    day: "어느 날이 편하세요? 평일 중에 알려주세요.",
    time: "몇 시가 편하세요? 저녁 6시 반부터 8시까지 30분 단위로 가능해요.",
    place: "어느 역 근처에서 만날까요?",
  }[axis];
}

const aliases: Record<string, string> = {
  홍입: "홍대입구",
  홍대: "홍대입구",
  건입: "건대입구",
  건대: "건대입구",
};
const quoteKeys = ["dayQuote", "timeQuote", "placeQuote"] as const;
type Extracted = { days: string[]; time: string; from: boolean; unclear: ScheduleAxis } & Record<
  (typeof quoteKeys)[number],
  string
>;
function isExtraction(value: unknown, message: string): value is Extracted {
  if (!value || typeof value !== "object") return false;
  const data = value as Extracted;
  return (
    Object.keys(data).length === 7 &&
    scheduleAxes.includes(data.unclear) &&
    Array.isArray(data.days) &&
    data.days.length <= 3 &&
    data.days.every((day) => typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day)) &&
    typeof data.from === "boolean" &&
    (!data.from || !!data.time) &&
    (data.time === "" || scheduleHours.some((hour) => hour === data.time)) &&
    Boolean(data.dayQuote) === Boolean(data.days.length) &&
    Boolean(data.timeQuote) === Boolean(data.time) &&
    quoteKeys.every(
      (key) =>
        typeof data[key] === "string" && data[key].length <= 60 && message.includes(data[key]),
    )
  );
}

function allowedDay(day: string, now: number) {
  const date = new Date(day + "T00:00:00Z");
  return (
    Number.isFinite(+date) &&
    date.toISOString().slice(0, 10) === day &&
    date.getUTCDay() >= 1 &&
    date.getUTCDay() <= 5 &&
    day >= koreanDate(new Date(now).toISOString()) &&
    day <= koreanDate(new Date(now + 21 * 86400000).toISOString())
  );
}

// Cross-check common relative edits against the actual draft. An impossible
// shift (end of day, weekend, reversed direction) must not become a proposal.
function consistentDayShift(clue: string, days: string[], previous: DateParts) {
  if (/불금/.test(clue) && days.some((day) => new Date(day).getUTCDay() !== 5)) return false;
  if (!/전날|이튿날|다음날|하루(?:만)?(?:앞|뒤)/.test(clue)) return true;
  if (previous.dates?.length !== 1 || days.length !== 1) return false;
  const delta = /전날|앞/.test(clue) ? -1 : 1;
  return Date.parse(days[0]) === Date.parse(previous.dates[0]) + delta * 86400000;
}
function consistentTime(clue: string, time: string, previous: DateParts, now: number) {
  const literal = readDates(
    normalizeSchedule(clue.replace(/칠시/g, "7시").replace(/육시/g, "6시").replace(/팔시/g, "8시")),
    now,
  ).time;
  if (!shiftTime.test(clue)) return literal ? time === literal : /일곱|여섯|여덟/.test(clue);
  const base = literal ?? previous.time;
  if (!base) return false;
  const step = /반시간|삼십분|30분/.test(clue) ? 30 : /한시간|1시간|60분/.test(clue) ? 60 : 0;
  const diff =
    Date.parse("2000-01-01T" + time + ":00Z") - Date.parse("2000-01-01T" + base + ":00Z");
  return step > 0 && diff === step * 60000 * (/앞|당기|당겨|이르|일찍/.test(clue) ? -1 : 1);
}

export async function extractSchedule(
  text: string,
  now: number,
  prior: HaruDraft | undefined,
  known: DateParts | undefined,
  extract?: (input: ScheduleInput) => Promise<unknown>,
) {
  const previous = prior?.parts ?? {};
  const message = safeScheduleMessage(text);
  const t = text.replace(/\s/g, "");
  // Keep independently parsed fields, but don't mistake a reference point
  // ("7시보다 반 시간 뒤") for the requested new time.
  const normalized = normalizeSchedule(text);
  const shorthand = normalized
    .replace(
      /(^|[\s,])(홍입|건입)(?=$|[\s,.!?~]|으로|에서|근처|쪽)/g,
      (_, prefix, word) => prefix + aliases[word] + "역",
    )
    .replace(
      /(^|[\s,]|저녁|오후)(육|칠|팔)\s*시(?=$|[\s,.!?~]|쯤|반|부터|이후)/g,
      (_, prefix, hour) => prefix + ("육칠팔".indexOf(hour) + 6) + "시",
    );
  const parsed =
    known?.issue || shorthand === normalized
      ? (known ?? readDates(shorthand, now))
      : readDates(shorthand, now);
  const update: DateParts = parsed.issue ? {} : { ...parsed };
  if (shiftTime.test(t)) {
    delete update.time;
    delete update.from;
  }
  if (shiftDay.test(t)) {
    delete update.dates;
    delete update.weekdays;
  }
  const asked = prior?.awaiting ?? prior?.focus ?? "none";
  const retry = (axis?: Field) => {
    const base = mergeDates(previous, update);
    const field =
      axis ??
      (shiftTime.test(t) ? "time" : shiftDay.test(t) ? "day" : undefined) ??
      (asked !== "none" && !hasAxis(update, asked)
        ? asked
        : nextField(base, prior?.kind !== "change"));
    return {
      update,
      waiting: field,
      question: field
        ? fieldQuestion(field)
        : "어떤 부분을 바꿀까요? 날짜, 시간, 장소 중 바꾸려는 것만 알려주세요.",
    };
  };
  // A single calendar-day edit with no other request is unambiguous. Keep
  // the existing time and station and never guess between multiple dates.
  const relative = t.match(
    /^(?:나는?|저는?|난|전|그럼|아무래도)?(?:그)?(전날|이튿날|다음날)(?:로|이|에|은)?(?:바꿔줘|바꿀래|옮겨줘|하자|좋아|나을것같(?:아|아요|거든)|어때)?[.?!~]*$/,
  );
  if (relative && message) {
    const base = previous.dates?.length === 1 ? Date.parse(previous.dates[0]) : NaN;
    if (!Number.isFinite(base)) return retry("day");
    const offset = relative[1] === "전날" ? -1 : 1;
    const date = new Date(base + offset * 86400000).toISOString().slice(0, 10);
    if (!allowedDay(date, now)) return retry("day");
    update.dates = [date];
    return { update, waiting: undefined, question: null };
  }
  if (
    message &&
    update.station &&
    !parsed.issue &&
    /^(?:홍입|건입)(?:으로|에서)(?:옮기자|바꿔줘|바꾸자|보자|만나자)(?:,?(?:시간|날짜|나머지)(?:은|는)?그대로)?[.!~]*$/.test(
      t,
    )
  )
    return { update, waiting: undefined, question: null };
  // A business day can fall on a holiday or a personal day off. Keep the
  // known fields, but don't invent a work calendar or pay the model to do so.
  if (message && /(?:첫|마지막)영업일/.test(t)) {
    delete update.dates;
    delete update.weekdays;
    return retry("day");
  }
  if (!message || !extract) return retry();
  const data = await extract({
    message,
    draft: {
      days: previous.dates ?? [],
      week: previous.week ?? "",
      time: previous.time ?? "",
      from: Boolean(previous.from),
      hasPlace: Boolean(previous.station),
      asked,
    },
  }).catch(() => null);
  if (!isExtraction(data, message)) return retry();
  let invalid: Field | undefined;
  const { days, dayQuote, time, timeQuote, placeQuote, unclear } = data;
  if (days.length && !update.dates && unclear !== "day") {
    const clue = dayQuote.replace(/\s/g, "");
    const literal = readDates(normalizeSchedule(dayQuote), now);
    if (
      !days.every((day) => allowedDay(day, now)) ||
      !/일|날|주|요일|욜|금|목|수|토|월|화|모레|오늘|어제|글피|낼|평일/.test(clue) ||
      !consistentDayShift(clue, days, previous) ||
      (!shiftDay.test(clue) &&
        literal.dates &&
        !previous.week &&
        days.some((day) => !literal.dates!.includes(day)))
    )
      invalid = "day";
    else update.dates = [...new Set(days)].sort();
  }
  if (time && !update.time && unclear !== "time") {
    const clue = timeQuote.replace(/\s/g, "");
    if (!consistentTime(clue, time, previous, now)) invalid ??= "time";
    else {
      update.time = time;
      update.from = data.from;
    }
  }
  if (placeQuote && !update.station && unclear !== "place") {
    const station = stationIn(placeQuote) ?? aliases[placeQuote.trim()];
    if (station && stationNames.some((name) => name === station)) update.station = station;
    else invalid ??= "place";
  }
  if (invalid) return retry(invalid);
  if (unclear !== "none" && !hasAxis(update, unclear)) return retry(unclear);
  if (!fields.some((axis) => hasAxis(update, axis))) return retry();
  return { update, waiting: undefined, question: null };
}
