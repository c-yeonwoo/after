import { publicProfileSignals } from "../../supabase/functions/_shared/profile-signals";

// Private view only. Never send the cue to the shared conversation, a model,
// a lock screen or persistent assistant memory.
const starters: Record<string, string> = {
  "영화·드라마": "“요즘 다음 편 기다리는 거 있으세요?”",
  음식: "“요즘 또 가고 싶은 맛집 있으세요?”",
  음악: "“요즘 자주 듣는 노래 있으세요?”",
  여행: "“다시 가고 싶은 여행지가 있어요?”",
  운동: "“요즘 제일 재밌게 하는 운동이 뭐예요?”",
  "요즘 일상": "“요즘 퇴근하고 제일 기다려지는 게 뭐예요?”",
  "하는 일": "“요즘 일하면서 제일 재밌는 게 뭐예요?”",
  "중요하게 생각하는 것": "“주말에 꼭 챙기는 나만의 시간이 있어요?”",
};
export function beforeDateCue(at: string | null, now: number | null, mine: unknown, peer: unknown) {
  if (!at || now === null) return null;
  const left = Date.parse(at) - now;
  if (!(left > 0 && left <= 2 * 3600000)) return null;
  const other = publicProfileSignals(peer);
  const myTopics = publicProfileSignals(mine).topics ?? [];
  const topics = other.topics ?? [];
  const shared = topics.find((t) => myTopics.includes(t));
  const topic = shared ?? topics[0];
  if (topic && starters[topic]) {
    return (
      (shared ? "두 분 다 " : "상대가 ") +
      "‘" +
      topic +
      "’ 이야기를 골랐어요. " +
      starters[topic] +
      " 이렇게 시작해 보세요."
    );
  }
  if (other.first_date?.includes("함께 걷기"))
    return "상대는 걷는 게 편하대요. “이 근처에 좋아하는 산책길 있으세요?” 어때요?";
  if (other.first_date?.includes("짧게 커피"))
    return "커피로 가볍게 시작하고 싶대요. 주문할 때 “평소에 어떤 커피 좋아하세요?” 어때요?";
  return "처음엔 “여기 오는 길은 괜찮으셨어요?” 정도면 충분해요. 내 얘기도 한마디 보태 보세요.";
}
