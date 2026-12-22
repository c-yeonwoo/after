import { epiDiscovery } from "../src/lib/epiDiscovery";
import assert from "node:assert/strict";
import {
  consistencyPrompts,
  selectedProfileInput,
  firstReplyAdvice,
  firstMeetingTip,
  previewConversationTip,
  profileDraftHint,
  profileAnswerCoaching,
  profileCoachingSources,
} from "../src/lib/profileCoaching";
import { storyFromAnswers } from "../src/lib/profileStory";
import { episodePrompt, addEpisode } from "../src/lib/profileEpisode";
import { profileWritingSources } from "../supabase/functions/_shared/profile-editing";

assert.equal(profileAnswerCoaching("daily_life", "  "), null, "blank answers need no extra prompt");
assert.equal(
  profileAnswerCoaching(
    "daily_life",
    "퇴근하고 강변을 걷다가 벤치에 앉아 오늘 있었던 일을 친구에게 이야기했어요.",
  ),
  null,
  "an existing concrete account is not pushed to become longer",
);
assert.match(profileAnswerCoaching("conversation", "영화")!, /장면|대목/);
assert.match(profileAnswerCoaching("getting_closer", "작은 배려")!, /구체적인.*행동/);
assert.match(profileAnswerCoaching("daily_life", "산책")!, /해본 경험/);
assert.match(profileAnswerCoaching("daily_life", "책 읽기")!, /장면|대목/);
assert.doesNotMatch(
  profileAnswerCoaching("daily_life", "산책은 싫어요")!,
  /달라지|좋아하|산책하는/,
  "mentioning a disliked activity must not become a positive preference",
);
for (const answer of [
  "영화는 안 봐요",
  "운동은 안해요",
  "요리는 안해요",
  "영화 안봄",
  "책 안읽어요",
])
  assert.match(profileAnswerCoaching("conversation", answer)!, /그 답도 그대로/, answer);
assert.match(profileAnswerCoaching("getting_closer", "아직 모르겠어요")!, /그 답도 그대로/);
assert.match(profileAnswerCoaching("conversation", "요리 배워보고 싶어요")!, /해보고 싶은/);
assert.doesNotMatch(
  profileAnswerCoaching("getting_closer", "대화하면 편안해요")!,
  /그 답도 그대로/,
);

assert.match(profileAnswerCoaching("daily_life", "게임이요")!, /웃을 수/);
assert.match(profileAnswerCoaching("getting_closer", "커피")!, /어떤 얘기/);
assert.match(profileAnswerCoaching("conversation", "암거나")!, /그 답도 그대로/);
assert.match(profileAnswerCoaching("daily_life", "퍼즐")!, /조각 수/);
assert.match(profileAnswerCoaching("daily_life", "도예를 배워 보고 싶어요")!, /기대/);
assert.match(profileAnswerCoaching("getting_closer", "조용한 식당")!, /분위기/);
assert.match(profileAnswerCoaching("conversation", "디저트")!, /고를래요/);
assert.equal(profileAnswerCoaching("conversation", "어떤 책을 읽으세요?"), null);
assert.equal(profileAnswerCoaching("getting_closer", "주말 낮에만 가능해요"), null);
assert.match(profileAnswerCoaching("daily_life", "뜨개질은 안 해요")!, /그 답도 그대로/);
assert.doesNotMatch(profileAnswerCoaching("daily_life", "사진")!, /집에 와서/);
assert.match(firstReplyAdvice("한 곡만 추천해 줄래요? 플리 얘기요.")!, /한 소절/);
assert.match(firstReplyAdvice("영화 이야기 어때요?")!, /스포 없이/);
assert.match(firstReplyAdvice("좋아하는 동네 식당")!, /딱 하나/);
assert.doesNotMatch(firstReplyAdvice("해외여행은 가 본 적 없어요.")!, /다시|다녀온/);
assert.match(firstReplyAdvice("쉬는 날 이야기")!, /알람 없이/);
assert.equal(firstReplyAdvice("영화 얘기는 불편해요"), null);
assert.equal(firstReplyAdvice(""), null);
assert.equal(firstReplyAdvice("모르겠음"), null);

