import {
  getOpenIntro,
  homeStateV2,
  introPriorityLabels,
  listMeetingsAwaitingMyPrefs,
  type HomeStateV2,
} from "./api";
import { formatMeetTime, formatMeetTimeParts } from "./meet";
import { getMeetingChange } from "./meetingChanges";
import { suggestedMeetingSlots, WEEKDAY_LABELS } from "./meetWindow";
import {
  matchingSlots,
  koreanDate,
  localTime,
  mergeDates,
  proposeDates,
  stationIn,
  stationLabel,
  type DateParts,
} from "./haruDates";
import {
  haruCommand,
  type HaruCommand,
  type HaruAction,
  type HaruDraft,
  type HaruPlan,
} from "./haruCommands";
import { supabase } from "./supabase";
import type { SecondDatePlan } from "./secondDate";
import { askAxis, clearAxis, hasAxis, resolveScheduleChoice } from "./haruLanguage";
import { assistantRpc, chooseScheduleHint, extractScheduleFields } from "./privateAssistant";
import { extractSchedule, fieldQuestion, nextField } from "./haruExtraction";

const changed = () => new Error("changed");
const otherDate = "예를 들어 ‘다음 주 화목 저녁 7시, 강남역’처럼 알려주세요.";

const list = (slots: string[]) => slots.map(formatMeetTime);
function toTime(at: string) {
  const label = formatMeetTime(at);
  return label + (label.endsWith("반") || label.endsWith("분") ? "으로" : "로");
}
export function contextKey(h: HomeStateV2) {
  return JSON.stringify([
    h.me?.id,
    h.me?.paused_at,
    h.primary_state,
    h.candidate?.id,
    h.meeting?.id,
    h.meeting?.scheduled_at,
    h.meeting?.prefs_submitted_at,
    h.request_count,
    h.has_open_intro,
    h.intro_priority,
    h.haru_followup?.meetingId,
    h.haru_followup?.state,
  ]);
}
async function freshHome(owner: string) {
  const h = await homeStateV2();
  if (h.me?.id !== owner || !Number.isFinite(Date.parse(h.as_of))) throw changed();
  return h;
}
function venue(p: DateParts) {
  return p.station ? stationLabel(p.station) + (p.exit ? " " + p.exit + "번 출구" : " 근처") : "";
}

