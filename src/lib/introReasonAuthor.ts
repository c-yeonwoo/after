import type { IntroEvidence } from "./api";

/** operator: 운영팀이 직접 쓴 문장. reviewed: 에피 초안을 운영팀이 확인한 문장. */
export type IntroReasonOrigin = "operator" | "reviewed";

/**
 * 이유를 누가, 무엇에서 가져왔는지. 편지·프로필·상세 창이 같은 문구를 쓴다.
 *
 * 이유의 근거가 없으면 null 이다. 화면은 이때 이유 칸을 그리지 않는다.
 */
export function introReasonAuthor(
  evidence: Pick<IntroEvidence, "source" | "reason_origin"> | null | undefined,
): string | null {
  switch (evidence?.source) {
    case "curated":
      return writtenReasonAuthor(evidence.reason_origin);
    case "shared":
      return "두 분의 답에서 찾은 이유";
    case "public":
      return "이분의 답에서 고른 이유";
    case "priority":
      return "고르신 취향에 맞춘 이유";
    case "reading":
      return "에피가 읽은 프로필";
    case "selection":
      return null;
    default:
      return "이분을 소개한 이유";
  }
}

/** 작성 주체를 기록하기 전에 연 소개는 누가 썼는지 알 수 없어, 확인한 사실만 말한다. */
export function writtenReasonAuthor(origin: string | null | undefined): string {
  if (origin === "operator") return "애프터 운영팀이 쓴 소개 이유";
  if (origin === "reviewed") return "에피가 쓰고 운영팀이 확인한 이유";
  return "운영팀이 확인한 소개 이유";
}

/** 에피가 만든 문장에만 에피 표시를 붙인다. */
export function writtenByAssistant(
  evidence: Pick<IntroEvidence, "source" | "reason_origin"> | null | undefined,
): boolean {
  return (
    evidence?.source === "reading" ||
    (evidence?.source === "curated" && evidence.reason_origin === "reviewed")
  );
}
