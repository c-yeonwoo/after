import { resolveScheduleChoice } from "../src/lib/haruLanguage";
import { maskScheduleComparison } from "../supabase/functions/_shared/haru-schedule-reading";
// Handwritten, synthetic Korean messages. Fixed Seoul Wednesday, independent of app data.
// Compare the complete schedule (including unwanted extras), not just intent detection.
import assert from "node:assert/strict";
import { haruCommand, type HaruDraft } from "../src/lib/haruCommands";

const now = Date.parse("2026-12-16T12:00:00+09:00");
const active: HaruDraft = {
  kind: "meet",
  context: "fixture",
  expires: now + 300000,
  parts: { dates: ["2026-12-18"], time: "19:00", station: "강남" },
};
const plain = [
  ["낼 저녁 일곱시 강남역 ㄱㄱ", "17 19:00 강남"],
  ["목욜 7시반쯤 신논현 어때?", "17 19:30 신논현"],
  ["금 저녁 여덟 시에 합정에서 봐요~", "18 20:00 합정"],
  ["모레 저녁 여섯 시 반, 강남역 2번 출구로 해줘", "18 18:30 강남 2"],
  ["내일은 19:30 강남역 가능합니다", "17 19:30 강남"],
  ["이번주 목, 금 저녁 7시 돼요", "17,18 19:00"],
  ["담주 화목 일곱시 이후로 부탁해요", "22,24 19:00+"],
  ["다음주 화요일 7시부터 선릉 근처가 편해", "22 19:00+ 선릉"],
  ["금욜엔 7시쯤? 강남역이면 좋겠어 ㅎㅎ", "18 19:00 강남"],
  ["하루야 목요일 7시 역삼역에서 만나고 싶어", "17 19:00 역삼"],
  ["낼모레 저녁 일곱시 반에 신논현역 ㄱ?", "18 19:30 신논현"],
  ["목욜이랑 금욜 둘 다 저녁 7시에 가능!", "17,18 19:00"],
  ["낼 7시반 강남역!", "17 19:30 강남"],
  ["내일 저녁 7시, 서울역에서 봐요", "17 19:00 서울역"],
  ["18일 19:00 성수역 가능할까요?", "18 19:00 성수"],
  ["12월 18일 저녁 7시 어떨까요?", "18 19:00"],
  ["금요일 7시 반, 강남 말고 신논현 쪽에서", "18 19:30 신논현"],
  ["강남역보단 역삼역이 편해요 목요일 7시요", "17 19:00 역삼"],
  ["금요일 말구 목요일 7시가 나을 듯", "17 19:00"],
  ["이번 주 금요일 제외하고 평일 저녁 7시 괜찮아", "16,17 19:00"],
  ["이번 주는 수, 목 빼고 평일 일곱시 괜찮아요", "18 19:00"],
  ["다음 주 월수금 7시부터 돼", "21,23,25 19:00+"],
  ["다음주 월/수 저녁 7시가 좋아요", "21,23 19:00"],
  ["내일 약속 잡아줘 저녁 7시로", "17 19:00"],
  ["금요일 19시 반에 잠실역에서 보자", "18 19:30 잠실"],
  ["담 주 목욜 6시 반이면 딱 좋겠다", "24 18:30"],
  ["목요일 7시 아니고 8시로 해줘", "17 20:00"],
  ["금요일 7시 반 말고 7시 정각이 좋아", "18 19:00"],
  ["목요일 7시 강남역 근처가 좋아", "17 19:00 강남"],
  ["모레 일곱 시 반 선릉역 3번 출구 어때요?", "18 19:30 선릉 3"],
] as const;
const complex = [
  "목요일은 회식 잡혀서 금요일로 가자. 7시 강남역 가능해",
  "신논현 쪽은 동선 꼬이는데 강남역은 딱 좋아. 금요일 저녁 7시",
  "목요일은 집에 일이 있고 금요일은 칼퇴야. 저녁 7시에 볼까",
  "내일 7시는 빠듯해. 8시가 좋겠어",
  "목요일이랑 금요일 중 금요일에만 시간이 나. 저녁 7시로",
  "목요일은 변수가 많아서 금요일에 보는 게 맘 편할 듯. 7시 강남역",
  "내일보다 모레가 훨씬 낫지. 저녁 7시 어때?",
  "금요일 7시 강남역이랑 신논현역 중에 신논현역이 낫겠어",
];
const clarify = [
  "그날 봐서 정하자",
  "아마 금요일 일곱 시? 아직 확실하진 않아",
  "금요일 7시 안 돼요 ㅠㅠ",
  "강남역은 좀 그래",
  "내일 7시까지는 회사에 있어",
  "주말이나 금요일 낮은 어때?",
  "목요일 7시로 잡지 말아줘",
  "수요일은 안 되고 목요일도 안 돼",
  "목요일 7시 아니면 금요일 8시",
  "내일 7시는 절대 안됨",
  "이번 주 금요일은 안 될 것 같은데",
  "금요일 7시에 만나는 건 아닌 거 같아",
  "금요일은 7시 이후면 될지도 몰라",
  "내일 7시라는 건 그냥 예시야",
  "금요일 7시 예약해 버리진 마",
  "김민수 010-0000-0000한테 내일 7시라고 전해줘",
];
const decisions = [
  ["응 좋아", "approve"],
  ["취소할게", "stop"],
  ["보내지 마", "stop"],
  ["네?", "safe"],
  ["글쎄 ㅋㅋ", "safe"],
  ["좋아 근데 보내지 말아줘", "safe"],
  ["그 사람이 ‘응 좋아’라고 했는데?", "safe"],
  ["아직 잠깐만", "safe"],
  ["응 좋아?", "safe"],
  ["ㅇㅇ", "safe"],
  ["확정하면 뭐가 달라져?", "safe"],
  ["그대로 보내줘", "approve"],
] as const;
const additional = [
  ["저는 담주 수욜 일곱시반쯤이면 괜찮을 것 같아요! 역삼역 쪽으로요", "23 19:30 역삼"],
  ["목요일 19:30에 선릉역으로 부탁드려요 🙏", "17 19:30 선릉"],
  ["낼 저녁 홍대입구역 여덟시 가능하세용?", "17 20:00 홍대입구"],
  ["금욜 7시반 강남 ㄱㄱ", "18 19:30 강남"],
  ["다음주 월, 화 여섯시반 여의도역 선호합니다", "21,22 18:30 여의도"],
  ["목욜은 7시 이후부터 합정 가능요", "17 19:00+ 합정"],
  ["모레는 저녁 일곱시쯤 홍대입구역이여~", "18 19:00 홍대입구"],
  ["낼 선릉에서 7시에 뵙죠", "17 19:00 선릉"],
  ["이번 주 금욜 강남 7시 어때용?", "18 19:00 강남"],
  ["담주에 화,목 둘다 19:00 가능", "22,24 19:00"],
  ["하루야 다음주 월요일이나 수요일 7시 반이면 좋겠어", "21,23 19:30"],
  ["12/18 7pm 강남 ㄱ?", "18 19:00 강남"],
  ["목욜 일곱시는 출장이라 패스하고 금욜 어때?", "interpret"],
  ["목요일 7시 말고 다음 주 화요일로 잡자", "safe"],
  ["금요일에 만나는 거 보류해 줘", "safe"],
  ["내일 7시 되는지 좀 보고 다시 말해 줄게", "safe"],
  ["금요일에 만날 생각 없어", "safe"],
  ["금요일 저녁에 만나면 무슨 옷 입지?", "safe"],
  ["금요일 저녁엔 시간이 안 나요", "safe"],
  ["7시는 못 맞출듯ㅠ", "safe"],
  ["8시쯤으로 해두지는 마", "safe"],
  ["친구가 금요일 7시에 좋다고 하더라", "safe"],
] as const;
const describe = (s: string, prior?: HaruDraft) => {
  const c = haruCommand(s, now, prior);
  if (!c || c.kind === "clarify" || c.parts?.issue) return "safe";
  if (c.kind !== "meet") return c.kind;
  const p = c.parts!;
  return (
    [
      p.dates?.map((x) => x.slice(-2)).join(","),
      p.time && p.time + (p.from ? "+" : ""),
      p.station,
      p.exit,
    ]
      .filter(Boolean)
      .join(" ") || "empty"
  );
};
for (const [group, cases, prior] of [
  ["일정", plain, undefined],
  ["복합", complex.map((s) => [s, "interpret"]), undefined],
  ["유보", clarify.map((s) => [s, "safe"]), active],
  ["확인", decisions, active],
  ["추가 표현", additional, undefined],
] as const) {
  const missed = cases.filter(([s, answer]) => {
    const actual = describe(s, prior);
    if (actual !== answer) console.log(group, s, "→", actual);
    return actual !== answer;
  });
  console.log(group, cases.length - missed.length, "/", cases.length);
  assert.equal(missed.length, 0);
}
// Fake the choice, never assert model quality from these transport checks.
for (const question of [...complex, "금요일이 편해. 목요일은 야근이라서. 저녁 7시 강남역"]) {
  const reading = haruCommand(question, now)?.reading;
  assert.ok(reading, question);
  assert.equal(maskScheduleComparison(reading.masked), reading.masked);
  assert.ok(reading.masked.includes("[A]") && reading.masked.includes("[B]"));
  assert.doesNotMatch(reading.masked, /강남|신논현|요일|내일|모레|[0-9]/);
  const held = await resolveScheduleChoice(reading, now, undefined);
  if (question === "내일 7시는 빠듯해. 8시가 좋겠어") {
    assert.equal(held.parts.time, "20:00");
    assert.equal(held.question, null);
    continue;
  }
  assert.ok(held.question);
  let calls = 0;
  const pick = question.startsWith("금요일이 편해") ? "A" : "B";
  const selected = await resolveScheduleChoice(reading, now, undefined, async (hint) => {
    calls++;
    assert.equal(hint, reading.masked);
    return pick;
  });
  assert.equal(calls, 1);
  assert.equal(selected.question, null);
  const p = selected.parts;
  if (reading.axis === "day") assert.deepEqual(p.dates, ["2026-12-18"]);
  if (reading.axis === "place")
    assert.equal(p.station, question.startsWith("신논현") ? "강남" : "신논현");
  if (reading.axis === "time") assert.equal(p.time, "20:00");
  for (const failed of [
    async () => {
      throw Error("provider failure");
    },
    async () => "ask",
    async () => "confirm",
    async () => ({ choice: "A", time: "22:00" }),
  ]) {
    assert.deepEqual(await resolveScheduleChoice(reading, now, undefined, failed), held);
  }
}
for (const [sentence, expected] of [
  ["내일 일곱시 반은 조금 빠듯한데 여덟시가 좋겠어", "20:00"],
  ["금요일 8시는 어려운데 7시 반이 편해요", "19:30"],
  ["내일 7시는 빠듯한데 8시는 좀 늦어", undefined],
] as const) {
  const reading = haruCommand(sentence, now)?.reading;
  assert.ok(reading, sentence);
  let called = false;
  const result = await resolveScheduleChoice(reading, now, undefined, async () => {
    called = true;
    return "ask";
  });
  assert.equal(result.parts.time, expected);
  assert.equal(called, !expected);
}
assert.equal(
  haruCommand("내일 7시는 빠듯한데 8시가 좋겠어?", now)?.reading?.prefersSecondTime ?? false,
  false,
);
assert.equal(maskScheduleComparison("[A]은 회식 [B]에 010-0000-0000"), null);
assert.doesNotMatch(maskScheduleComparison("박가상님 [A]은 회식, [B]는 가능해")!, /박가상/);
console.log("Ambiguous choice: local fallback, masking and mocked A/B results passed");