export async function prepareHaru(
  owner: string,
  command: HaruCommand,
  raw: string,
  prior?: HaruDraft,
  visibleId?: string | null,
  allowInterpretation = false,
): Promise<HaruPlan> {
  const h = await freshHome(owner);
  const context = contextKey(h);
  if (prior && prior.context !== context) throw changed();
  if (visibleId && visibleId !== h.candidate?.id) throw changed();
  const now = Date.parse(h.as_of);
  const male = h.me?.gender === "male";
  const state = h.primary_state;
  const candidate = h.candidate;
  const m = h.meeting;
  const reading = command.reading;
  const extracting = command.kind === "extract";
  const kind =
    reading || extracting
      ? prior?.kind === "change" || state === "meeting_confirmed"
        ? "change"
        : "meet"
      : command.kind;
  const anchor =
    kind === "change" && state === "meeting_confirmed" && m?.scheduled_at && extracting
      ? { dates: [koreanDate(m.scheduled_at)], time: localTime(m.scheduled_at) }
      : undefined;
  const priorParts: DateParts | undefined =
    prior?.kind === kind ? { ...anchor, ...prior.parts } : anchor;
  // Resolve relative expressions against server time, never the device clock.
  let incoming = command.parts ? haruCommand(raw, now, prior)?.parts : undefined;
  if (command.parts && !incoming) throw changed();
  let question: string | null = null;
  let interpreted = Boolean(priorParts && prior?.interpreted);
  let awaiting = priorParts ? prior?.awaiting : undefined;
  if (reading || extracting) {
    const eligible =
      (male && state === "intro_available" && h.has_open_intro) ||
      (male && state === "schedule_selection") ||
      (!male && state === "request_received" && h.request_count === 1) ||
      (state === "meeting_confirmed" && kind === "change");
    if (!eligible) {
      if (state === "request_received" && h.request_count > 1)
        return { text: "요청 목록에서 누구와 만날지 먼저 확인해 주세요.", link: "requests" };
      if (state === "intro_available" || state === "intro_delivered")
        return {
          text: male
            ? "프로필을 먼저 열어 상대를 확인해 주세요."
            : "호감을 보낸 뒤 만남 요청이 오면 일정을 정할 수 있어요.",
          link: "intro",
        };
      return { text: "지금은 조율할 수 있는 약속이 없어요.", link: "appointments" };
    }
    const useModel =
      allowInterpretation &&
      (import.meta.env.PROD
        ? import.meta.env.VITE_HARU_SCHEDULE_INTERPRETATION_ENABLED !== "false"
        : import.meta.env.VITE_HARU_SCHEDULE_INTERPRETATION_ENABLED === "true");
    if (extracting) {
      const frame = priorParts
        ? {
            ...prior,
            parts: priorParts,
            kind,
            context,
            expires: prior?.expires ?? Date.now() + 300000,
          }
        : undefined;
      const mentionsPerson = [candidate?.name, h.me?.name].some(
        (name) => name && name.length >= 2 && raw.includes(name),
      );
      const resolved = await extractSchedule(
        raw,
        now,
        frame,
        incoming,
        useModel && !mentionsPerson ? (input) => extractScheduleFields(owner, input) : undefined,
      );
      incoming = resolved.update;
      question = resolved.question;
      if (question) awaiting = resolved.waiting;
      // Also require a tap after partially extracting a turn that needs follow-up.
      interpreted = true;
    } else if (reading) {
      const resolved = await resolveScheduleChoice(
        reading,
        now,
        priorParts?.week,
        useModel && !awaiting && !interpreted
          ? (hint) => chooseScheduleHint(owner, hint)
          : undefined,
      );
      incoming = resolved.parts;
      question = resolved.question;
      if (question) awaiting = reading.axis;
      else interpreted = true;
    }
    if (prior && prior.expires <= Date.now()) throw changed();
  }
  const parts = mergeDates(
    reading ? clearAxis(priorParts ?? {}, reading.axis) : priorParts,
    incoming ?? {},
  );
  const draft: HaruDraft = { kind, parts, context, interpreted, expires: Date.now() + 5 * 60000 };
  const prompt = (text: string, focus?: HaruDraft["focus"]): HaruPlan => {
    draft.focus = focus;
    return { text, draft };
  };
  const preview = (text: string, action: HaruAction): HaruPlan =>
    interpreted
      ? {
          text,
          action: { ...action, buttonOnly: true },
          draft,
        }
      : { text, action, draft };
  if (question || (awaiting && !hasAxis(incoming ?? {}, awaiting))) {
    draft.awaiting = awaiting;
    return prompt(question ?? askAxis(awaiting!), awaiting);
  }
  const name = candidate?.name || "상대";
  if (kind === "pause" || kind === "resume") {
    const paused = kind === "pause";
    if (Boolean(h.me?.paused_at) === paused)
      return { text: paused ? "이미 새 소개를 쉬고 있어요." : "이미 새 소개를 받고 있어요." };
    return preview(
      paused
        ? "직접 다시 시작할 때까지 새 소개를 멈출까요? 지금 잡힌 약속은 그대로예요."
        : "다시 새 소개를 받을까요?",
      {
        kind: "pause",
        fields: { paused },
        label: paused ? "소개 잠시 멈추기" : "소개 다시 받기",
        details: [],
        receipt: paused
          ? "새 소개를 멈췄어요. 다시 받고 싶을 때 말씀해 주세요."
          : "다시 새 소개를 받을 수 있어요.",
      },
    );
  }
  if (kind === "priority") {
    const choice = command.choice;
    if (!choice)
      return {
        text: "첫 만남에서 어떤 시간을 보내고 싶으세요? ‘다음 소개는 산책이 좋은 분’처럼 하나만 알려주세요.",
      };
    return preview("다음 소개에서 이 취향을 먼저 볼까요?", {
      kind: "priority",
      fields: { choice },
      details: [introPriorityLabels[choice], "다른 취향인 사람도 소개될 수 있어요."],
      label: "다음 소개에 반영",
      receipt: "첫 만남 취향을 바꿨어요. 다음 소개부터 반영할게요.",
    });
  }
  if (kind === "second") {
    const active = h.haru_followup;
    if (!active || active.state === "review") {
      return {
        text: "만남 후기에 두 분 모두 다시 만나고 싶다고 남기면 두 번째 약속을 도와드려요. 각자 남긴 답은 비공개예요.",
        link: "appointments",
      };
    }
    const target = active.meetingId;
    const { data, error } = await supabase.rpc("my_second_date", { p_meeting_id: target });
    const next = data as SecondDatePlan | null;
    if (error || !next || next.closed || (prior?.kind === kind && prior.target !== target))
      throw changed();
    const first = await supabase.from("meetings").select("scheduled_at").eq("id", target).single();
    if (first.error || !first.data?.scheduled_at) throw changed();
    const firstAt = formatMeetTime(first.data.scheduled_at);
    const label = firstAt + "에 만난 분과의 두 번째 약속";
    if (next.confirmed) return { text: label + "은 이미 정해졌어요.", link: "appointments" };
    draft.target = target;
    if (parts.issue) return prompt(parts.issue);
    const pending = next.proposedAt && Date.parse(next.proposedAt) > now ? next.proposedAt : null;
    const editing = Boolean(
      parts.week ||
      parts.dates ||
      parts.time ||
      parts.station ||
      /변경|바꾸|바꿔|다른|옮기|옮겨|미루/.test(raw),
    );
    if (!editing && pending && next.place) {
      if (next.mine) return { text: label + "에 이미 답하셨어요. 확정되면 알려드릴게요." };
      return preview("이 일정이 괜찮으세요?", {
        kind: "second_accept",
        fields: { target, revision: next.revision },
        details: ["첫 만남 · " + firstAt, "제안 · " + formatMeetTime(pending), next.place],
        label: "이 일정에 동의하기",
        buttonOnly: true,
        receipt: "내 일정을 확인했어요. 두 분이 모두 동의하면 약속이 확정돼요.",
      });
    }
    if (parts.dates?.length !== 1)
      return prompt("두 번째 약속은 어느 날이 편하세요? 하루만 골라 주세요.", "day");
    if (!parts.time || parts.from)
      return prompt("몇 시에 만날까요? 시간을 하나만 알려주세요.", "time");
    const slot = proposeDates(parts, [], now).slots[0];
    if (!slot) return prompt("지금부터 3시간 이후, 21일 안의 날짜와 시간을 알려주세요.", "day");
    const place = venue(parts);
    if (!place) return prompt("어느 역에서 만날까요? 출구도 함께 알려주셔도 돼요.", "place");
    return preview("이 일정으로 두 번째 약속을 제안할까요?", {
      kind: "second_propose",
      fields: { target, revision: next.revision, at: slot, place },
      details: ["첫 만남 · " + firstAt, "제안 · " + formatMeetTime(slot), place],
      label: "두 번째 약속 제안하기",
      buttonOnly: true,
      receipt: "두 번째 약속을 제안했어요. 상대도 동의하면 알려드릴게요.",
    });
  }
  if (kind === "review") {
    // The first reviewer closes the shared meeting. The other member still
    // owns a private review, even if home has already moved on to waiting.
    const target = h.haru_followup?.state === "review" ? h.haru_followup.meetingId : null;
    const query = supabase
      .from("meetings")
      .select("id,scheduled_at")
      .not("confirmed_at", "is", null)
      .is("cancelled_at", null)
      .lte("scheduled_at", h.as_of);
    const { data: recent, error } = await (target ? query.eq("id", target) : query)
      .order("scheduled_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!recent?.scheduled_at || (prior?.target && prior.target !== recent.id))
      return { text: "후기를 남길 약속을 찾지 못했어요.", link: "appointments" };
    const check = await supabase
      .from("feedbacks")
      .select("id")
      .eq("meeting_id", recent.id)
      .eq("author_id", owner)
      .maybeSingle();
    if (check.error) throw check.error;
    draft.target = recent.id;
    draft.review = { result: command.result, choice: command.choice, fit: command.fit };
    const reviewName =
      m?.id === recent.id && candidate?.name
        ? candidate.name + " 님과의 만남"
        : formatMeetTime(recent.scheduled_at) + " 약속";
    if (check.data)
      return {
        text: "지금 남길 수 있는 만남 후기가 없어요. 지난 약속은 만남 목록에서 볼 수 있어요.",
        link: "appointments",
      };
    if (!command.result)
      return prompt(
        reviewName + "은 어땠나요? 한 번 더 만나고 싶은지, 아직 잘 모르겠는지 알려주세요.",
      );
    const { result, fit } = command;
    const choice = command.choice === "any" ? undefined : command.choice;
    const again = result === "again";
    const details = [
      again
        ? "다시 만나고 싶어요"
        : result === "friend"
          ? "좋았지만 인연은 아니에요"
          : "아직 잘 모르겠어요",
    ];
    if (fit)
      details.push(
        "소개 이유는 " +
          {
            yes: "잘 맞았어요",
            no: "달랐어요",
            partly: "어느 정도 맞았어요",
            unsure: "잘 모르겠어요",
          }[fit],
      );
    if (choice) details.push("다음엔 " + introPriorityLabels[choice]);
    if (again) details.push("두 분 모두 원할 때만 두 번째 약속을 제안해요.");
    return preview(reviewName + "에 다녀오셨군요. 아래 내용만 비공개 후기로 남길까요?", {
      kind: "review",
      fields: { target: recent.id, result, again, choice, fit },
      details,
      label: "비공개 후기 남기기",
      receipt: "후기를 남겼어요. 답변은 상대에게 공개되지 않아요.",
      buttonOnly: true,
    });
  }
  if (kind === "availability") {
    if (parts.issue) return prompt(parts.issue);
    if (/이번\s*주|다음\s*주|내일|오늘|\d+일/.test(raw))
      return {
        text: "이번 한 주의 일정을 매주 반복해서 저장하지 않았어요. 평소 가능한 시간을 알려주실 땐 ‘매주 화목 7시’처럼 말해 주세요.",
      };
    if (!parts.weekdays?.length || !parts.time)
      return prompt(
        "평소 가능한 요일과 가장 이른 시간을 알려주세요. 예를 들어 ‘매주 화목 7시’처럼요.",
      );
    const { weekdays, time } = parts;
    return preview("앞으로 시간이 겹치는 날을 찾을 때 이 기준을 쓸까요?", {
      kind: "availability",
      fields: { weekdays, time },
      details: [
        "매주 " + weekdays.map((d) => WEEKDAY_LABELS[d]).join("·") + "요일 " + time + "부터",
        "기존에 저장한 가능 시간을 바꿔요.",
      ],
      label: "가능 시간 저장",
      receipt: "가능 시간을 저장했어요. 두 분 다 편한 시간이 있으면 먼저 제안할게요.",
    });
  }
  if (state === "meeting_confirmed" && m) {
    if (!["change", "change_yes", "change_no", "meet"].includes(kind))
      return { text: "확정된 약속은 만남 목록에서 확인할 수 있어요.", link: "appointments" };
    const info = await getMeetingChange(m.id);
    const change = info.change?.state === "pending" ? info.change : null;
    if (change) {
      if (change.requestedBy === owner)
        return {
          text: "시간 변경을 요청해 두었어요. 상대가 답하기 전까지는 원래 약속이 유지돼요.",
          link: "appointments",
        };
      const details = [
        formatMeetTime(info.scheduledAt) + " → " + formatMeetTime(change.proposedAt),
      ];
      if (kind !== "change_yes" && kind !== "change_no")
        return prompt(
          name +
            " 님이 " +
            toTime(change.proposedAt) +
            " 바꾸고 싶어 해요. ‘변경 수락’ 또는 ‘변경 거절’로 알려주세요.",
        );
      const accept = kind === "change_yes";
      return preview(accept ? "이 시간으로 바꿀까요?" : "원래 시간을 유지할까요?", {
        kind: "answer_change",
        fields: { target: m.id, changeId: change.id, accept },
        details,
        label: accept ? "변경 수락" : "변경 거절",
        receipt: accept
          ? toTime(change.proposedAt) + " 약속을 바꿨어요."
          : "원래 약속을 유지했어요.",
        buttonOnly: !accept,
      });
    }
    if (kind === "change_yes" || kind === "change_no")
      return { text: "지금 답할 시간 변경 요청이 없어요." };
    if (!info.canRequest)
      return {
        text: "약속이 임박해 시간을 바꾸기 어려워요. 상대에게 직접 알려주세요.",
        link: "appointments",
      };
    if (parts.station || parts.exit)
      return {
        text: "장소는 두 분의 대화에서 정할 수 있어요. 시간만 바꾸려면 새 날짜와 시간을 알려주세요.",
        link: "appointments",
      };
    if (parts.issue) return prompt(parts.issue);
    if (!parts.time || parts.dates?.length !== 1) {
      const missing = parts.dates?.length === 1 ? "time" : "day";
      return prompt(
        name +
          " 님과 " +
          formatMeetTime(info.scheduledAt) +
          "에 만나기로 했어요. " +
          fieldQuestion(missing),
        missing,
      );
    }
    const at = proposeDates(parts, [], now).slots[0];
    if (!at || Date.parse(at) === Date.parse(info.scheduledAt))
      return prompt("지금과 다른 시간으로, 최소 3시간 뒤의 일정을 알려주세요.");
    return preview(name + " 님께 시간 변경을 요청할까요?", {
      kind: "change",
      fields: { target: m.id, at, revision: info.revision, requestId: crypto.randomUUID() },
      details: [
        formatMeetTime(info.scheduledAt) + " → " + formatMeetTime(at),
        "상대가 동의할 때까지 원래 약속이 유지돼요.",
      ],
      label: "변경 요청하기",
      receipt: toTime(at) + " 변경을 요청했어요. 상대가 답할 때까지 원래 약속은 그대로예요.",
    });
  }
  if (kind === "change" || kind === "change_yes" || kind === "change_no")
    return { text: "지금은 변경할 수 있는 확정된 약속이 없어요.", link: "appointments" };
  if (state === "request_received" && !male) {
    const requests = await listMeetingsAwaitingMyPrefs(owner);
    const selected = requests.filter((r) =>
      prior?.target
        ? r.meeting.id === prior.target
        : requests.length === 1 || Boolean(r.candidate.name && raw.includes(r.candidate.name)),
    );
    if (selected.length !== 1)
      return {
        text: "여러 요청이 있어요. 누구와 만날지 이름과 날짜를 함께 알려주세요. 같은 이름이면 요청 목록에서 확인해 주세요.",
        link: "requests",
      };
    const { meeting: offer, candidate: peer, localDeadline } = selected[0];
    if (localDeadline <= Date.now()) throw changed();
    const who = peer.name || "상대";
    draft.target = offer.id;

    if (kind === "skip")
      return preview(who + " 님의 요청을 거절할까요?", {
        kind: "decline",
        fields: { target: offer.id },
        details: ["두 분은 다시 소개되지 않아요. 사용한 만남 티켓은 상대에게 돌아가요."],
        label: "요청 거절하기",
        receipt: "요청을 거절했어요.",
        buttonOnly: true,
      });
    if (parts.issue) return prompt(parts.issue);
    const slots = offer.proposed_slots ?? [];
    const place = offer.proposed_place_name;
    const matches = matchingSlots(parts, slots).filter((v) => Date.parse(v) > now);
    const otherPlace =
      (parts.station && parts.station !== stationIn(place ?? "")) ||
      (parts.exit && !place?.includes(parts.exit + "번 출구"));
    if (
      matches.length === 1 &&
      !otherPlace &&
      place &&
      (!parts.dates || parts.dates.length === 1)
    ) {
      const at = matches[0];
      draft.parts = {
        ...parts,
        dates: [koreanDate(at)],
        time: localTime(at),
        station: stationIn(place),
      };
      return preview(who + " 님이 제안한 이 약속으로 정할까요?", {
        kind: "accept",
        fields: { target: offer.id, at, slot: slots.indexOf(at), place, policy: true },
        details: [formatMeetTime(at), place],
        label: "약속 확정하기",
        receipt: formatMeetTime(at) + ", " + place + "에서 만나요. 이제 서로 대화할 수 있어요.",
      });
    }
    if (matches.length > 1 || (!parts.dates && matches.length === 0 && slots.length > 0)) {
      const options = matches.length ? matches : slots;
      const focus = new Set(options.map(koreanDate)).size === 1 && matches.length ? "time" : "day";
      return prompt(
        who + " 님이 제안한 시간은 " + list(options).join(", ") + "예요. " + askAxis(focus),
        focus,
      );
    }
    if (parts.exit) {
      delete draft.parts.exit;
      return prompt(
        "다른 장소는 역 단위로 제안할 수 있어요. 출구를 빼고 만날 역을 다시 알려주세요.",
      );
    }
    const alternatives = matches.length ? matches : proposeDates(parts, [], now).slots;
    if (!alternatives.length) {
      const missing = nextField(parts, false);
      return missing
        ? prompt(fieldQuestion(missing), missing)
        : prompt("지금부터 3시간 뒤, 3주 이내의 저녁으로 알려주세요.");
    }
    const station = parts.station ?? stationIn(place ?? "");
    if (!station) return prompt("대신 어느 역 근처에서 볼까요?", "place");
    return preview(who + " 님께 다른 조건을 제안할까요?", {
      kind: "counter",
      fields: { target: offer.id, slots: alternatives, station, policy: true },
      details: [
        ...list(alternatives),
        stationLabel(station) + " 근처",
        "상대가 시간을 정하면 확정돼요.",
      ],
      label: "다시 제안하기",
      receipt:
        list(alternatives).join(", ") + ", " + stationLabel(station) + " 근처로 다시 제안했어요.",
    });
  }
  if (state === "schedule_selection" && male && m) {
    const prefs = m.prefs as { dates?: string[]; stations?: string[] } | null;
    if (!prefs?.dates?.length || !prefs.stations?.length || parts.exit || kind === "skip")
      return { text: "상대가 남긴 장소 조건을 먼저 확인해 주세요.", link: "appointments" };
    if (parts.issue) return prompt(parts.issue);
    const matches = matchingSlots(parts, prefs.dates);
    const station = parts.station ?? (prefs.stations.length === 1 ? prefs.stations[0] : undefined);
    if (matches.length === 1 && (!station || !prefs.stations.includes(station)))
      return prompt(
        prefs.stations.map(stationLabel).join("·") + " 중 어느 역이 편하세요?",
        "place",
      );
    if (matches.length !== 1 || !station || !prefs.stations.includes(station))
      return prompt(
        name +
          " 님이 편한 시간은 " +
          list(prefs.dates).join(", ") +
          "예요. " +
          (parts.dates?.length === 1 && matches.length > 1
            ? "몇 시가 편하세요?"
            : "어느 날이 편하세요?"),
        parts.dates?.length === 1 && matches.length > 1 ? "time" : "day",
      );
    const at = matches[0];
    const place = stationLabel(station) + " 근처";
    return preview(name + " 님과 이 약속으로 정할까요?", {
      kind: "confirm",
      fields: { target: m.id, at, place, station, policy: true },
      details: [formatMeetTime(at), place],
      label: "약속 확정하기",
      receipt:
        formatMeetTime(at) + ", " + place + "에서 만나요. 세부 장소는 두 분이 대화로 정해 보세요.",
    });
  }
  if (!["intro_available", "intro_delivered"].includes(state) || !candidate?.id) {
    if (state === "request_waiting" || state === "schedule_waiting")
      return {
        text: "이미 요청을 전달했어요. 상대가 답하기 전까지 다시 보내지 않을게요.",
        link: "appointments",
      };
    if (h.queued_intros > 0)
      return {
        text: "먼저 소개를 열어 상대를 확인해 주세요. 그다음에 제가 일정을 정리할게요.",
        link: "intro",
      };
    return {
      text: "지금은 조율할 소개가 없어요. 평소 가능한 시간은 ‘매주 화목 7시’처럼 알려주세요.",
      link: "availability",
    };
  }
  if (!male) {
    if (kind === "meet" && !/만나|호감|좋아요|소개해/.test(raw))
      return {
        text: "아직 만남 요청 전이에요. 먼저 이분께 호감을 보낼지 알려주세요.",
        link: "intro",
      };
    const like = kind !== "skip";
    return preview(like ? name + " 님께 호감을 보낼까요?" : name + " 님의 소개를 넘길까요?", {
      kind: like ? "like" : "skip",
      fields: { target: candidate.id },
      label: like ? "호감 보내기" : "소개 넘기기",
      details: [like ? "상대가 만남을 요청하면 그때 일정을 정해요." : "다시 소개되지 않아요."],
      receipt: like ? "호감을 보냈어요. 만남 요청이 오면 알려드릴게요." : "이번 소개를 넘겼어요.",
      buttonOnly: !like,
    });
  }
  const open = await getOpenIntro();
  if (!open || open.female_id !== candidate.id || !h.has_open_intro)
    return { text: "프로필을 먼저 열어 상대를 확인해 주세요.", link: "intro" };
  if (kind === "skip")
    return preview(name + " 님의 소개를 넘길까요?", {
      kind: "pass",
      fields: { target: open.id },
      details: ["다시 소개되지 않고 사용한 소개 티켓은 돌아오지 않아요."],
      label: "소개 넘기기",
      receipt: "이번 소개를 넘겼어요.",
      buttonOnly: true,
    });
  if (parts.issue) return prompt(parts.issue);
  if (!parts.dates && parts.week) return prompt(parts.week + "에 편한 요일도 알려주세요.", "day");
  if (interpreted) {
    const missing = nextField(parts);
    if (missing) {
      const when =
        parts.dates?.length === 1
          ? formatMeetTimeParts(parts.dates[0] + "T" + (parts.time ?? "19:00") + ":00+09:00")
          : null;
      const summary = [when?.date, parts.time && when?.time, venue(parts)]
        .filter(Boolean)
        .join(" · ");
      return prompt((summary ? summary + "\n" : "") + fieldQuestion(missing), missing);
    }
  }
  const shared = await suggestedMeetingSlots(open.id);
  const { slots, shared: overlap } = proposeDates(parts, shared, now);
  if (!slots.length && parts.dates?.length && !parts.time)
    return prompt(
      "그날은 몇 시가 편하세요? 저녁 6시 반부터 8시까지, 30분 단위로 알려주세요.",
      "time",
    );
  if (!slots.length && parts.time && !parts.dates?.length)
    return prompt(fieldQuestion("day"), "day");
  if (!slots.length)
    return prompt(
      parts.dates && parts.time
        ? "지금부터 3시간 뒤, 3주 이내의 저녁으로 알려주세요."
        : name + " 님과 언제 만나고 싶으세요? " + otherDate,
    );
  const place = venue(parts);
  if (slots.length === 1 && !parts.from) {
    draft.parts = { ...parts, dates: [koreanDate(slots[0])], time: localTime(slots[0]) };
  }
  if (!place)
    return prompt(
      list(slots).join(", ") +
        (overlap
          ? "에 두 분 다 가능해요. 어느 역이 편하세요?"
          : "에 제안해 볼게요. 어느 역이 편하세요?"),
      "place",
    );
  const { data: paid, error } = await supabase.rpc("public_payment_mode");
  if (error || typeof paid !== "boolean") throw changed();
  if (paid && h.ticket_summary.meeting_available < 1)
    return { text: "만남 티켓이 필요해요. 결제는 직접 확인한 뒤 진행해 주세요.", link: "meeting" };
  return preview(
    overlap
      ? "함께 가능한 시간이에요. " + name + " 님께 제안할까요?"
      : name + " 님께 이렇게 제안할까요?",
    {
      kind: "request",
      fields: { target: open.id, slots, place, paid, policy: true },
      details: [
        ...list(slots),
        place,
        paid ? "보유한 만남 티켓 1장 사용" : "베타 무료 · 유료 티켓 차감 없음",
      ],
      label: paid ? "티켓 1장 사용해 요청" : "만남 요청 보내기",
      receipt:
        name +
        " 님께 " +
        list(slots).join(", ") +
        ", " +
        place +
        "로 제안했어요. 답이 오면 알려드릴게요.",
      buttonOnly: paid,
    },
  );
}

export async function executeHaru(owner: string, plan: HaruPlan) {
  const { action, draft } = plan;
  if (!action || !draft || draft.expires <= Date.now()) throw changed();
  const state = await freshHome(owner);
  if (draft.expires <= Date.now() || contextKey(state) !== draft.context) throw changed();
  return assistantRpc<void>("haru_coordinate", {
    p_owner: owner,
    p_action: action.kind,
    p_fields: action.fields,
  });
}
