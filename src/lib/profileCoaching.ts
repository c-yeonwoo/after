import { PROFILE_INTERVIEW_PROMPTS } from "./profileInterviewPrompts";
import { FOLLOWUP_LABELS, type ProfileInterviewV3Data } from "./profileInterviewV3";
import { CHOICE_QUESTIONS, type ProfileStoryV3, type StorySectionId } from "./profileStory";
import type { ProfileAdvice } from "../../supabase/functions/_shared/profile-team";
import { isProfileFiller } from "../../supabase/functions/_shared/profile-editing";

const DETAIL_PROMPTS: Record<StorySectionId, string> = {
  daily_life: "그중 딱 한 장면만 보여 준다면 어떤 순간일까요?",
  getting_closer: "어떤 말이나 행동이 있으면 조금 더 편할까요?",
  conversation: "이 얘기로 상대에게 딱 하나만 물어본다면요?",
};

/** Optional writing help, never a completeness score or a condition for advancing. */
export function profileAnswerCoaching(id: StorySectionId, answer: string): string | null {
  const text = answer.trim();
  if (!text || text.replace(/\s/gu, "").length >= 36 || text.split(/\s+/u).length >= 8) return null;
  if (isProfileFiller(text)) return "그 답도 그대로 둘 수 있어요. " + DETAIL_PROMPTS[id];
  // The author has already given the reader a way in.
  if (id === "conversation" && /[?？]$/u.test(text)) return null;

  // A named topic can be something the member dislikes or has never tried.
  // Do not turn a negative or uncertain answer into an asserted preference.
  if (
    /없|싫|않|못|별로|모르|모름|아니|(?:^|\s|[은는을를도가])안(?=\s|[해하했함봐보봤봄읽먹듣걸걷만가갔좋])/u.test(
      text,
    )
  )
    return "그 답도 그대로 둘 수 있어요. 대신 편한 게 있다면 한마디만 더 들려주세요.";

  if (id === "getting_closer") {
    if (/만\s*가능|어려워요|피하고|부담|불편/u.test(text)) return null;
    if (/조용|한적|북적|식당/u.test(text))
      return "둘이 앉을 자리를 고른다면 어떤 분위기가 좋을까요?";
    if (/커피|카페/u.test(text)) return "커피 마시다 어떤 얘기가 나오면 시간 가는 줄 모를까요?";
    if (/배려|챙|기억해/u.test(text))
      return "떠오르는 구체적인 말이나 행동이 있나요? 기억에 남았거나 바라는 모습을 들려주세요.";
    if (/말|대화|이야기/u.test(text))
      return "기억에 남았거나 듣고 싶은 말이 있나요? 어떤 반응이 편한지 들려주세요.";
    if (/함께|같이/u.test(text))
      return "같이 했거나 해보고 싶은 일이 있나요? 어떤 순간이 편한지 들려주세요.";
  }

  if (/해\s*보고 싶|가\s*보고 싶|배워\s*보고 싶|시작하고 싶/u.test(text))
    return "제일 먼저 해보고 싶은 건 뭐예요? 기대되는 순간 하나만 들려주세요.";
  if (/퍼즐/u.test(text)) return "퍼즐을 고른다면 그림부터 볼까요, 조각 수부터 볼까요?";
  if (/조립|뜨개|그림 그리|도예|자수|프라모델/u.test(text))
    return "다음에 하나 고른다면 어떤 걸 만들어 보고 싶어요?";
  if (/디저트|간식|빵집|케이크/u.test(text)) return "둘이 하나씩 골라 나눠 먹는다면 뭘 고를래요?";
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

// Only suggest an existing public sentence, and only when the whole subject
// matches. A similar verb about something else isn't evidence of intent.
export function conditionalSummary(story: ProfileStoryV3): string | null {
  const answer = story.sections.find((s) => s.id === "getting_closer")?.answer.trim();
  if (!answer || answer.length > 300 || /[.!?。]\s*\S/u.test(answer)) return null;
  const normalized = (text: string) => text.replace(/(?:\s+먼저(?=\s)|\s|[.!]$)/gu, "");
  const habit = answer.replace(
    /(물어보|챙기|하)면\s*(?:편해요|좋아요|반가워요)[.!]?$/u,
    (_, verb: string) => (verb === "물어보" ? "물어봐요" : verb === "챙기" ? "챙겨요" : "해요"),
  );
  return habit !== answer && normalized(habit) === normalized(story.summary.trim()) ? answer : null;
}

// Flag one concrete place to review. Never silently change approved wording.
export function profileDraftHint(story: ProfileStoryV3): string | null {
  if (/(?:는지|싶은지|좋은지|는데|면서|지만|하다가|라서)[.…\s]*$/u.test(story.headline))
    return "한 줄 소개가 중간에 끊겨 보여요. 상대에게 묻고 싶은 말이라면 질문으로 끝맺어 보세요.";
  const meeting = story.sections.find((s) => s.id === "getting_closer")?.answer;
  if (
    meeting &&
    (
      [
        [/물어보면\s*(?:편|좋|반갑)/u, /물어봐요[.!\s]*$/u],
        [/챙기면\s*(?:편|좋|반갑)/u, /챙겨요[.!\s]*$/u],
        [/먼저\s*하면\s*(?:편|좋|반갑)/u, /먼저\s*해요[.!\s]*$/u],
      ] as const
    ).some(([condition, habit]) => condition.test(meeting) && habit.test(story.summary))
  )
    return "카드에는 내가 먼저 하는 일처럼 적혔어요. 서로 그러면 좋겠다는 뜻이라면 인터뷰처럼 ‘…하면 편해요’로 바꿔 보세요.";
  if (
    meeting &&
    /만 가능|잔만|어려워요|안 가요/u.test(meeting) &&
    (/(?:약속|처음|첫 만남).*(?:보다|편이에요)/u.test(story.summary) ||
      (/잔만/u.test(meeting) && /잔부터/u.test(story.summary)))
  )
    return "첫 만남에 꼭 필요한 조건이 카드에서는 가벼운 선호로 읽힐 수 있어요. 가능한 범위를 확인해 주세요.";
  return null;
}

// Catch a jump to an unrelated answer without requiring the speaker to
// quote the profile. A paraphrase with no competing subject is fine.
function switchedSubject(story: ProfileStoryV3, source: string, opener: string) {
  const topics = (s: string) =>
    (s.match(/[가-힣]{2,}/gu) ?? [])
      .map((word) =>
        word.replace(/(?:에서|처럼|부터|까지|으로|이랑|은|는|이|가|에|을|를|도|만)$/u, ""),
      )
      .filter(
        (word) =>
          word.length >= 2 &&
          !/^(?:어떤|어느|무슨|요즘|하나|처음|서로|제일|먼저|얘기|이야기|다음|지금|정말|같이|혹시|그런|가장|보통|제가|저는|자주|가끔|다시|있어|어떻게|고르|하면|사람|좋아|생각|한번|보고|싶은|주로|그때|있을|시간|우리|만날|말해)|요$/u.test(
            word,
          ),
      );
  const words = new Set(topics(opener));
  if (topics(source).some((term) => words.has(term))) return false;
  return story.sections.some(
    (s) =>
      s.answer !== source && topics(s.answer).some((term) => term.length >= 3 && words.has(term)),
  );
}

// Only for the author's unchanged preview. Avoid turning an interest into a
// memory test. These alternatives use the published answer, never the raw draft.
export function previewConversationTip(story: ProfileStoryV3, tip: ProfileAdvice) {
  if (
    typeof tip?.anchor !== "string" ||
    tip.anchor.trim().length < 2 ||
    typeof tip.opener !== "string" ||
    typeof tip.reply !== "string"
  )
    return null;
  const line = story.sections.find((section) => section.answer.includes(tip.anchor))?.answer;
  if (!line) return null;
  const recall = /(?:최근|얼마 전|지난번).{0,34}(?:떠올려|기억해|골라 보)/u.test(tip.reply);
  const assumesEvent = /(?:어떤|어느|몇).{0,8}(?:장면|페이지|대목|부분).{0,6}(?:멈|덮|그만)/u.test(
    tip.opener,
  );
  // Older drafts can still carry an interview-style prompt. Don't make
  // someone explain their inner life or pick one of two invented feelings.
  const interview =
    /어떤\s*(?:기분|마음|감정|의미)|(?:무슨|어떤)\s*생각이\s*드|먼저\s*(?:든\s*생각|떠오르는\s*장면)|기분이\s*어떠|마음에\s*남았어요.{0,8}아니면/u.test(
      tip.opener,
    );
  const guess =
    /(?:취향|성격|기준).{0,14}(?:하실|있으실|같아요|같네요)|(?:좋아하시|즐기시|꼼꼼하시|섬세하시)겠|(?:저는|제가|저도)\s.{0,30}(?:마다|항상|자주|보통|매일|늘\s)|(?:매번|항상)\s.{0,20}(?:세요|나요|어요)\?/u.test(
      tip.opener,
    );
  const vague =
    /(?:하나만 꼽|하나씩 얘기).{0,30}(?:남아요|떠오르는 건)|(?:늘|항상) (?:들고|갖고|가지고|들어) .{0,10}물건/u.test(
      tip.opener,
    );
  // A follow-up should open up conversation, not quiz someone on the
  // next step of a routine or require a possession they may no longer have.
  const quiz =
    /그\s*다음.{0,12}(?:어떤|뭘|어느).{0,10}부터|(?:본다면|보면).{0,10}먼저\s*어디를\s*보|(?:요즘|지금).{0,22}(?:꽂혀|들어\s*있).{0,10}(?:어떤|무슨)|그날\s*따라.{0,18}스타일|어떤\s+.{1,12}제일\s+보내고\s*싶었|특히.{0,12}한\s*가지\s*더/u.test(
      tip.opener,
    );
  if (
    !quiz &&
    !recall &&
    !assumesEvent &&
    !interview &&
    !guess &&
    !vague &&
    !switchedSubject(story, line, tip.opener)
  ) {
    // Keep the concrete cue. A stock prediction about the other person's
    // reaction adds no advice. Only trim a separate, complete closing sentence.
    const reply = tip.reply
      .replace(/^[가-힣 ]{2,20}만 (?:말하지|얘기하지) 말고\s+/u, "")
      .replace(/같이 사는 (간식|음료|과자)/u, "같이 사 먹는 $1")
      .replace(/([.!?])\s+상대도 자기 [^.!?]{1,36}(?:쉬워져요|쉬워요|꺼낼 수 있어요)\.$/u, "$1");
    // A stock preamble can be removed only when a complete question
    // remains. Keep genuine reactions, e.g. "와, 직접 만드셨어요?".
    const shorter = tip.opener.replace(
      /^[^.!?]{1,45}(?:(?:얘기|이야기)(?:가|도)? (?:재밌|인상적이|흥미롭)네요|떠오르는 [가-힣]{1,6}이 있네요)\.\s+/u,
      "",
    );
    const question = shorter.replace(
      /^[^.,?!]{1,30}(?:다니 (?:반갑네요|귀여운데요|귀엽네요|좋네요|재밌네요)|재미가 있겠네요|거 좋네요)[,.]\s+/u,
      "",
    );
    if (/귀여운데요|귀엽네요/u.test(question)) return topicTip(line);
    if (/예고편/u.test(line) && /예고편.*찜해\s*둔 영화/u.test(question))
      return {
        opener: "요즘 예고편 보고 찜해 둔 영화 있어요?",
        reply: "제목이 가물가물하면 예고편에서 눈에 띈 배우나 장면 얘기도 좋아요.",
      };
    const opener = question.length >= 8 && /[?？]$/u.test(question) ? question : tip.opener;
    return { ...tip, opener, reply: reply.length >= 12 ? reply : tip.reply };
  }
  return topicTip(line);
}

// A rejected or absent private tip is never a source. Work only from the
// unchanged public answer. An explicit but stale anchor must stay suppressed.
export function firstMeetingTip(story: ProfileStoryV3, coach?: ProfileAdvice | null) {
  if (coach) return previewConversationTip(story, coach);
  return topicTip(story.sections.find((s) => s.id === "daily_life")?.answer ?? "");
}

function topicTip(line: string) {
  if (/싫|불편|부담|않|거절|별로|꺼려|피하고|(?:^|\s)안(?:\s|해|하|봐|가|갔|봤|좋)/u.test(line))
    return null;
  if (
    /천문대|별 보러|별을 보|밤하늘|은하수/u.test(line) &&
    /(?:보|가)고 싶/u.test(line) &&
    !/못/u.test(line.replace(/(?:아직\s*못\s*(?:가\s*)?봤|천문대에?도\s*못\s*가\s*봤)/gu, ""))
  )
    return {
      opener: "별 보러 간다면 어디로 가고 싶어요?",
      reply: "장소를 아직 안 정했다면 보고 싶은 별 얘기부터 해도 좋아요.",
    };
  if (/못/u.test(line)) return null;
  if (
    /라디오|방송|공연|팟캐스트/u.test(line) &&
    /녹음/u.test(line) &&
    /껐|끄고|멈췄/u.test(line) &&
    !/끝까지|다 들/u.test(line)
  )
    return {
      opener: "그래서 그 녹음, 나중에 끝까지 들으셨어요?",
      reply: "아직이라면 그때 왜 껐는지, 다시 들었다면 그 뒤에 무슨 얘기가 나왔는지 들려주세요.",
    };
  if (
    /책갈피/u.test(line) &&
    /입장권|티켓/u.test(line) &&
    /다시\s*(?:봄|보|봤|만났)|나왔/u.test(line)
  )
    return {
      opener: "그 표는 다시 책에 끼워 두셨어요?",
      reply:
        "지금 어디 있는지 몰라도 돼요. 표를 다시 봤을 때 떠오른 그날 얘기 한 토막이면 충분해요.",
    };
  if (/전시|미술관/u.test(line) && /봤|보[고면]|다녀|갔/u.test(line))
    return {
      opener: "요즘 같이 가면 재밌을 전시 있어요?",
      reply: "딱 떠오르는 전시가 없다면 어떤 전시를 좋아하는지 얘기해 보세요.",
    };
  if (/소설|독서|만화|책갈피|(?:^|\s)책(?:을|에|이|도|은|$|\s)/u.test(line))
    return {
      opener: "요즘 가볍게 읽을 만한 책 있어요?",
      reply: "제목이 생각 안 나면 좋아하는 장르부터 얘기해도 돼요.",
    };
  if (/영화|극장|엔딩 크레딧/u.test(line))
    return {
      opener: "요즘 영화관에서 보고 싶은 거 있어요?",
      reply: "찜한 영화가 없으면 극장에서 봐야 더 재밌는 장르를 얘기해 보세요.",
    };
  if (/퍼즐/u.test(line))
    return {
      opener: "퍼즐 처음 해보려면 몇 피스짜리가 괜찮아요?",
      reply: "몇 피스인지 잘 모르겠다면 처음 맞추기 쉬운 그림을 추천해 줘도 좋아요.",
    };
  if (/수영|물놀이/u.test(line))
    return {
      opener: "바다 가면 수영도 하세요?",
      reply: "바다에선 물에 들어가는지, 모래사장에서 쉬는지도 좋은 얘깃거리예요.",
    };
  if (/식물|화분|새\s*잎|텃밭/u.test(line))
    return {
      opener: "처음 키워도 잘 크는 식물 있어요?",
      reply: "추천이 어렵다면 키워 보면서 의외로 손이 덜 갔던 점을 들려주세요.",
    };
  if (/사진/u.test(line) && /주고받|서로.{0,25}보내/u.test(line))
    return {
      opener: "사진 주고받는 건 누가 먼저 시작했어요?",
      reply: "누가 먼저였는지 기억 안 나면 최근에 주고받은 사진 얘기로 이어가도 좋아요.",
    };
  if (/사진|카메라/u.test(line))
    return {
      opener: "사진은 그냥 폰으로 찍으세요?",
      reply: "기종을 몰라도 돼요. 찍을 때 신경 쓰는 게 있으면 살짝 알려 주세요.",
    };
  if (/간식|디저트|빵|케이크|쿠키|떡볶이|아이스크림/u.test(line))
    return {
      opener: "길에서 보면 그냥 못 지나치는 간식 또 있어요?",
      reply: "또 사 먹고 싶은 간식이 있다면 맛이나 식감도 같이 얘기해 보세요.",
    };
  if (/조립|뜨개|도예|프라모델|자수/u.test(line))
    return {
      opener: "다음에 하나 고른다면 어떤 걸 만들어 보고 싶어요?",
      reply:
        "크기나 색, 완성된 모습 중에 제일 끌리는 걸 알려 주세요. 해본 적이 없어도 상상만으로 충분해요.",
    };
  return null;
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
    return "여행 얘기가 나오면 가 보고 싶은 곳에서 해 보고 싶은 일을 들려주세요. “거기서 딱 하루가 생기면 뭘 하고 싶으세요?” 하고 물어봐도 좋아요.";
  if (/요리|레시피/u.test(text))
    return "요리 얘기엔 내 시행착오를 먼저 살짝 꺼내 보세요. 상대도 잘한 얘기만 골라 할 필요가 없어져요.";
  if (/식당|가게|맛집|음식|메뉴/u.test(text))
    return "가게 이름이 나오면 “처음 가는 사람한테 딱 하나만 추천한다면요?” 하고 물어보세요. 맛이 궁금한 이유도 한마디 보태고요.";
  if (/쉬는 날|휴일|주말/u.test(text))
    return "쉬는 날 눈을 뜨면 맨 먼저 하는 일부터 얘기해 보세요. “알람 없이 푹 자는 쪽이에요, 아침부터 나가는 쪽이에요?” 하고 물어봐도 좋아요.";
  return null;
}

export type ProfileCoachingSource = { id: string; label: string; text: string };
type SourceInputs = Pick<
  ProfileInterviewV3Data,
  "answers" | "choices" | "choiceCustom" | "followups" | "publicIds" | "episode"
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
  const marker = data.episode;
  const key = marker?.section;
  const text = key && answers[key];
  const split = text?.indexOf("\n") ?? -1;
  const paired = marker && marker.openingLength > 0 && marker.openingLength === split;
  const detail = paired ? text?.slice(split + 1).trim() : "";
  if (key && text && paired && (!detail || isProfileFiller(detail))) {
    answers[key] = text.slice(0, split);
  }
  const hasDetail =
    marker &&
    text &&
    (marker.rhythm
      ? marker.openingLength === 0 && choices.rhythm?.includes(marker.rhythm)
      : paired && detail && !isProfileFiller(detail));
  return {
    answers,
    choices,
    choiceCustom,
    followups,
    publicIds: sources.map((s) => s.id),
    ...(hasDetail
      ? {
          episode: {
            section: marker.section,
            ...(marker.version === 2 ? { version: 2 as const } : {}),
            ...(marker.rhythm ? { rhythm: marker.rhythm } : {}),
          },
        }
      : {}),
  };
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
