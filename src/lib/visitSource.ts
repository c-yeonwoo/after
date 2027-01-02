export const VISIT_SOURCES = {
  blind: "블라인드",
  instagram: "인스타그램",
  threads: "스레드",
  kakao: "카카오톡",
  naver: "네이버",
  google: "구글",
  friend: "지인 소개",
  direct: "직접 입력·알 수 없음",
  other: "그 밖의 곳",
} as const;
export type VisitSource = keyof typeof VISIT_SOURCES;

const HOSTS: [RegExp, VisitSource][] = [
  [/(^|\.)teamblind\.com$/, "blind"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)threads\.(net|com)$/, "threads"],
  [/(^|\.)naver\.(com|me)$/, "naver"],
  [/(^|\.)google\.(com|co\.kr)$/, "google"],
  [/(^|\.)kakao\.com$/, "kakao"],
];
// 카카오·네이버 로그인에서 돌아온 것은 유입이 아니다.
const LOGIN_HOSTS = /^(kauth|accounts|nid)\./;

/**
 * 어디서 왔는지. 우리가 붙인 표시(`?from=blind` 또는 utm_source)를 먼저 믿고, 없으면
 * 직전 주소의 도메인만 본다. 목록에 없는 값은 원문을 보내지 않고 `other` 로 접는다.
 */
export function visitSource(href: string, referrer: string): VisitSource {
  const url = new URL(href);
  const tag = (url.searchParams.get("from") ?? url.searchParams.get("utm_source"))?.toLowerCase();
  if (tag) return Object.hasOwn(VISIT_SOURCES, tag) ? (tag as VisitSource) : "other";
  let host: string;
  try {
    host = new URL(referrer).hostname;
  } catch {
    return "direct";
  }
  if (host === url.hostname || LOGIN_HOSTS.test(host)) return "direct";
  return HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? "other";
}
