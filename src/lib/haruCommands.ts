import { normalizeSchedule, scheduleChoice, type ScheduleChoice } from "./haruLanguage";
import { type IntroPriority } from "./api";
import { type DateParts, readDates, stationIn } from "./haruDates";

export type CommandKind =
  | "meet"
  | "second"
  | "skip"
  | "availability"
  | "change"
  | "change_yes"
  | "change_no"
  | "pause"
  | "resume"
  | "priority"
  | "review"
  | "profile"
  | "stop"
  | "approve"
  | "interpret"
  | "extract"
  | "clarify";
export type ActionKind =
  | "request"
  | "accept"
  | "counter"
  | "second_propose"
  | "second_accept"
  | "confirm"
  | "change"
  | "answer_change"
  | "availability"
  | "like"
  | "skip"
  | "pass"
  | "decline"
  | "pause"
  | "priority"
  | "review";
export type HaruCommand = {
  kind: CommandKind;
  reading?: ScheduleChoice;
  parts?: DateParts;
  choice?: IntroPriority;
  result?: "friend" | "again" | "undecided";
  fit?: "yes" | "no" | "partly" | "unsure";
};
export type HaruDraft = {
  kind: CommandKind;
  parts: DateParts;
  context: string;
  target?: string;
  interpreted?: boolean;
  awaiting?: "day" | "time" | "place";
  focus?: "day" | "time" | "place";
  review?: Pick<HaruCommand, "result" | "choice" | "fit">;
  expires: number;
};
export type HaruAction = {
  kind: ActionKind;
  fields: Record<string, unknown>;
  label: string;
  receipt: string;
  details: string[];
  buttonOnly?: boolean;
};
export type HaruPlan = {
  text: string;
  draft?: HaruDraft;
  action?: HaruAction;
  link?:
    | "intro"
    | "requests"
    | "meeting"
    | "appointments"
    | "availability"
    | "settings"
    | "revise"
    | "edit"
    | "support";
};

export function firstDateChoice(t: string): IntroPriority | undefined {
  if (/안좋|싫|말고|별로|피하|제외|빼고|원하지않/.test(t)) return undefined;
  const choices: IntroPriority[] = [];
  if (/산책|걷기|걸으/.test(t)) choices.push("walk");
  if (/커피|카페/.test(t)) choices.push("coffee");
  if (/저녁식사|식사|밥/.test(t)) choices.push("meal");
  if (/활동|체험|전시/.test(t)) choices.push("activity");
  if (/들어주|들어주는|경청/.test(t)) choices.push("listen");
  if (/천천히|서두르지/.test(t)) choices.push("slow");
  if (/일상/.test(t)) choices.push("daily");
  if (/깊은대화|깊이|깊게대화/.test(t)) choices.push("depth");
  if (/가리지않|뭐든|상관없/.test(t)) choices.push("any");
  return choices.length === 1 ? choices[0] : undefined;
}