const recallTip = {
  anchor: "도예",
  opener: "도예로 어떤 그릇을 만들었어요?",
  reply: "최근 만든 그릇을 하나 떠올려 보세요.",
};
const draft = storyFromAnswers({ daily_life: "언젠가 도예를 해 보고 싶어요." });
assert.match(previewConversationTip(draft, recallTip)!.opener, /만들어 보고 싶어요/);
assert.equal(previewConversationTip(draft, { ...recallTip, anchor: "비공개" }), null);
assert.equal(previewConversationTip(draft, { ...recallTip, anchor: "" }), null);
assert.equal(
  previewConversationTip(storyFromAnswers({ daily_life: "도예 얘기는 싫어요." }), recallTip),
  null,
);
const originalTip = {
  ...recallTip,
  opener: "처음으로 빚어 보고 싶은 건 뭐예요?",
  reply: "모양이나 담고 싶은 음식을 하나 골라 보세요.",
};
assert.deepEqual(previewConversationTip(draft, originalTip), originalTip);
const puzzle = storyFromAnswers({
  daily_life: "퍼즐은 모서리부터 맞춰요. 하늘은 맨 나중에요.",
  conversation: "디저트 하나만 고른다면 뭘 드실래요?",
});
const puzzleAdvice = {
  anchor: "모서리부터",
  opener: "다음에는 어떤 그림을 맞춰 보고 싶어요?",
  reply: "그림이 아직 안 정해졌다면 색감만 얘기해도 돼요.",
};
assert.deepEqual(previewConversationTip(puzzle, puzzleAdvice), puzzleAdvice);
assert.equal(firstMeetingTip(puzzle, { ...puzzleAdvice, anchor: "지운 구절" }), null);
assert.match(firstMeetingTip(puzzle, null)!.opener, /몇 피스/u);
for (const daily_life of [
  "라디오 녹음은 껐어요. 나중에 끝까지 들었어요.",
  "개인 통화 녹음을 듣다가 껐어요.",
  "퍼즐은 안 해요.",
  "사진 얘기는 부담돼요.",
  "밤하늘을 보고 싶어도 지금은 못 가요.",
  "취미를 찾고 있어요.",
]) {
  assert.equal(firstMeetingTip(storyFromAnswers({ daily_life }), null), null, daily_life);
}
for (const opener of [
  "하늘을 마지막에 맞추면 어떤 기분이에요?",
  "그때 제일 먼저 든 생각이 뭐였어요?",
  "그럼 디저트도 취향이 분명하실 것 같아요. 뭐가 좋아요?",
  "요즘 제일 좋아하는 디저트도 있어요?",
  "다 맞추고 매번 누구한테 보여 주세요?",
]) {
  const tip = previewConversationTip(puzzle, { ...puzzleAdvice, opener });
  assert.match(tip!.opener, /몇 피스/u, opener);
  assert.doesNotMatch(tip!.reply, /기분|장면|떠올려|디저트/u);
}
assert.equal(
  previewConversationTip(storyFromAnswers({ daily_life: "퍼즐 얘기는 부담스러워요." }), {
    ...puzzleAdvice,
    anchor: "퍼즐",
    opener: "마지막엔 어떤 기분이에요?",
  }),
  null,
);
assert.equal(
  previewConversationTip(storyFromAnswers({ daily_life: "여유가 있으면 쉬어요." }), {
    ...puzzleAdvice,
    anchor: "여유",
    opener: "그 순간 어떤 감정이 드세요?",
  }),
  null,
);
assert.equal(
  previewConversationTip(puzzle, {
    ...puzzleAdvice,
    opener: "퍼즐 얘기 재밌네요. 처음엔 몇 피스가 좋아요?",
  })?.opener,
  "처음엔 몇 피스가 좋아요?",
);
assert.equal(
  previewConversationTip(puzzle, {
    ...puzzleAdvice,
    opener: "와, 하늘은 진짜 어렵겠네요. 그럼 몇 피스부터 시작하면 좋을까요?",
  })?.opener,
  "와, 하늘은 진짜 어렵겠네요. 그럼 몇 피스부터 시작하면 좋을까요?",
);
assert.equal(
  previewConversationTip(draft, {
    ...originalTip,
    reply: originalTip.reply + " 상대도 자기 이야기를 꺼낼 수 있어요.",
  })?.reply,
  originalTip.reply,
);
assert.equal(
  previewConversationTip(draft, {
    ...originalTip,
    reply: "상대도 자기 이야기를 꺼낼 수 있어요.",
  })?.reply,
  "상대도 자기 이야기를 꺼낼 수 있어요.",
);
assert.equal(
  previewConversationTip(storyFromAnswers({ daily_life: "산책 얘기요." }), {
    ...recallTip,
    anchor: "산책",
    opener: "어느 장면에서 멈췄어요?",
  }),
  null,
);
const preference = storyFromAnswers({ getting_closer: "서로 물어보면 편해요." });
assert.match(profileDraftHint({ ...preference, summary: "제가 먼저 물어봐요." })!, /카드/);
assert.equal(profileDraftHint({ ...preference, summary: "매일 도시락을 챙겨요." }), null);
assert.equal(profileDraftHint({ ...preference, summary: "서로 물어보면 편해요." }), null);
assert.match(profileDraftHint({ ...preference, headline: "어떤 걸 보고 싶은지" })!, /끊겨/);
assert.equal(profileDraftHint({ ...preference, headline: "서로 뭘 보고 싶은지 물어봐요" }), null);

