import { maskScheduleComparison } from "../../supabase/functions/_shared/haru-schedule-reading";
import { readDates, type DateParts, stationIn, stationLabel, stationNames } from "./haruDates";

// Restrict shorthand expansion to schedule fragments. For example "금" in
// "지금" and "낼" in "보낼" are not day names.
export function normalizeSchedule(raw: string) {
  return raw
    .normalize("NFKC")
    .replace(
      /(^|[\s,]|에피야)(?:내일모레|낼모레|낼|모래)(?=$|[\s,?!~]|은|이|로|저녁|오후|\d)/g,
      (word, pre) => pre + (word.endsWith("낼") ? "내일" : "모레"),
    )
    .replace(/(^|\s)(\d{1,2})\/(\d{1,2})(?=\s|$)/g, "$1$2월 $3일")
    .replace(
      /(^|\s)([1-9])(?::([03]0))?\s*pm\b/gi,
      (_, pre, h, m) => pre + (Number(h) + 12) + ":" + (m ?? "00"),
    )
    .replace(/([월화수목금토일])욜/g, "$1요일")
    .replace(
      /(^|주\s*|[\s,])([월화수목금])\s*[,/·]\s*([월화수목금])(?=\s|요?일|만|은|$|\d)/g,
      "$1$2요일 $3요일",
    )
    .replace(
      /(^|주\s*|[\s,])([월화수목금])(?=\s*(?:저녁|오후|\d{1,2}시|일곱\s*시|여섯\s*시|여덟\s*시))/g,
      "$1$2요일",
    )
    .replace(/여섯\s*시/g, "6시")
    .replace(/일곱\s*시/g, "7시")
    .replace(/여덟\s*시/g, "8시")
    .replace(/말구/g, "말고")
    .replace(/보단/g, "보다는")
    .replace(/\d{1,2}\s*시\s*(?:반|\d{1,2}\s*분)?\s*(?:말고|아니고|아니라)\s*(?=\d{1,2}\s*시)/g, "")
    .trim();
}

