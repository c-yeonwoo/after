import { PROFILE_INTERVIEW_PROMPTS } from "./profileInterviewPrompts";
import { FOLLOWUP_LABELS, type ProfileInterviewV3Data } from "./profileInterviewV3";
import { CHOICE_QUESTIONS, type StorySectionId } from "./profileStory";
import { isProfileFiller } from "../../supabase/functions/_shared/profile-editing";

const DETAIL_PROMPTS: Record<StorySectionId, string> = {
  daily_life: "그날 집에 와서 제일 먼저 한 일이 뭐였어요?",
  getting_closer: "어떤 말이나 행동에 긴장이 좀 풀렸어요?",
  conversation: "그 얘기를 꺼내면 상대에게 어떤 말이 듣고 싶어요?",
};

/** Optional writing help, never a completeness score or a condition for advancing. */
export function profileAnswerCoaching(id: StorySectionId, answer: string): string | null {
  const text = answer.trim();
  if (!text || text.replace(/\s/gu, "").length >= 36 || text.split(/\s+/u).length >= 8) return null;
  if (isProfileFiller(text)) return "그 답도 그대로 둘 수 있어요. " + DETAIL_PROMPTS[id];

  // A named topic can be something the member dislikes or has never tried.
  // Do not turn a negative or uncertain answer into an asserted preference.
  if (
    /없|싫|않|못|별로|모르|모름|아니|(?:^|\s|[은는을를도가])안(?=\s|[해하했함봐보봤봄읽먹듣걸걷만가갔좋])/u.test(
      text,
    )
  )
    return "그 답도 그대로 둘 수 있어요. 대신 편한 게 있다면 한마디만 더 들려주세요.";

  if (id === "getting_closer") {
    if (/커피|카페/u.test(text)) return "커피 마시다 어떤 얘기가 나오면 시간 가는 줄 모를까요?";
    if (/배려|챙|기억해/u.test(text))
      return "떠오르는 구체적인 말이나 행동이 있나요? 기억에 남았거나 바라는 모습을 들려주세요.";
    if (/말|대화|이야기/u.test(text))
      return "기억에 남았거나 듣고 싶은 말이 있나요? 어떤 반응이 편한지 들려주세요.";
    if (/함께|같이/u.test(text))
      return "같이 했거나 해보고 싶은 일이 있나요? 어떤 순간이 편한지 들려주세요.";
  }

  if (/영화|드라마|(?:^|\s)책|독서|웹툰|만화/u.test(text))
    return "다 보고 나서도 문득 떠오르는 장면이 있나요?";
  if (/게임|겜(?:이요|해요|함|$)/u.test(text))
    return "무슨 게임인지 몰라도 같이 웃을 수 있는 순간이 있었나요?";
  if (/음악|노래|공연/u.test(text)) return "한 곡만 들려줄 수 있다면 무슨 곡을 고를래요?";
  if (/산책|걷|러닝|달리|운동|헬스|수영/u.test(text))
    return "해본 경험이나 해보고 싶은 장면이 있나요? 그중 어떤 점을 이야기하고 싶은지 들려주세요.";
  if (/요리|음식|맛집|먹/u.test(text))
    return "떠오르는 음식이나 해보고 싶은 요리가 있나요? 어떤 점이 궁금하거나 기억에 남는지 들려주세요.";
  if (id === "daily_life" && /집|쉬|휴식|잠/u.test(text))
    return "집에 딱 들어오면 가장 먼저 뭘 하세요?";
  return DETAIL_PROMPTS[id];
}