// Intentionally conservative. A question, quoted instruction or negative never grants approval.
export function haruCommand(
  raw: string,
  now: number,
  active?: HaruDraft,
  afterDate = false,
): HaruCommand | null {
  raw = normalizeSchedule(raw);
  const normalized = raw
    .normalize("NFKC")
    .replace(/\s/g, "")
    .replace(/[.!~]+$/g, "");
  if (!normalized) return null;
  // A time suggestion can start a draft. A question can never confirm one.
  const t =
    /(?:어때[요용]?|어떨까[요용]?|괜찮을까[요용]?|가능(?:할까[요용]?|하세[용요])|ᄀ+)[?？]*$/.test(
      normalized,
    ) && /요일|주|내일|모레|시|역|평일|\d일|\d:\d/.test(normalized)
      ? normalized.replace(
          /(?:어때[요용]?|어떨까[요용]?|괜찮을까[요용]?|가능(?:할까[요용]?|하세[용요])|ᄀ+)[?？]*$/,
          "어때",
        )
      : normalized;
  if (/\d(?:[- .]?\d){7,}|@|https?:|주소|계좌|인증번호/.test(raw))
    return active || /요일|내일|약속|\d시/.test(t) ? { kind: "clarify" } : null;
  if (
    (active || /요일|내일|모레|약속|\d시|역/.test(t)) &&
    /아마|아직확실|확실하진|일단보류|봐서|좀그래|안돼|안되|안됐|안됨|안될|안대요|안가|안좋|안맞을|아닌거|못가|불가능|잡지말|하지말|보내지말|잠깐만|될지도|예시|가정하|만약|일수도|연락해줘|전해줘|건아니|모르겠는데|확정말|예약말|애매해서모르/.test(
      t,
    )
  )
    return { kind: "clarify" };
  if (
    /요일|내일|모레|약속|\d시|역/.test(t) &&
    /무슨옷|입을까|옷입|무슨얘기|대화주제|어떤얘기|어떤말|어떻게해|데이트룩/.test(t)
  )
    return null;
  if (/못만났|안만났|만나지못|만나지않|만나기전|못봤|잠수탔/.test(t)) return null;
  if (
    /신고|차단|노쇼|무서워|연락처|전화번호|카톡|취소수수료|환불|술에취|사기|괴롭|성희롱|폭력/.test(
      t,
    )
  )
    return null;
  if (
    active &&
    /^(취소|취소할게|취소할래|취소해줘|아니|아니야|그만|됐어|그만해|보내지마|하지마|그냥둘게|다시할게)$/.test(
      t,
    )
  )
    return { kind: "stop" };
  if (
    active &&
    /^(응|응좋아|네|좋아|좋아요|그렇게해줘|그대로해줘|확인|보내줘|그대로보내줘|확정해줘|응보내줘|응확정해줘)$/.test(
      t,
    )
  )
    return { kind: "approve" };
  if (
    /[?？]$|어떻게|얼마|무슨뜻|뭐야|될까|해도돼|하는법|괜찮을까|무슨말|해야할까|하고싶지않|안하고싶|하지마|보내지마|예약해|거절당|거절했|기분|느낌|예를들|라고했|말했|[“”"‘’]/.test(
      t,
    )
  )
    return active ? { kind: "clarify" } : null;
  if (
    /안보내|보내기싫|넘기지마|거절하지|안넘|안쉬|안바꿔|바꾸지마|잡지마|승인하지|확정하지|쉬지않|쉬지마|하지않|하지말|안할래/.test(
      t,
    )
  )
    return { kind: "clarify" };
  if (/^(다음에는?|앞으로|이상형).*(사람|분)(을|를)?만나고싶/.test(t) && !firstDateChoice(t))
    return null;
  if (/(?:소개글|프로필).*(수정해|바꿔|추가해|다듬어|반영해|넣어|고쳐)/.test(t))
    return { kind: "profile" };
  if (
    /(?:소개|매칭).*(잠시쉬|쉬고싶|쉬자|쉴래|멈춰|중지해|일시정지|꺼줘)|^이번달은?좀?쉬고싶/.test(t)
  )
    return { kind: "pause" };
  if (/(?:소개|매칭).*(다시받|다시시작|재개|켜줘)/.test(t)) return { kind: "resume" };
  if (/변경.*(?:거절|거부)|원래시간으로할/.test(t)) return { kind: "change_no" };
  if (/변경.*(?:수락|동의)|바뀐시간.*(?:좋아|할게)/.test(t)) return { kind: "change_yes" };
  if (
    /(?:두번째|2번째)(?:약속|만남|데이트)/.test(t) &&
    !/다시만나고싶|또만나고싶|하고싶지|거절|보류|취소|안할|싫어|못만나/.test(t)
  ) {
    return { kind: "second", parts: readDates(raw, now) };
  }
  const review =
    afterDate ||
    active?.kind === "review" ||
    /만남후기|후기남|인연은아니|또만나고싶|한번더만나고싶|다시만나고싶|두번째약속|소개이유.*(?:맞았|맞지않|달랐|안맞)|다시안만나/.test(
      t,
    );
  if (
    review &&
    /다시만나|다시안만나|한번더|또만나|인연은아니|잘모르겠|다음엔|후기|만나봤|두번째약속|소개이유/.test(
      t,
    )
  ) {
    const result = /싶지(?:는|도)?않|안만나|인연은아니|다시만나긴어려/.test(t)
      ? "friend"
      : /잘모르겠|고민중/.test(t)
        ? "undecided"
        : /(또|다시|한번더)만나(?:고싶|볼래|고파)|두번째약속잡/.test(t)
          ? "again"
          : undefined;
    const fit = /소개이유.*(?:달랐|안맞|맞지않)/.test(t)
      ? "no"
      : /소개이유.*(?:어느정도|반쯤)/.test(t)
        ? "partly"
        : /소개이유.*맞/.test(t)
          ? "yes"
          : undefined;
    const next = t.split(/다음엔|다음에는|다음소개/).at(1);
    return {
      kind: "review",
      result: result ?? active?.review?.result,
      fit: fit ?? active?.review?.fit,
      choice: next ? firstDateChoice(next) : active?.review?.choice,
    };
  }
  if (
    /(?:다음소개|다음엔|첫만남|첫데이트|소개취향|이상형).*(커피|카페|걷기|산책|식사|체험|활동|가리지않|전시|밥|들어주|경청|천천히|서두르지|일상|깊은대화|깊이|깊게대화)/.test(
      t,
    )
  ) {
    return {
      kind: "priority",
      choice:
        /안좋|싫|말고|않|별로/.test(t) && !/가리지않/.test(t) ? undefined : firstDateChoice(t),
    };
  }
  if (
    /소개넘겨|소개건너|이사람넘겨|패스해|호감안보낼|만남요청거절|이번요청거절|이분은?넘|소개거절/.test(
      t,
    )
  )
    return { kind: "skip" };
  const reading = scheduleChoice(raw);
  if (reading === "ask") return { kind: "clarify" };
  if (reading) return { kind: "interpret", reading };
  if (/^(?:매주|평소)/.test(t) && !/(?:요일|가능|등록|시부터|\d시|평일|[월화수목금]{2,})/.test(t))
    return null;
  const calendar =
    /(?:매주|평소.*(?:가능|요일|시부터|평일)|만남가능시간|가능요일|가능시간(?:을|저장|등록)|가능한시간(?:저장|등록|설정))/.test(
      t,
    );
  const date =
    /[월화수목금토일]요일|이번주|다음주|내일|모레|오늘저녁|\d시|\d{1,2}:\d\d|\d+일|평일|[월화수목금]{2,}|여섯시|일곱시|여덟시/.test(
      t,
    );
  const change =
    /약속.*(?:바꿔|옮겨|변경|미뤄|다시잡)|시간변경|일정변경|야근이?생|변경요청|미루고싶/.test(t);
  const meet =
    /만나(?:고싶|보고싶|볼래|볼게|고싶어|자)|호감(?:을)?(?:보내|표시|전해)|좋아요(?:를)?(?:보내|눌러)|약속(?:을)?(?:잡|정리|잡아|조율|확정)|만남요청|시간조율|일정(?:을)?(?:잡|조율)|제안.*수락|둘다(?:되는|가능)|둘이다되는|겹치는시간/.test(
      t,
    );
  if (
    !calendar &&
    !change &&
    !/^(?:이번주|다음주|담주)$/.test(t) &&
    !(stationIn(raw) && /역(?:근처|이|에서|은|으로|이랑|쪽|[0-9]|$)|근처|편해|좋아|어때/.test(t)) &&
    !meet &&
    !/^(?:(?:다음|이번|담)주)?(?:오늘|내일|모레|[월화수목금토일]요일|[월화수목금]{2,}|(?:\d+월)?\d+일)(?:(?:오후|저녁)?\d{1,2}(?:시(?:반|\d+분)?|:\d\d))?$/.test(
      t,
    ) &&
    !(
      date &&
      /가능|어때|좋아|좋겠|이후|돼요|쯤|나을|괜찮|보자|로해|편해|편하|잡아|말고|원해|할래|해줘|저녁|에서|역|로하자|확정|빼고|제외|시부터/.test(
        t,
      )
    ) &&
    !(
      active &&
      (date || stationIn(raw) || /번출구|제안|수락|거절|확정|좋아|가능|편해|시간|날짜/.test(t))
    )
  )
    return null;
  if (
    /취소|안만나|만나기싫|보내지|싫어|그만|미안|어렵|못만나|힘들|아니야|안할|변경말|안될|안될것|안된|안돼요?$/.test(
      t,
    )
  )
    return { kind: "clarify" };
  return {
    kind: calendar
      ? "availability"
      : change
        ? "change"
        : active && ["change", "meet", "availability", "second"].includes(active.kind)
          ? active.kind
          : "meet",
    parts: readDates(
      active?.parts.week &&
        !/(?:다음|이번|담)\s*주|오늘|내일|모레|\d+일/.test(raw) &&
        /[월화수목금]요일|평일|[월화수목금]{2,}/.test(t)
        ? active.parts.week + " " + raw
        : raw,
      now,
    ),
  };
}