const dayToken = /(?:오늘|내일|모레|[월화수목금]요일|(?:\d{1,2}월\s*)?\d{1,2}일(?!요일))/g;
const timeToken = /\d{1,2}(?:\s*시(?:\s*반|\s*\d{1,2}분)?|:\d\d)/g;
const placeToken = new RegExp(
  "(?:" + stationNames.join("|") + ")(?:(?:역)|(?=\\s|근처|에서|쪽|이면|으로|로|이랑|말고|보다|$))",
  "g",
);
const axes = { day: dayToken, time: timeToken, place: placeToken };
type Axis = keyof typeof axes;
export type ScheduleChoice = {
  axis: Axis;
  labels: string[];
  masked: string;
  prefersSecondTime: boolean;
  common: string;
  choices: [string, string];
};
// Only an alternative in the member's own sentence can ever be selected.
// The model cannot invent fields or provide executable text.
export function scheduleChoice(raw: string): ScheduleChoice | "ask" | null {
  if (!/요일|내일|모레|오늘|\d\s*시|\d:\d|역|근처|쪽/.test(raw)) return null;
  const compact = raw.replace(/\s/g, "");
  if (raw.includes("[") || raw.includes("]")) return "ask";
  const conflict =
    /회식|당직|출장|빡세|빠듯|부담|바빠|바쁜|야근|일이있|일이생|약속이있|동선|꼬이|아슬|변수|편할|더낫|낫겠|낫지|나을|그중|중에|중.*만|보다|그나마|애매|늦을|먼데|멀고|막혀|빡빡|무리|불편|걸려|칼퇴|어려|힘들|힘든|선호|당겨|당기|차라리|좋겠|좋은데|괜찮은데/.test(
      compact,
    );
  const groups = (Object.entries(axes) as [Axis, RegExp][]).map(([axis, re]) => {
    const items = [...new Set(Array.from(raw.matchAll(re), (m) => m[0].replace(/\s/g, "")))];
    return { axis, re, items };
  });
  const multi = groups.filter((g) => g.items.length >= 2);
  // Tag clauses we do not know, including an unfamiliar reason between two
  // weekdays. A plain list or an explicit exclusion can stay deterministic.
  const dayGap = compact.split(dayToken).slice(1, -1);
  const plainList =
    dayGap.length > 0 &&
    dayGap.every((g) => /^(?:,|·|\/|과|와|이랑|하고|또는|이나|혹은|나|랑|그리고|도|에)?$/.test(g));
  const dateShift = /요일.*(?:이번주|다음주|담주).*요일|(?:오늘|내일|모레).*주.*요일/.test(compact);
  if (
    dateShift ||
    /시간이?안나|시간이?없|안맞아|보류|생각없|맞출수없|못맞|안잡|마세요|지는마|보고다시|다시말해|나중에|하더라|인지모르|다음에정|좋을지모르/.test(
      compact,
    )
  )
    return "ask";
  if (!multi.length) {
    if (
      /회식|당직|출장|야근|변수|빠듯|바빠|바쁜|무리|불편|꼬이|어려워|애매|빡세|빡빡/.test(
        compact,
      ) &&
      !/약속.*(?:바꿔|미뤄|옮겨)|야근이?생/.test(compact)
    )
      return "ask";
    return null;
  }
  if (
    /이번주.*다음주|다음주.*이번주|(?:다음|이번)주.*(?:내일|모레)|주말|토요일|일요일|오전|새벽|점심|낮에|다다음주/.test(
      compact,
    )
  )
    return "ask";
  if (
    /말고|빼고|제외|대신/.test(compact) &&
    multi.length === 1 &&
    !/회식|야근|꼬이|빠듯|변수/.test(compact)
  )
    return null;
  if (
    multi.length === 1 &&
    multi[0].axis === "day" &&
    plainList &&
    !/야근|출장|당직|회식|그중|중에|중.*만|느려|어려|빠듯|비교|불편|부담|빡세|더낫|칼퇴/.test(
      compact,
    )
  )
    return null;
  if (
    (!conflict && !dayGap.length) ||
    (/(?:역|쪽)보다(?:는)?/.test(compact) && multi.length === 1 && multi[0].axis === "place")
  )
    return null;
  if (/둘다|모두가능|아무거나/.test(compact) && !/회식|불편|야근|꼬이|빠듯/.test(compact))
    return null;
  if (
    multi.length !== 1 ||
    multi[0].items.length !== 2 ||
    /매주|평소|번출구|취소|변경|결제|호감|보내줘|수락|거절|확정|이후|부터|까지|아니면|해도돼|예약/.test(
      compact,
    )
  )
    return "ask";
  const { axis, re, items: labels } = multi[0];
  if (axis === "place" && labels.some((s) => !stationIn(s))) return "ask";
  const common = raw.replace(re, " ");
  const choices = labels.map(
    (label) => common + " " + (axis === "place" ? stationLabel(stationIn(label)!) : label),
  ) as [string, string];
  let masked = raw.replace(re, (word) => (word.replace(/\s/g, "") === labels[0] ? "[A]" : "[B]"));
  for (const g of groups) if (g.axis !== axis) masked = masked.replace(g.re, "…");
  masked = maskScheduleComparison(masked) ?? "";
  // Only a complete, explicit contrast may skip the model. Never infer a
  // preference from the masked text, which could have lost a negation.
  const contrast = axis === "time" ? compact.replace(timeToken, "#") : "";
  const prefersSecondTime =
    /^(?:오늘|내일|모레|(?:이번주|다음주|담주)?[월화수목금]요일)?(?:저녁|오후)?#(?:은|는)?(?:좀|조금)?(?:빠듯한데|어려운데|힘든데|빠듯해|어려워|힘들어)[.,]?#(?:이|가)?(?:더)?(?:좋겠어|좋아|편해)(?:요)?[.!~]*$/.test(
      contrast,
    );
  return { axis, labels, masked, common, choices, prefersSecondTime };
}

export function hasAxis(parts: DateParts, axis: Axis) {
  return axis === "day"
    ? Boolean(parts.dates?.length)
    : axis === "place"
      ? Boolean(parts.station)
      : Boolean(parts.time);
}
export function clearAxis(parts: DateParts, axis: Axis) {
  const copy = { ...parts };
  if (axis === "day") {
    delete copy.dates;
    delete copy.weekdays;
  }
  if (axis === "time") {
    delete copy.time;
    delete copy.from;
  }
  if (axis === "place") {
    delete copy.station;
    delete copy.exit;
  }
  return copy;
}
export function askAxis(axis: Axis) {
  return {
    day: "어느 날이 더 편하세요?",
    time: "몇 시가 더 편하세요?",
    place: "어느 역이 더 편하세요?",
  }[axis];
}

export async function resolveScheduleChoice(
  reading: ScheduleChoice,
  now: number,
  week: DateParts["week"],
  pick?: (masked: string) => Promise<unknown>,
) {
  const { labels, axis, masked, choices, common } = reading;
  const parse = (s: string) =>
    readDates(
      week && !/(다음|이번|담)\s*주|오늘|내일|모레|\d+일/.test(s) ? week + " " + s : s,
      now,
    );
  const candidates = choices.map(parse);
  const ask = {
    parts: clearAxis(parse(common), axis),
    question: labels.join(", ") + " 중 " + askAxis(axis),
  };
  if (candidates.some((p) => p.issue || !hasAxis(p, axis))) return ask;
  if (axis === "time" && reading.prefersSecondTime) return { parts: candidates[1], question: null };
  if (!masked || !pick) return ask;
  const selected = await pick(masked).catch(() => "ask");
  if (selected !== "A" && selected !== "B") return ask;
  return { parts: candidates[selected === "A" ? 0 : 1], question: null };
}