// Only used in the owner's preview. Never read the original interview,
// private answers or generated hooks left over from an earlier edit.
export function firstReplyAdvice(answer: string): string | null {
  const text = answer.trim();
  if (!text || isProfileFiller(text)) return null;
  if (/싫|불편|부담|꺼리|피하고|말고는|하지 않|안 (?:보|봐|먹|듣|가|해)|관심 없/u.test(text))
    return null;
  if (/노래|음악|플리|플레이리스트|응원가/u.test(text))
    return "곡을 추천받으면 잠깐 들어 보세요. 마음에 든 한 소절을 짚어 주면 다음 곡을 묻는 것보다 내 반응이 잘 전해져요.";
  if (/영화|드라마|웹툰/u.test(text))
    return "모르는 작품이면 그게 오히려 대화의 시작이에요. “스포 없이 한 장면만 꼽자면요?” 하고 물어보세요.";
  if (/여행|여행지/u.test(text))
    return "여행지가 나오면 “거기서 딱 하루를 다시 보낸다면 어떻게 보내실래요?”라고 물어보세요. 장소보다 그 사람의 취향이 들려요.";
  if (/요리|레시피/u.test(text))
    return "요리 얘기엔 내 시행착오를 먼저 살짝 꺼내 보세요. 상대도 잘한 얘기만 골라 할 필요가 없어져요.";
  if (/식당|가게|맛집|음식|메뉴/u.test(text))
    return "가게 이름이 나오면 “처음 가는 사람한테 딱 하나만 추천한다면요?” 하고 물어보세요. 맛이 궁금한 이유도 한마디 보태고요.";
  if (/쉬는 날|휴일|주말/u.test(text))
    return "쉬는 날 얘기가 나오면 그중 궁금한 한 순간에 머물러 보세요. 내 휴일과 닮은 점이 있다면 그것부터 들려줘도 좋아요.";
  return null;
}

export type ProfileCoachingSource = { id: string; label: string; text: string };
type SourceInputs = Pick<
  ProfileInterviewV3Data,
  "answers" | "choices" | "choiceCustom" | "followups" | "publicIds"
>;

/** Resolve exact current input only. Generated prose is never treated as its own source. */
export function profileCoachingSources(
  data: SourceInputs,
  ids: readonly string[],
  visibility: "owner" | "public",
): ProfileCoachingSource[] {
  return [...new Set(ids)].flatMap((id) => {
    if (visibility === "public" && !data.publicIds.includes(id)) return [];
    const [kind, key, choice, extra] = id.split(":");
    let label: string | undefined;
    let text: string | undefined;

    if (
      kind === "answer" &&
      choice === undefined &&
      Object.hasOwn(PROFILE_INTERVIEW_PROMPTS, key)
    ) {
      label = PROFILE_INTERVIEW_PROMPTS[key as StorySectionId].question;
      text = data.answers[key as StorySectionId];
    } else if (kind === "followup" && choice === undefined && Object.hasOwn(FOLLOWUP_LABELS, key)) {
      label = FOLLOWUP_LABELS[key];
      text = data.followups[key];
    } else if (kind === "choice" && choice !== undefined && extra === undefined) {
      const question = CHOICE_QUESTIONS.find((item) => item.id === key);
      if (!question || (visibility === "public" && ["contact", "planning"].includes(key)))
        return [];
      label = question.title;
      if (choice === "custom") text = data.choiceCustom[key];
      else if (/^(0|[1-9]\d*)$/u.test(choice)) {
        const option = question.options[Number(choice)];
        if (option && data.choices[key]?.includes(option)) text = option;
      }
    }

    return label && text?.trim() ? [{ id, label, text }] : [];
  });
}

// Only selected material leaves the device for composition. The server applies
// the same allow-list independently. Do not forward raw drafts or old summaries.
export function selectedProfileInput(data: SourceInputs) {
  const sources = profileCoachingSources(data, data.publicIds, "public").filter(
    (s) => !isProfileFiller(s.text),
  );
  const answers: Record<string, string> = {};
  const choices: Record<string, string[]> = {};
  const choiceCustom: Record<string, string> = {};
  const followups: Record<string, string> = {};
  for (const { id, text } of sources) {
    const [kind, key, option] = id.split(":");
    if (kind === "answer") answers[key] = text;
    else if (kind === "followup") followups[key] = text;
    else if (option === "custom") choiceCustom[key] = text;
    else (choices[key] ??= []).push(text);
  }
  return { answers, choices, choiceCustom, followups, publicIds: sources.map((s) => s.id) };
}

// These are invitations to check an answer, not definitive claims about the person.
export function consistencyPrompts(text: string, smoking: string, drinking: string) {
  const checks: string[] = [];
  if (
    (smoking === "none" || smoking === "quit") &&
    /담배(?:를|도)?\s*(?:가끔\s*)?(?:피워요|펴요|핍니다)|흡연(?:을\s*)?해요/u.test(text)
  )
    checks.push("흡연에 대한 답과 기본 정보가 같은지 확인해 주세요.");
  if (
    drinking === "none" &&
    /(?:술|맥주|소주|와인)(?:을|를|도)?\s*(?:한\s*잔씩?\s*)?(?:마셔요|마십니다|마시는 편)/u.test(
      text,
    )
  )
    checks.push("음주에 대한 답과 기본 정보가 같은지 확인해 주세요.");
  return checks;
}
