import { beforeDateCue } from "../src/lib/haruBeforeDate";
import { notificationCopy } from "../supabase/functions/_shared/notification-copy";
import assert from "node:assert/strict";
import { haruCommand, type HaruDraft } from "../src/lib/haruCommands";
import {
  stationLabel,
  matchingSlots,
  mergeDates,
  proposeDates,
  readDates,
  koreanDate,
} from "../src/lib/haruDates";

// Wednesday in Seoul. No dependency on the local machine's clock or calendar.
const now = Date.parse("2026-12-16T18:00:00+09:00");
const soon = new Date(now + 7200000).toISOString();
assert.equal(beforeDateCue(soon, now - 1, {}, {}), null);
assert.equal(beforeDateCue(soon, now + 7200000, {}, {}), null);
assert.ok(
  beforeDateCue(soon, now, { topics: ["음악"] }, { topics: ["여행", "음악"] })?.includes("노래"),
);
assert.ok(!beforeDateCue(soon, now, {}, { topics: ["비밀자료"] })?.includes("비밀자료"));
assert.equal(
  notificationCopy("haru_before_date", { counterpart: "비공개", meetingId: "abc" }).path,
  "/chat/abc",
);
assert.ok(
  !JSON.stringify(notificationCopy("haru_before_date", { counterpart: "비공개" })).includes(
    "비공개",
  ),
);
assert.equal(haruCommand("다음 소개는 천천히 알아가는 사람이 좋아", now)?.choice, "slow");
assert.equal(haruCommand("다음 소개는 깊은 대화가 좋겠어", now)?.choice, "depth");
const read = (s: string) => readDates(s, now);
const draft: HaruDraft = { kind: "meet", parts: {}, context: "synthetic", expires: now + 300000 };
const say = (s: string) => haruCommand(s, now, draft);
assert.equal(haruCommand("두 번째 약속 잡아줘", now)?.kind, "second");
assert.equal(haruCommand("두 번째 약속은 다음 주 목요일 7시 강남역", now)?.parts?.station, "강남");
assert.equal(haruCommand("신논현역에서", now, { ...draft, kind: "second" })?.kind, "second");
assert.notEqual(haruCommand("두 번째 약속 잡지 마", now)?.kind, "second");
assert.equal(haruCommand("한 번 더 만나고 싶어", now)?.kind, "review");
assert.equal(stationLabel(read("서울역에서").station!), "서울역");
assert.equal(haruCommand("금요일 일곱 시는 어때?", now)?.parts?.time, "19:00");
assert.equal(haruCommand("다음 주 화요일 저녁 여덟 시 강남역은 어떨까?", now)?.kind, "meet");
assert.equal(haruCommand("강남역 근처가 좋아", now)?.parts?.station, "강남");
assert.equal(haruCommand("못 만났는데 한번 더 만나고 싶어", now), null);
assert.notEqual(say("다시 만나고 싶지는 않아")?.result, "again");
const first = read("이번 주 수요일 빼고 평일 저녁은 다 괜찮아");
assert.deepEqual(first.dates, ["2026-12-17", "2026-12-18"]);
const second = mergeDates(first, read("강남역 근처가 좋아"));
assert.equal(second.station, "강남");
assert.deepEqual(second.dates, first.dates);
assert.equal(read("금요일 좋아. 근데 강남보다는 신논현이 편한데").station, "신논현");
assert.equal(mergeDates(read("강남역 2번 출구"), read("신논현역")).exit, undefined);
assert.equal(read("내일 저녁 6시 반").time, "18:30");
assert.equal(read("내일 7시 30분").time, "19:30");
assert.equal(read("다음 주 화목 저녁 7시").time, "19:00");
assert.deepEqual(read("다음 주 화목").dates, ["2026-12-22", "2026-12-24"]);
assert.equal(read("매주 목금 7시부터").from, true);
assert.deepEqual(
  readDates("매주 평일 7시부터", Date.parse("2026-12-19T01:00:00+09:00")).weekdays,
  [1, 2, 3, 4, 5],
);
assert.deepEqual(readDates("1월 1일 7시", Date.parse("2026-12-31T23:50:00+09:00")).dates, [
  "2027-01-01",
]);
assert.deepEqual(
  haruCommand("목요일 7시", now, { ...draft, parts: read("다음 주") })?.parts?.dates,
  ["2026-12-24"],
);
assert.equal(mergeDates(first, read("다음 주")).dates, undefined);
for (const s of [
  "12월 32일",
  "12월 18일 목요일",
  "오늘 오전 7시",
  "내일 9시",
  "토요일",
  "내일 7시랑 8시",
  "내일 7시까지",
  "다음 주랑 이번 주",
  "강남역 또는 신논현역",
  "없는곳역 근처",
  "강남역 말고",
])
  assert.ok(read(s).issue, s);
