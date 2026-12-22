import type { Profile } from "./api";
import { validProfileStory, type StorySectionId } from "./profileStory";
import { publicProfileSignals } from "../../supabase/functions/_shared/profile-signals";
import { isProfileFiller } from "../../supabase/functions/_shared/profile-editing";

type Discovery = { detail: string; insight: string; opener: string };

const readings: Record<StorySectionId, [string, string]> = {
  daily_life: [
    "하루를 보내는 모습이 그려져요. 처음 만난 분도 자기 일상을 슬쩍 꺼내기 좋겠어요.",
    "요즘 하루 중에 제일 기다려지는 시간이 언제예요?",
  ],
  getting_closer: [
    "어떨 때 마음이 편해지는지 알려주면, 상대도 첫 만남을 조금 더 편하게 준비할 수 있어요.",
    "처음 만날 때 어디서 얘기하는 게 제일 편해요?",
  ],
  conversation: [
    "이 한마디가 첫 대화의 실마리예요. 먼저 내 얘기를 살짝 들려주고 상대의 이야기도 들어보세요.",
    "요즘 친구들 만나면 무슨 얘기를 제일 많이 해요?",
  ],
};

// Keep the member's words intact. Don't label a passing mention as a preference.
function readScene(detail: string, id: StorySectionId): Discovery {
  const [insight, opener] = readings[id];
  if (/않|싫|별로|못|없|아니|안\s|부담|불편|힘들|어렵|어려|피하|지만|모르/.test(detail))
    return { detail, insight, opener };
  if (
    /(친구|가족|상대|누군가)(?:에게|한테|를 위해|가 좋아할).{0,32}(?:챙겨|보내줘|찍어|선물해|적어둬|기억해)/.test(
      detail,
    )
  )
    return {
      detail,
      insight: "누군가를 떠올리고 그 마음을 행동으로 옮기는 다정함이 보여요.",
      opener: "최근에 친구 생각이 나서 보내준 거 있어요?",
    };
  if (/책방|서점|독서|책을? 읽/.test(detail))
    return {
      detail,
      insight: "책 얘기에서 시작하면 서로 어떤 이야기에 끌리는지 자연스럽게 알 수 있겠어요.",
      opener: "서점에 가면 어느 코너부터 둘러봐요?",
    };
  if (/산책|걸어요|걸으며|걷는|걷다가/.test(detail))
    return {
      detail,
      insight:
        "같이 걸으며 이야기하는 첫 만남이 그려져요. 좋아하는 길 하나를 소개해 봐도 좋겠어요.",
      opener: "요즘 자주 걷는 길 있어요?",
    };
  if (/음악|플레이리스트|노래를? 듣/.test(detail))
    return {
      detail,
      insight: "서로 한 곡씩 골라 들으면 취향 얘기가 금방 시작되겠어요.",
      opener: "요즘 유독 자주 듣는 노래 있어요?",
    };
  if (/영화|드라마|넷플릭스/.test(detail))
    return {
      detail,
      insight:
        "같은 작품도 기억에 남는 장면이 다르잖아요. 한 장면만 꺼내도 서로의 취향이 보일 거예요.",
      opener: "최근에 보고 친구한테도 추천한 거 있어요?",
    };
  return { detail, insight, opener };
}

const firstDates: Record<string, [string, string]> = {
  "짧게 커피": [
    "짧은 커피 한 잔이면 서로 부담 없이 첫인사를 나누기 좋겠어요.",
    "커피는 주로 어떤 걸 드세요?",
  ],
  "함께 걷기": [
    "나란히 걷다 보면 잠깐 말이 끊겨도 풍경이 대화거리가 되겠어요.",
    "같이 걸어보고 싶은 동네가 있어요?",
  ],
  "식사하며 대화": [
    "함께 메뉴를 고르는 것부터 서로의 취향을 알아갈 수 있겠어요.",
    "요즘 또 가고 싶을 만큼 맛있었던 곳 있어요?",
  ],
  "가벼운 술자리": [
    "첫 잔을 고를 때 서로 편한 속도도 함께 물어보면 좋겠어요.",
    "안주는 주로 어떤 걸 좋아하세요?",
  ],
  "활동이나 체험": [
    "같이 무언가 해보면 말보다 먼저 웃을 일이 생길지도 몰라요.",
    "요즘 한번 해보고 싶은 체험 있어요?",
  ],
};

// Deliberately accept only the two public fields. No chat, draft, private preference or remote call.
export function epiDiscovery(
  {
    profile_story: story,
    profile_public_signals,
  }: Pick<Profile, "profile_story" | "profile_public_signals">,
  asOf: string,
): Discovery | null {
  const choices: Discovery[] = [];
  if (validProfileStory(story)) {
    for (const { answer, id } of story.sections) {
      const detail = answer.trim().replace(/\s+/g, " ");
      if (detail.length < 10 || isProfileFiller(detail)) continue;
      choices.push(readScene(detail, id));
    }
  }
  const signals = publicProfileSignals(profile_public_signals);
  if (!choices.length) {
    for (const date of signals.first_date ?? []) {
      const [insight, opener] = firstDates[date] ?? [];
      if (insight && opener) choices.push({ detail: "첫 만남은 " + date, insight, opener });
    }
    for (const value of signals.care ?? []) {
      choices.push({
        detail: "바쁜 날 반가운 배려 · " + value,
        insight:
          "어떤 배려가 편한지 미리 말해주면, 바쁜 날에도 서로 마음을 짐작하느라 애쓰지 않아도 돼요.",
        opener: "바쁜 하루를 보내고 나면 어떻게 쉬는 게 제일 좋아요?",
      });
    }
    for (const topic of signals.topics ?? []) {
      choices.push({
        detail: "나누고 싶은 이야기 · " + topic,
        insight:
          "직접 고른 주제에 요즘 있었던 일 하나만 곁들여 보세요. 상대도 자기 경험을 떠올리기 쉬워요.",
        opener: "요즘 제일 재밌게 빠져 있는 게 뭐예요?",
      });
    }
  }
  if (!choices.length) return null;
  // Rotate at midnight in Korea, not on each refresh.
  const day = Math.floor((Date.parse(asOf) + 9 * 3600000) / 86400000);
  return choices[Number.isFinite(day) ? Math.abs(day) % choices.length : 0];
}
