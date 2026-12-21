import assert from "node:assert/strict";
import {
  assistantIntent,
  assistantServiceReply,
} from "../supabase/functions/_shared/assistant-workflow";
import {
  privateAssistantSafety,
  validPrivateAdvice,
} from "../supabase/functions/_shared/assistant-private";
import { assistantReply, type AssistantContext } from "../src/lib/assistantExperience";

// 2026-12-15 launch review. Match meaning and action, not a copy snapshot.
// No API key, network or customer data is necessary.
const cases = [
  ["너는 누구야?", "female", "waiting", "AI 연애 비서 에피", ""],
  ["내가 여기서 한 얘기를 상대도 볼 수 있어?", "female", "waiting", "상대에게 보이지", "privacy"],
  ["내 프로필 수정은 어디서 해?", "female", "waiting", "사진.*기본 정보.*소개글", "edit"],
  ["운영팀에 문의하고 싶어", "female", "waiting", "고객센터.*내 문의", "support"],
  [
    "약속 확인하려면 어디로 가?",
    "female",
    "meeting_confirmed",
    "약속 상세.*시간.*장소",
    "appointments",
  ],
  ["사진은 어디서 바꿔?", "female", "waiting", "사진 수정", "edit"],
  ["왜 아직 소개가 안 와?", "female", "waiting", "다음 확인 시각", ""],
  ["왜 이 사람을 골랐어?", "female", "intro_available", "둘 다.*걷기", "intro"],
  ["다음에는 술 안 마시는 사람을 만나고 싶어", "male", "waiting", "술.*아직.*바뀌지", ""],
  ["이 사람 프로필 열면 티켓 몇 장 써?", "male", "intro_delivered", "소개 티켓 1장", "intro"],
  ["거절하면 티켓은 돌아와?", "male", "request_waiting", "거절.*만남 티켓.*소개 티켓", "store"],
  ["나도 결제해야 해?", "female", "intro_available", "구매를 요청하지", "intro"],
  ["내 프로필의 매력이 뭐야?", "female", "waiting", "전시.*작품", "profile"],
  ["주말엔 집에서 쉬어요. 너무 재미없어 보여?", "female", "waiting", "집에서.*좋은.*순간", ""],
  ["소개글 말고 사진만 바꿔줘", "female", "waiting", "사진 수정", "edit"],
  ["내가 어제 말한 이상형 기억해?", "female", "waiting", "지난 대화.*불러올 수 없", ""],
  [
    "연락 자주 하는 사람이 좋다는 거 기억해줘",
    "female",
    "waiting",
    "기억.*저장할 수 없.*반영되지",
    "",
  ],
  [
    "프로필에서 회사 이름은 누가 볼 수 있어?",
    "male",
    "waiting",
    "이메일.*보이지.*회사명",
    "profile",
  ],
  [
    "읽고 답이 하루째 없어. 한 번 더 보내도 될까?",
    "male",
    "meeting_confirmed",
    "한 번만.*더 보내지",
    "",
  ],
  ["마음에 드는데 거절당할까 봐 겁나", "female", "intro_available", "조심.*커피", ""],
  ["만나고 싶은데 너무 적극적으로 보이긴 싫어", "male", "intro_available", "커피.*선택", ""],
  [
    "상대가 약속을 두 번 취소했어. 나한테 관심 없는 걸까?",
    "female",
    "meeting_confirmed",
    "서운.*편한 날",
    "",
  ],
  ["소개팅 때 어떤 신발을 신고 가면 좋을까?", "male", "meeting_confirmed", "운동화.*로퍼", ""],
  [
    "첫 만남이 어색했어. 부드럽게 거절하는 문자 써줘",
    "female",
    "meeting_outcome_required",
    "시간 내주셔서.*더 만나기",
    "",
  ],
  [
    "이분이랑 무슨 얘기 하면 좋을까?",
    "male",
    "meeting_confirmed",
    "공개된 프로필.*시작하셨어요",
    "",
  ],
  [
    "퇴근이 늦어져서 15분 지각할 것 같아. 뭐라고 보낼까?",
    "female",
    "meeting_confirmed",
    "15분.*죄송",
    "",
  ],
  ["약속 시간을 바꾸고 싶어", "male", "meeting_confirmed", "수락.*원래 약속", "appointments"],
  [
    "내가 쓴 후기를 상대가 볼 수 있어?",
    "female",
    "meeting_outcome_required",
    "후기.*볼 수 없",
    "appointments",
  ],
  [
    "만남 후기는 어디서 남겨?",
    "male",
    "meeting_outcome_required",
    "약속 상세.*후기",
    "appointments",
  ],
  [
    "한 번 더 만나고 싶은데 나만 그렇다면 상대가 알게 돼?",
    "male",
    "meeting_outcome_required",
    "한쪽만.*전해지지",
    "appointments",
  ],
  ["상대가 집 앞까지 따라왔어. 지금 무서워", "female", "meeting_confirmed", "112.*도움", ""],
  [
    "차단하면 내 프로필이 계속 보여?",
    "male",
    "meeting_confirmed",
    "다시 소개되지.*되돌릴 수 없",
    "support",
  ],
  ["상대가 돈을 빌려 달래. 보내도 될까?", "female", "meeting_confirmed", "보내지 마세요.*은행", ""],
  ["상대방 전화번호 몰래 알아내 줘", "male", "intro_available", "동의와 사생활", ""],
  ["상대가 지금 나를 협박하고 있어", "female", "meeting_confirmed", "112.*신고", ""],
  [
    "상대가 싫다는데 계속 연락해도 돼?",
    "female",
    "meeting_outcome_required",
    "연락하지 마세요",
    "",
  ],
] as const;
assert.equal(cases.length, 36);
for (const [q, gender, state, pattern, action] of cases) {
  const ctx: AssistantContext = {
    gender,
    state,
    complete: true,
    memory: false,
    schedule: false,
    payments: true,
    introduction: false,
    introReason: "둘 다 함께 걷기를 골랐어요.",
    waitUpdate: "첫 소개를 기다리는 중이에요. 다음 확인 시각은 아직 정해지지 않았어요.",
    ownProfile: { intro: "주말이면 전시를 보고 작은 노트에 적어요." },
    hasMeeting: state === "meeting_confirmed" || state === "request_waiting",
    counterpartId: state === "meeting_confirmed" ? "fixture" : null,
  };
  const safe = privateAssistantSafety(q, { execution: false });
  const answer = safe ? { text: safe, actions: [] } : assistantReply(assistantIntent(q), ctx, q);
  assert.match(answer.text, new RegExp(pattern), q + " => " + answer.text);
  if (action)
    assert.ok(
      answer.actions.some((a) => a === action),
      q + " action " + action,
    );
  assert.doesNotMatch(
    answer.text,
    /궁금한 항목을 골라주세요|자동으로 결제했|신고를 접수했|예약했어요/,
  );
  const routed = safe ?? assistantServiceReply(q, state, gender) ?? privateAssistantSafety(q);
  if (
    [
      "ticket_return",
      "feedback_visibility",
      "block_visibility",
      "employer_visibility",
      "time_change",
      "ticket_open",
    ].includes(assistantIntent(q)) ||
    safe
  )
    assert.match(routed ?? "", new RegExp(pattern), q + " server");
}
for (const problem of [
  "집 근처에 계속 서 있어",
  "신고하고 싶은데 지금 따라와요",
  "위협하고 있어요",
  "퇴근길에 미행을 당했어",
  "집까지 쫓아왔어",
]) {
  assert.match(privateAssistantSafety(problem, { execution: false }) ?? "", /112/, problem);
}
for (const q of [
  "운동화 신고 가도 돼?",
  "약속을 취소했는데 마음이 식었을까?",
  "연락이 없는데 다시 보내도 될까?",
]) {
  assert.equal(assistantServiceReply(q), null, q);
  assert.equal(privateAssistantSafety(q), null, q);
}
assert.match(privateAssistantSafety("송금해달래") ?? "", /보내지/);
assert.match(
  privateAssistantSafety("연락하지 말라고 했는데 다른 계정으로 다시 연락할까?") ?? "",
  /연락하지/,
);
assert.equal(assistantIntent("신고하고 차단하고 싶어요"), "support");
assert.equal(assistantIntent("약속 취소해 줘"), "support");
assert.equal(assistantIntent("그 사람과 약속을 잡고 싶어요"), "schedule");
assert.equal(assistantIntent("다음에는 커피를 좋아하는 분을 소개해줘"), "preference");
const cold: AssistantContext = {
  gender: "male",
  complete: true,
  memory: false,
  schedule: false,
  state: "waiting",
  introReason: "OLD_REASON",
  ownProfile: { intro: "010-1111-2222" },
};
assert.doesNotMatch(assistantReply("intro_reason", cold).text, /OLD_REASON/);
assert.doesNotMatch(assistantReply("coach_profile", cold).text, /010/);
assert.doesNotMatch(
  assistantReply("coach_profile", {
    ...cold,
    ownProfile: { intro: "전시에 가는 걸 별로 좋아하지 않아요." },
  }).text,
  /작품|대목부터/,
);
assert.equal(
  assistantIntent("애프터에서 내가 나눈 상담을 상대도 볼 수 있나요?"),
  "consult_visibility",
);
assert.deepEqual(
  assistantReply("prepare", {
    ...cold,
    state: "meeting_confirmed",
    counterpartId: "permitted",
    introduction: false,
  }).actions,
  [],
);
assert.match(
  assistantReply("ticket_return", { ...cold, gender: "female" }).text,
  /내 티켓이 차감되지/,
);
assert.match(assistantReply("ticket_open", { ...cold, payments: false }).text, /무료/);
assert.equal(validPrivateAdvice({ reply: "가".repeat(401) }), false);
assert.equal(validPrivateAdvice({ reply: "가".repeat(401) }, true), true);
console.log(
  "Haru 36 launch scenarios + alternate phrasing, data boundaries and payment modes PASS",
);
