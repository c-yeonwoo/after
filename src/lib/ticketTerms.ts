export const TICKET_USE = {
  intro: "한 사람의 소개 프로필을 열 때 소개 티켓 1장을 사용해요.",
  meeting: "한 사람에게 날짜와 장소를 제안할 때 만남 티켓 1장을 사용해요.",
} as const;

export const TICKET_RETURN = {
  intro: "프로필을 열면 사용한 소개 티켓은 돌아오지 않아요.",
  meeting:
    "거절·24시간 미응답·상대 사유 취소 시 만남 티켓 1장이 원래 만료일로 돌아와요. 상대가 요청을 아직 읽지 못했다면 운영자가 직접 알리고 3일까지 기다린 뒤 돌려드려요. 현금 환불은 별도예요.",
} as const;

export const TICKET_VALIDITY = "새 티켓은 발급일부터 12개월 동안 사용할 수 있어요.";