const data = {
  answers: {
    daily_life: "  퇴근하면 동네를 걸어요.\n가끔 쉬기도 해요.  ",
    getting_closer: "",
    conversation: "영화 이야기",
  },
  choices: { rhythm: ["동네 돌아보기"], contact: ["틈틈이 짧게"] },
  choiceCustom: { topics: "직접 적은 음악 이야기", planning: "개인 일정 조건" },
  followups: { walk: "좋았던 길 이야기", unknown: "허용되지 않은 질문의 답" },
  followupIds: ["walk"],
  publicIds: [
    "answer:daily_life",
    "choice:rhythm:4",
    "choice:contact:0",
    "choice:topics:custom",
    "choice:planning:custom",
    "followup:walk",
  ],
};
const ids = [
  "answer:daily_life",
  "answer:conversation",
  "choice:rhythm:4",
  "choice:contact:0",
  "choice:topics:custom",
  "choice:planning:custom",
  "followup:walk",
];
const sources = profileCoachingSources(data, ids, "public");
assert.deepEqual(
  sources.map((source) => source.id),
  ["answer:daily_life", "choice:rhythm:4", "choice:topics:custom", "followup:walk"],
);
assert.equal(
  sources[0].text,
  data.answers.daily_life,
  "source quotes preserve the exact original words and whitespace",
);
assert.equal(
  profileCoachingSources(data, ids, "owner").length,
  7,
  "the owner can inspect private source material separately",
);
assert.deepEqual(
  profileCoachingSources(
    data,
    [
      "answer:unknown",
      "answer:toString",
      "choice:rhythm:0",
      "choice:rhythm:04",
      "choice:rhythm:4:extra",
      "followup:unknown",
      "followup:music",
    ],
    "owner",
  ),
  [],
  "unknown IDs, deselected choices, and missing followup answers are not evidence",
);
const reanalyzedData = { ...data, followupIds: ["series"] };
assert.equal(
  profileCoachingSources(reanalyzedData, ["followup:walk"], "public")[0]?.text,
  data.followups.walk,
  "re-analysis may change its questions without deleting an earlier approved followup answer",
);
assert.equal(
  profileCoachingSources(data, ["answer:daily_life", "answer:daily_life"], "owner").length,
  1,
);
assert.deepEqual(
  profileCoachingSources({ ...data, publicIds: [] }, ids, "public"),
  [],
  "removing public consent immediately removes preview source material",
);
assert.deepEqual(
  profileCoachingSources(
    { ...data, answers: { ...data.answers, daily_life: "" } },
    ["answer:daily_life"],
    "public",
  ),
  [],
  "deleted original text cannot return as evidence",
);
console.log("Profile coaching: optional prompts and exact-source/public-selection checks passed.");