const shared = [
  "2026-12-17T19:00:00+09:00",
  "2026-12-17T20:00:00+09:00",
  "2026-12-18T19:00:00+09:00",
];
const overlap = proposeDates(second, shared, now);
assert.ok(overlap.shared);
assert.deepEqual(overlap.slots.map(koreanDate), first.dates);
assert.deepEqual(matchingSlots(read("금요일 7시"), shared), [shared[2]]);
assert.deepEqual(matchingSlots(read("다음 주"), shared), []);
assert.deepEqual(proposeDates(read("오늘 저녁 7시"), [], now).slots, []);
assert.deepEqual(proposeDates(read("목요일 7시 반"), shared, now), {
  slots: ["2026-12-17T10:30:00.000Z"],
  shared: false,
});
assert.equal(haruCommand("응 좋아", now), null);
assert.equal(say("응 좋아!")?.kind, "approve");
assert.equal(say("보내지 마")?.kind, "stop");
for (const s of [
  "응 좋아?",
  "그냥 보내지 마",
  "'좋아'라고 했어",
  "상대가 좋다고 했어",
  "어떻게 거절하지",
  "호감 보내지 마",
  "신고하고 싶어",
  "취소하면 환불돼?",
  "연락처 알려 줘",
  "바로 확정하지 마",
])
  assert.notEqual(say(s)?.kind, "approve", s);
assert.equal(haruCommand("다음에는 술 안 마시는 사람을 만나고 싶어", now), null);
assert.equal(say("내 프로필 한 줄 바꿔줘")?.kind, "profile");
assert.equal(say("매주 목금 저녁 7시부터 가능해")?.kind, "availability");
assert.equal(say("갑자기 야근이 생겼어")?.kind, "change");
assert.equal(say("변경 요청 수락할게")?.kind, "change_yes");
assert.equal(say("변경 요청 거절")?.kind, "change_no");
assert.equal(say("소개 잠시 쉬고 싶어")?.kind, "pause");
assert.equal(say("소개 다시 받을래")?.kind, "resume");
assert.equal(say("다음 소개는 산책 좋아하는 사람이 좋아")?.choice, "walk");
assert.deepEqual(say("소개 이유가 잘 맞았어. 또 만나고 싶어. 다음엔 산책이 좋아"), {
  kind: "review",
  result: "again",
  fit: "yes",
  choice: "walk",
});
assert.equal(say("좋았지만 인연은 아니었어. 다음엔 커피가 좋아")?.result, "friend");
assert.equal(say("소개 이유가 맞지 않았어. 다음엔 커피는 싫어")?.fit, "no");
assert.equal(say("소개 이유가 맞지 않았어. 다음엔 커피는 싫어")?.choice, undefined);
assert.equal(
  haruCommand("다음엔 전시가 좋아", now, { ...draft, kind: "review", review: { result: "again" } })
    ?.result,
  "again",
);
console.log(
  "Haru chat coordination PASS · KST, proposals, private reviews, confirmation and cancellation",
);
