// Rebuild the question from approved sources on both sides. Never take
// instructions or a free-form question from a client or a stored draft.
export function sceneQuestion(text: string, section = "daily_life", version = 2): string | null {
  if (
    /패스|비밀|건너뛸|생략|싫|싶지\s*않|묻지\s*마|불편|거절|관심\s*없|어려워요|만\s*가능|잔만|별로|부담|피하고|(?:^|\s|[은는을를도가])안(?=\s|[해하했함봐보봤봄읽먹듣걸걷만가갔좋])|[?？]$/u.test(
      text,
    )
  )
    return null;
  if (
    /다시.{0,8}(?:가려|갈래|시작|해보|하고|가고)|재개/u.test(text) &&
    /쉬고|쉬는|그만|중단/u.test(text)
  )
    return "다시 시작하면 제일 반가울 순간이 뭐예요?";
  if (version === 2 && !/못|않|없|모르|모름|아니/u.test(text)) {
    if (/드립|농담|말장난|웃기(?:는|고|기)|유머/u.test(text))
      return "최근에 누군가를 웃게 한 말 한마디, 기억나는 게 있어요?";
    if (/공방|도예|도자기|목공/u.test(text)) return "둘이 공방에 간다면 뭘 만들어 보고 싶어요?";
    if (/동물/u.test(text)) return "동물들의 어떤 모습에 제일 약해요?";
    if (/배려|챙겨|챙기/u.test(text)) return "‘이런 것까지 신경 써줬네’ 싶었던 순간이 있어요?";
    if (/개발자|앱\s*개발|사이드\s*프로젝트/u.test(text))
      return "요즘 만들면서 시간 가는 줄 몰랐던 게 있어요?";
  }
  // A concrete object or shared ritual usually invites a better detail than
  // asking for a feeling. A wish is never treated as a completed experience.
  if (version === 2 && section === "daily_life") {
    if (/언젠가|아직.{0,18}싶|꼭.{0,18}싶/u.test(text) && /직접|배워|가\s?보|해\s?보/u.test(text))
      return "처음엔 뭘 보고 그런 마음이 들었어요?";
    if (!/못|않|없|모르|모름|아니/u.test(text)) {
      if (/사진/u.test(text) && /주고받|서로|나눠|보내/u.test(text))
        return "최근에 주고받은 사진 중에 기억나는 한 장 있어요?";
      if (/간직|책갈피|보관|모으는|모아\s?둔/u.test(text))
        return "그걸 보면 생각나는 날이 있어요? 사소한 것도 좋아요.";
      if (/식물|화분|텃밭|새 잎/u.test(text)) return "최근에 키우면서 발견한 작은 변화가 있어요?";
      if (/놓[쳤친]|실수|깜빡|까먹/u.test(text)) return "그래서 나중엔 어떻게 됐어요?";
    }
  }
  if (/싶어|싶다|싶었|언젠가|해볼까/u.test(text)) return "처음 그 마음이 든 순간이 기억나요?";
  if (/못|않|없|모르|모름|아니/u.test(text)) return null;
  if (section === "getting_closer") {
    if (/배려|챙|기억해/u.test(text)) return "딱 한마디나 작은 행동이 기억에 남은 적이 있어요?";
    if (/조용|한적|북적|식당/u.test(text)) return "둘이 앉을 자리를 고른다면 어떤 자리가 좋을까요?";
    if (/커피|카페/u.test(text)) return "커피 마시다 어떤 얘기가 나오면 시간 가는 줄 모를까요?";
    return "그때 상대가 해주면 반가울 말 한마디가 있어요?";
  }
  if (/사진|찍어|찍혀/u.test(text)) return "기억에 남는 한 장을 고르면 뭐가 담겨 있어요?";
  if (/유튜브|영상|쇼츠|릴스/u.test(text))
    return "친구한테 보내고 싶었던 영상이 있다면 어떤 거예요?";
  if (/강아지|고양이|반려견|반려묘/u.test(text)) return "요즘 제일 웃겼던 행동 하나만 꼽는다면요?";
  if (/야근|퇴근이 늦|늦게 퇴근/u.test(text)) return "긴 하루가 끝나면 나한테 뭘 해주고 싶어요?";
  if (/커피|카페/u.test(text)) return "또 가고 싶어진 카페가 있다면 뭐가 마음에 들었어요?";
  if (/야구|축구|농구/u.test(text)) return "최근에 제일 신났던 순간은 언제였어요?";
  if (/모아|모으|간직|끼워|책갈피|보관/u.test(text))
    return "그걸 다시 봤을 때 뭐가 제일 먼저 떠올랐어요?";
  if (/놓[쳤친]|실수|깜빡|까먹/u.test(text)) return "그 뒤엔 어떻게 됐어요? 딱 한 장면만 궁금해요.";
  if (/식물|화분|키우|기르|새 잎|텃밭/u.test(text)) return "요즘 유난히 눈길이 가는 변화가 있나요?";
  if (/퍼즐/u.test(text)) return "퍼즐을 펼쳐 놓으면 어떤 조각부터 손이 가요?";
  if (/조립|레고|프라모델|뜨개|도예|그림 그리|자수/u.test(text))
    return "시작할 때나 다 끝났을 때, 나만 하는 행동이 있나요?";
  if (/(?:부터|마지막|순서)/u.test(text) && /먹|마시/u.test(text))
    return "그 순서에 이유가 있어요? 그냥 습관이어도 좋아요.";
  if (/식당|먹|간식|빵|디저트|케이크|요리|맛집/u.test(text))
    return "같이 먹는 사람이 신기해할 만한 나만의 방식이 있나요?";
  if (/조조|극장|영화관/u.test(text)) return "영화가 시작되기 전엔 보통 뭘 하세요?";
  if (/영화|드라마|웹툰|소설|독서|넷플|(?:^|\s)책|만화/u.test(text))
    return "다 보고 나서도 문득 떠오르는 장면이 있어요?";
  if (/운동|러닝|수영|요가|헬스|등산|클라이밍/u.test(text))
    return "운동이 끝나면 제일 먼저 뭘 해요?";
  if (/산책|걸어|걷|동네/u.test(text)) return "걷다가 발걸음을 멈추게 되는 게 있어요?";
  if (/음악|노래|밴드|공연|플리/u.test(text)) return "한 곡만 꼽는다면 어떤 순간에 듣는 곡이에요?";
  if (/여행|기차|비행기/u.test(text)) return "여행 가면 꼭 챙기는 나만의 작은 즐거움이 있나요?";
  if (/게임|겜$/u.test(text)) return "하다가 제일 크게 웃은 장면이 있다면요?";
  if (/집|휴식|쉬기|쉬어|쉼|잠|눕|누워/u.test(text))
    return "집에서 이제 좀 쉬는구나 싶은 순간이 언제예요?";
  if (text.replace(/\s/gu, "").length >= 36 || text.split(/\s+/u).length >= 8) return null;
  return section === "conversation"
    ? "이 얘기로 상대에게 딱 하나만 물어본다면요?"
    : "그중 딱 한 장면만 보여 준다면 어떤 순간일까요?";
}

export function rhythmQuestion(rhythm: readonly string[]) {
  if (rhythm.includes("운동하기")) return "운동이 끝나면 제일 먼저 뭘 해요?";
  if (rhythm.includes("동네 돌아보기")) return "동네를 걷다 자꾸 눈길이 가는 건 뭐예요?";
  if (rhythm.includes("취미에 몰입하기")) return "딱 10분만 하려다 시간이 훌쩍 가는 일이 있나요?";
  if (rhythm.includes("혼자 푹 쉬기")) return "집에서 이제 좀 쉬는구나 싶은 순간이 언제예요?";
  if (rhythm.includes("사람 만나기")) return "친한 사람과 만나면 꼭 하는 게 있나요?";
  return null;
}
