/**
 * 소개 이유를 저장하기 전에 다시 읽어 볼 점. 저장을 막지는 않는다.
 *
 * 두 회원이 같은 문장을 읽고, 남성은 상대의 이름을 보기 전에 먼저 읽는다.
 */
export function pairReasonWarnings(text: string, names: (string | null | undefined)[]): string[] {
  const words = text.trim();
  if (!words) return [];
  const warnings: string[] = [];
  const named = names
    .flatMap((name) => {
      const full = name?.trim() ?? "";
      // 세 글자 이상인 한글 이름은 성을 뺀 이름도 찾는다.
      return /^[가-힣]{3,4}$/u.test(full) ? [full, full.slice(-2)] : [full];
    })
    .filter((name) => name.length >= 2);
  if (named.some((name) => words.includes(name)))
    warnings.push("이름이 들어 있어요. 남성은 이름을 보기 전에 이 문장을 먼저 읽어요.");
  if (
    /호감|관심을?\s*(?:보|표현|보내)|마음에\s*[들든드]|좋다고|만나고\s*싶어\s*(?:하|했)|먼저\s*(?:연락|다가|고르|골|선택|보고|관심)|기다리고\s*(?:있|계)|궁금해\s*(?:하|했)/u.test(
      words,
    )
  )
    warnings.push(
      "상대의 호감을 짐작하게 할 수 있는 표현이에요. 두 분이 같은 문장을 읽으니 다시 확인해 주세요.",
    );
  if (/궁합|잘\s*(?:맞|어울)|이상형|운명|천생연분|\d+\s*(?:점|%|퍼센트)/u.test(words))
    warnings.push("두 분이 잘 맞는다고 단정하는 표현이에요. 두 분이 직접 적은 내용만 써 주세요.");
  return warnings;
}
