/** Public product rules. No private profile, other person's response or execution tools. */
export const serviceGuides = {
  feedback_visibility:
    "상대는 내가 쓴 후기를 볼 수 없어요. 다시 만나고 싶은 마음도 한쪽만 원하면 전해지지 않아요. 두 분 모두 원할 때만 다음 약속을 제안해요.",
  block_visibility:
    "차단하면 서로 다시 소개되지 않고 진행 중인 대화와 약속도 끝나요. 차단은 되돌릴 수 없고, 이미 본 내용까지 회수할 수는 없어요.",
  employer_visibility:
    "가입에 쓴 이메일은 상대에게 보이지 않아요. 직업이나 공개 소개글에 직접 적은 회사명은 상대가 볼 수 있으니 공개 프로필을 확인해 주세요.",
  ticket_return:
    "상대가 거절하거나 24시간 안에 답하지 않으면 사용한 만남 티켓이 원래 만료일로 돌아와요. 프로필을 여는 데 쓴 소개 티켓은 돌아오지 않아요.",
  ticket_open:
    "유료 소개는 프로필을 열 때 소개 티켓 1장을 써요. 무료로 표시되면 티켓을 쓰지 않아요. 열기 전 버튼에서 확인할 수 있어요.",
  intro_reason:
    "지금 볼 수 있는 소개가 있다면 소개 카드에서 두 분이 공개한 답변과 소개 이유를 함께 확인할 수 있어요. 확인되지 않은 공통점을 지어내지는 않아요.",
  preference:
    "원하는 조건이 상대의 평소 생활에 관한 건가요, 첫 만남 방식에 관한 건가요? 지금 말씀만으로 소개 조건이 바뀌지는 않아요.",
  time_change:
    "약속 상세에서 새 시간을 제안해 주세요. 상대가 수락해야 바뀌고, 그전에는 원래 약속이 유지돼요.",
} as const;
export type Guide = keyof typeof serviceGuides;

export function guideIntent(text: string): Guide | undefined {
  const t = text.replace(/\s/gu, "");
  if (/차단/.test(t) && /노출|프로필|보여|보이|대화|어떻게돼|볼수|다시소개/.test(t))
    return "block_visibility";
  if (/신고|차단|고객센터|고객지원/.test(t)) return;
  if (/티켓/.test(t) && /거절|무응답|답이없|응답하지|돌아|돌려|복구|반환/.test(t))
    return "ticket_return";
  if (/환불|취소|결제해|구매해/.test(t)) return;
  if (/티켓/.test(t) && /열면|열때|열려면|열람|프로필.*(?:열|봐|보면)/.test(t))
    return "ticket_open";
  if (
    /후기|다시만나|한번더|두번째|재만남|애프터(?:신청|의사|요청)/.test(t) &&
    /볼수|보여|보이나|보이|알게|알아|상대.*알|공개|비밀|전해|전달|나만|한쪽만/.test(t)
  )
    return "feedback_visibility";
  if (
    /회사명|회사이름|직장명|직장이름|회사메일|회사이메일/.test(t) &&
    /누가|상대|보여|볼수|공개|노출/.test(t)
  )
    return "employer_visibility";
  if (
    /소개(?:한|해준|시킨)?이유|추천이유|왜.*(?:골랐|고른|선택했|추천|소개했|매칭했)|어떤점.*(?:맞|어울)/.test(
      t,
    )
  )
    return "intro_reason";
  if (
    /(?:다음|앞으로|이상형|선호|조건).*(?:사람|분을|분이|상대|분으로).*(?:소개|만나|좋겠|원해|원하)/.test(
      t,
    )
  )
    return "preference";
  if (
    /약속|일정/.test(t) &&
    /시간|날짜/.test(t) &&
    /바꾸|바꿔|변경|미루|미뤄/.test(t) &&
    !/말고|그대로|안바|사진|프로필|티켓|소개글/.test(t)
  )
    return "time_change";
}

/** These are basic tips when personalised generation is unavailable, never claims of a real send. */
export function offlineAdvice(text: string): string | undefined {
  const t = text.normalize("NFKC").replace(/\s/gu, "");
  if (/늦을|늦어|지각|늦겠/.test(t) && /보내|보낼|말해|알려|문자|연락|써줘/.test(t)) {
    const delay = t.match(/(?<!\d)([1-9]\d?)분(?:정도|쯤|가량)?(?:늦|지각|정도)/)?.[1];
    return (
      "“약속보다 " +
      (delay ? delay + "분 정도 " : "조금 ") +
      "늦을 것 같아요. 기다리게 해서 죄송해요. 시간 괜찮으세요?” 이렇게 먼저 알려보세요."
    );
  }
  if (
    /(거절|거절하고|인연이아|마음이없|그만만나|끝내고)/.test(t) &&
    /문자|문구|메시지|카톡|써줘|말하|말해|어떻게|정중/.test(t)
  )
    return "“시간 내주셔서 감사합니다. 저는 더 만나기는 어려울 것 같아요. 좋은 인연 만나시길 바랄게요.” 이유를 길게 덧붙이지 않아도 괜찮아요.";
  if (/답장?이?없|읽씹|읽고.*(?:답|연락)|연락이안|답장이안/.test(t))
    return "기다리다 보면 마음이 쓰이죠. 답이 늦다는 것만으로 이유를 알기는 어려워요. 거절 의사가 없었다면 가볍게 한 번만 안부를 묻고, 답이 없으면 더 보내지 않는 게 좋아요.";
  if (/취소|약속.*미뤘|펑크/.test(t))
    return "기대했던 약속이 바뀌면 서운할 수 있어요. 마음을 짐작하기보다 “다음엔 편한 날을 먼저 알려주실래요?”라고 물어보고, 계속 미뤄진다면 더 기다리지 않아도 돼요.";
  if (/신발|운동화|구두|스니커즈|부츠|로퍼|샌들/.test(t))
    return "조금이라도 걸을 예정이면 발에 익은 깔끔한 운동화가 좋아요. 격식 있는 식당이라면 편한 로퍼도 잘 어울려요.";
  if (/적극적|부담.*(?:줄까|될까)/.test(t))
    return "처음엔 호감만 전해도 괜찮아요. 서로 대화를 나누게 되면 “다음에 커피 한 잔 할까요?”처럼 짧게 물어보세요. 상대도 부담 없이 선택할 수 있어요.";
  if (/거절당|차일까|거절할까|겁나|다가가고/.test(t))
    return "마음이 갈수록 조심스러워지죠. 길게 고백하기보다 “이번 주에 커피 한 잔 어때요?”처럼 짧게 제안하고 상대가 편하게 선택할 수 있게 해보세요.";
  if (/(?:집|쉬|휴식|집순|집돌).*(재미없|심심|지루|별로)/.test(t))
    return "집에서 쉬는 시간도 좋은 이야기예요. ‘집에서 쉴 때 제일 좋은 순간은 …’ 뒤에 실제로 좋아하는 걸 하나만 붙이면 상대가 질문하기 쉬워져요.";
}