const selected = selectedProfileInput(data);
assert.deepEqual(selected.answers, { daily_life: data.answers.daily_life });
assert.deepEqual(selected.followups, { walk: data.followups.walk });
assert.deepEqual(selected.choices, { rhythm: ["동네 돌아보기"] });
assert.deepEqual(selected.choiceCustom, { topics: "직접 적은 음악 이야기" });
assert.doesNotMatch(JSON.stringify(selected), /개인 일정|틈틈이|영화 이야기|없는 질문/);
assert.equal(consistencyPrompts("담배를 피워요. 맥주를 마셔요.", "none", "none").length, 2);
assert.equal(consistencyPrompts("담배를 안 피워요. 맥주를 안 마셔요.", "none", "none").length, 0);

const interview = {
  answers: { daily_life: "퍼즐", getting_closer: "커피", conversation: "영화" },
  publicIds: ["answer:daily_life", "answer:getting_closer", "answer:conversation"],
  choices: {},
  choiceCustom: {},
  followups: {},
};
const cue = episodePrompt(interview, "daily_life")!;
assert.equal(cue.expanded, true);
assert.match(cue.question, /조각/);
const paired = {
  ...interview,
  episode: cue.marker,
  answers: { ...interview.answers, daily_life: addEpisode(cue.opening, "모서리요 ㅋㅋ") },
};
assert.equal(episodePrompt(paired, "daily_life")?.detail, "모서리요 ㅋㅋ");
assert.equal(episodePrompt(paired, "conversation"), null);
assert.equal(episodePrompt(paired), null);
assert.equal(episodePrompt({ ...interview, followups: { food: "꼬리부터 먹어요" } }), null);
assert.equal(episodePrompt({ ...interview, publicIds: [] }), null);
for (const text of [
  "패스",
  "영화는 싫어요",
  "수영 안해요",
  "걷고 싶지 않아요",
  "책은 안 읽어요",
  "커피는 못 마셔요",
  "비밀이에요",
  "운동은 하지 않아요",
  "대답하기 불편해요",
  "러닝\n매일 뛰어요",
  "같이 달릴까요?",
]) {
  assert.equal(
    episodePrompt(
      { ...interview, answers: { ...interview.answers, daily_life: text } },
      "daily_life",
    ),
    null,
    text,
  );
}
const dream = episodePrompt({
  ...interview,
  answers: { ...interview.answers, daily_life: "언젠가 수영 배워보고 싶어요" },
})!;
assert.match(dream.question, /마음/);
const large = episodePrompt({
  ...interview,
  answers: { ...interview.answers, daily_life: "퍼즐" + "가".repeat(254) },
})!;
assert.equal(large.expanded, false);
assert.equal(addEpisode(large.opening, "가".repeat(large.limit)).length, 300);
for (const skip of ["패스", "몰겠음", "그냥", "  "]) {
  const clean = selectedProfileInput({
    ...paired,
    answers: { ...paired.answers, daily_life: addEpisode("퍼즐", skip) },
  });
  assert.equal(clean.episode, undefined);
  assert.equal(clean.answers.daily_life, "퍼즐");
}
const blank = {
  ...interview,
  answers: { ...interview.answers, daily_life: "글쎄요" },
  choices: { rhythm: ["운동하기"] },
};
assert.equal(episodePrompt(blank, "daily_life"), null);
const openRhythm = { ...blank, publicIds: [...blank.publicIds, "choice:rhythm:1"] };
const byChoice = episodePrompt(openRhythm, "daily_life")!;
assert.equal(
  episodePrompt(openRhythm)?.marker.section,
  "getting_closer",
  "in review, prefer a real reply to an activity chip",
);
for (const [short, pattern] of [
  ["야근", /긴 하루/],
  ["강아지", /행동/],
  ["유튜브", /영상/],
  ["카페", /카페/],
] as const) {
  const prompt = episodePrompt(
    { ...interview, answers: { ...interview.answers, daily_life: short } },
    "daily_life",
  )!;
  assert.match(prompt.question, pattern);
  assert.equal(prompt.offered, false);
  assert.equal(
    episodePrompt(
      {
        ...interview,
        answers: { ...interview.answers, daily_life: short },
        episode: prompt.marker,
      },
      "daily_life",
    )?.offered,
    true,
  );
}
assert.equal(byChoice.opening, "");
assert.match(byChoice.question, /운동/);
const withdrawn = {
  ...blank,
  episode: byChoice.marker,
  answers: { ...blank.answers, daily_life: "바나나우유요" },
};
assert.equal(episodePrompt(withdrawn, "daily_life"), null);
assert.doesNotMatch(JSON.stringify(selectedProfileInput(withdrawn)), /운동|episode/);
const first = { id: "answer:daily_life", question: "일상", text: "퍼즐\n모서리요", public: true };
assert.equal(profileWritingSources([first]).length, 1, "a pasted newline is not a new question");
assert.equal(profileWritingSources([first], { section: "daily_life" })[1]?.question, cue.question);
assert.equal(
  profileWritingSources([{ ...first, public: false }], { section: "daily_life" }).length,
  0,
);
assert.equal(
  profileWritingSources([first], { section: "daily_life", rhythm: "운동하기" }).length,
  1,
);
const closer = episodePrompt(interview, "getting_closer")!;
assert.equal(
  profileWritingSources(
    [{ ...first, id: "answer:getting_closer", text: "커피\n여행 이야기요" }],
    closer.marker,
  )[1]?.question,
  closer.question,
);
console.log("Haru episode selection, opt-out, context, length and public scope passed");

