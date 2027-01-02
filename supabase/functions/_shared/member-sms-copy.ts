/**
 * 회원 문자 문구.
 *
 * 잠금화면에 그대로 뜨므로 이름·상대·날짜·장소를 넣지 않는다. 자세한 것은 로그인한 화면에서 본다.
 * 한 건이 90바이트(SMS)를 넘지 않게 유지한다 — scripts/check-member-sms.ts 가 확인한다.
 */
export const MEMBER_SMS_KINDS = [
  "intro_delivered",
  "candidates_refilled",
  "meeting_requested",
  "meeting_checkin_reminder",
  "meeting_checkin_final",
] as const;
export type MemberSmsKind = (typeof MEMBER_SMS_KINDS)[number];

const TEXT: Record<MemberSmsKind, string> = {
  intro_delivered: "새 소개가 도착했어요. 편할 때 열어 보세요.\naftersunset.kr/home",
  // 여성에게 가는 소식이다. 누가 소개된 것이 아니라 살펴볼 프로필이 생긴 것이다.
  candidates_refilled: "새로 살펴볼 프로필이 있어요. 편할 때 보세요.\naftersunset.kr/home",
  meeting_requested: "만남 요청이 왔어요. 기한 안에 답해 주세요.\naftersunset.kr/requests",
  meeting_checkin_reminder: "약속이 가까워졌어요. 참석을 확인해 주세요.\naftersunset.kr/home",
  meeting_checkin_final: "지금 참석을 확인하지 않으면 약속이 취소돼요.\naftersunset.kr/home",
};

export const memberSmsText = (kind: MemberSmsKind) => `[애프터] ${TEXT[kind]}`;
