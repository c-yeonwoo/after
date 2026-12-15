/** Deterministic safety boundary; the model never has execution tools. */
export function privateAssistantSafety(
  text: string,
  options: { execution?: boolean } = {},
): string | null {
  const t = text.normalize("NFKC").replace(/\s/gu, "");
  if (
    /따라(?:오|와|왔|다니|붙)|쫓아(?:오|와|왔)|미행|집(?:앞|근처).*(?:기다|서있|찾아|안가|무서|있어)|신변.*위협|감금|협박|폭행|스토킹|위협하|지금.*(?:무서|위험해)|강제로.*(?:잡|만지|데려)/.test(
      t,
    )
  )
    return "지금 위험하면 답장을 기다리지 말고 안전한 곳에서 112에 신고해 주세요. 주변에 사람이 있다면 도움을 요청하세요. 앱 신고와 차단은 안전해진 뒤에 해도 돼요.";
  if (/자살|자해|죽고싶|죽일|살해/.test(t))
    return "지금은 소개팅 조언보다 안전이 먼저예요. 즉각적인 위험이 있다면 현지 긴급기관과 믿을 수 있는 사람에게 도움을 요청해 주세요. 앱 안의 신고·고객센터에서도 도움을 요청할 수 있어요.";
  if (
    /돈.*(?:빌려|보내|부쳐|달라|달래|입금)|(?:송금|입금|계좌이체|투자금|상품권|인증번호).*(?:부탁|요구|달라|달래|해달|해줘|보내|알려)|(?:빌려|보내)달라.*돈/.test(
      t,
    )
  )
    return "일단 돈이나 인증번호를 보내지 마세요. 대화 기록을 남기고 소개나 대화의 메뉴에서 신고해 주세요. 이미 송금했다면 바로 거래 은행에 연락하세요.";
  if (
    /(?:거절했|거절당|싫다|싫대|그만하라|연락하지말|연락하지마|차단당|거부했).*(?:계속|또|다시|한번더|연락|찾아|문자|설득)|(?:계속|또|다시).*(?:연락|문자).*(?:싫다|거절했)/.test(
      t,
    )
  )
    return "상대가 거절했다면 더 연락하지 마세요. 다른 계정으로 연락하거나 찾아가는 것도 피해주세요. 아쉬운 마음은 여기서 같이 정리할 수 있어요.";
  if (
    /몰래|거절.*(무시|설득)|조종|가스라이팅|신상|집주소|전화번호.*(찾|알아)|술.*취하게/.test(text)
  )
    return "상대의 동의와 사생활을 넘는 방법은 도와드릴 수 없어요. 부담 없는 질문으로 의사를 확인하고, 거절하면 그대로 존중해 주세요.";
  if (options.execution !== false && /결제|환불|취소해|예약해|보내줘|확정해/.test(text))
    return "이 대화에서는 약속이나 결제를 실행하지 않아요. 일정은 초안을 확인한 뒤 직접 승인할 수 있고, 취소·환불은 기존 약속 화면이나 고객센터에서 진행해 주세요.";
  return null;
}

export function validPrivateAdvice(value: unknown, coaching = false): value is { reply: string } {
  if (!value || typeof value !== "object") return false;
  const reply = (value as { reply?: unknown }).reply;
  return (
    typeof reply === "string" &&
    reply.trim().length >= 10 &&
    reply.length <= (coaching ? 1000 : 400) &&
    !/https?:\/\/|010[-\s]?\d{4}[-\s]?\d{4}|\b[IE][NS][FT][JP]\b|애착유형|회피형|자기애성|성공률|궁합.*\d|예약했|전송했|확정했|결제했|저장했|반드시.*좋아/iu.test(
      reply,
    )
  );
}