// Waiting home reads only a validated public story or explicitly shared choices.
function checkEpiDiscovery() {
  const first = "퇴근 후엔 동네 책방에서 쉬어요.";
  const second = "주말엔 친구와 강변을 따라 걸어요.";
  const profile = {
    profile_story: {
      ...storyFromAnswers({ daily_life: first, conversation: second }),
      publishedRevision: 1,
      headline: "저녁의 책방",
      summary: first,
    },
    profile_public_signals: {},
    private_notes: "운동하고 선물해요",
    profile_preferences: { first_date: ["함께 걷기"] },
  };
  const before = "2026-12-22T14:59:59Z";
  const after = "2026-12-22T15:00:00Z";
  const today = epiDiscovery(profile, before)!;
  assert.ok([first, second].includes(today.detail));
  assert.deepEqual(today, epiDiscovery(profile, "2026-12-22T04:15:00Z"));
  assert.notEqual(today.detail, epiDiscovery(profile, after)?.detail);
  assert.equal(epiDiscovery({ ...profile, profile_story: null }, before), null);
  assert.equal(
    epiDiscovery(
      {
        ...profile,
        profile_story: null,
        profile_public_signals: { contact: ["틈틈이 짧게"], topics: ["임의 입력"] },
      },
      before,
    ),
    null,
  );
  assert.match(
    epiDiscovery(
      { ...profile, profile_story: null, profile_public_signals: { first_date: ["함께 걷기"] } },
      before,
    )!.opener,
    /걷|걸/,
  );
  const withText = (text: string) =>
    epiDiscovery(
      {
        ...profile,
        profile_story: {
          ...profile.profile_story,
          ...storyFromAnswers({ daily_life: text }),
          headline: "저녁의 책방",
          summary: first,
        },
      },
      before,
    );
  assert.doesNotMatch(withText("산책은 별로 좋아하지 않아요.")!.insight, /같이 걸/);
  assert.equal(withText("개인 주소 qa@example.org 입니다"), null);
  assert.equal(withText(first.repeat(6))?.detail, first.repeat(6));
}
checkEpiDiscovery();
