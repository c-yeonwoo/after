import type { MatchingFunnel as Funnel } from "./admin";

export function matchingHint(f: Funnel) {
  const { female, male } = f.population;
  if (!female.eligible || !male.eligible) {
    if ((!female.eligible && female.pending) || (!male.eligible && male.pending))
      return "검수 대기 중인 사진을 먼저 확인하세요.";
    if (!female.eligible && !male.eligible) return "아직 소개 가능한 회원이 없어요.";
    const missing = !female.eligible ? "여성" : "남성";
    return (!female.eligible ? female : male).total
      ? missing + " 회원의 가입·심사 상태를 확인하세요."
      : missing + " 회원을 초대하면 첫 소개를 시작할 수 있어요.";
  }
  if (!f.likes)
    return f.seen
      ? "소개를 본 뒤 보낸 호감이 아직 없어요."
      : "아직 여성 회원에게 노출된 후보가 없어요.";
  if (f.pool) return "검토할 호감 " + f.pool + "건이 있어요.";
  if (f.area) return "만날 수 있는 지역이 겹치지 않는 호감이 있어요.";
  return "새로 검토할 호감이 없어요. 큐레이션에서 제외 사유를 확인하세요.";
}
