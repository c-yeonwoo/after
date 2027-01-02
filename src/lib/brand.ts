import {
  ASSISTANT_FULL_NAME,
  ASSISTANT_NAME,
} from "../../supabase/functions/_shared/assistant-identity";

/**
 * 회원에게 보이는 이름과 소개 문구.
 *
 * 소개하는 쪽은 애프터다. 에피는 글·대화·약속 정리를 돕는 AI 로 소개한다.
 * 코드에 쓰는 이름과 지금 도메인은 여기에 맞추지 않는다.
 */
export const BRAND = {
  name: "애프터",
  nameEn: "after",
  domain: "aftersunset.kr",

  assistantName: ASSISTANT_NAME,
  assistantFullName: ASSISTANT_FULL_NAME,
  tagline: "하루 끝에, 설레는 시작.",
  description: "한 번에 한 사람씩 소개하고, 만날 약속을 정하는 일까지 도와요.",
} as const;

export const AFTER_LIKE_GUIDE =
  "상대가 만남을 요청하면 소개 탭에서 날짜를 보고 결정하세요. 요청이 오지 않은 소개는 따로 알리지 않고, 다음 소개를 이어서 준비해요.";

/** 남성에게 가는 소개는 모두 여성의 호감에서 시작한다(서버: queue must come from the like pool). */
export const LIKED_FIRST_NOTE = "이분이 먼저 프로필을 읽고 호감을 남기셨어요.";

/** 첫 대상(2027-01-02 결정). 나이는 가입에서 막지 않고 문구로만 알린다. */
export const FIRST_AUDIENCE = "강남·역삼·판교에서 일하는 29~37세 직장인";

/** 만남 선호 지역과 역 검색 목록. 가입 자격이나 고정 매칭 구역이 아니다.
 * DB meeting_area_catalog()와 같은 ID를 사용한다. 지역 선택이 겹치는 회원을
 * 소개하되, 신규 모집은 운영 가능한 범위에 집중한다.
 */
export const HUBS = [
  {
    id: "gangnam",
    label: "강남·역삼권",
    detail: "강남 · 역삼 · 선릉 · 삼성",
    available: true,
    /*
      노선으로 묶지 않는다 — 강남·역삼권은 2호선 연속 구간이지만 논현·신논현처럼
      다른 노선의 역도 충분히 이동 가능 범위라, 노선을 전제하면 실제 가능한
      선택지를 오히려 좁힌다.
    */
    stations: [
      "강남",
      "역삼",
      "선릉",
      "삼성",
      "논현",
      "신논현",
      "언주",
      "학동",
      "선정릉",
      "강남구청",
      "삼성중앙",
      "봉은사",
      "청담",
      "압구정",
      "신사",
      "한티",
      "도곡",
      "매봉",
      "양재",
    ],
  },
  {
    id: "pangyo",
    label: "판교권",
    detail: "판교 · 정자 · 서현",
    available: true,
    stations: ["판교", "정자", "서현", "이매", "야탑", "수내", "미금", "모란", "청계산입구"],
  },
  {
    id: "jongno",
    label: "종로권",
    detail: "종로 · 광화문 · 을지로",
    available: true,
    stations: [
      "종각",
      "종로3가",
      "종로5가",
      "광화문",
      "시청",
      "을지로입구",
      "을지로3가",
      "안국",
      "경복궁",
      "서대문",
      "동대문",
    ],
  },
  {
    id: "yeouido",
    label: "여의도권",
    detail: "여의도 · 영등포",
    available: true,
    stations: [
      "여의도",
      "여의나루",
      "샛강",
      "영등포",
      "영등포구청",
      "영등포시장",
      "당산",
      "신길",
      "대방",
      "노량진",
    ],
  },
  {
    id: "seoul",
    label: "서울 그 외 지역",
    detail: "마포 · 성수 · 잠실 등",
    available: true,
    stations: ["홍대입구", "합정", "성수", "건대입구", "잠실", "왕십리", "서울역"],
  },
  {
    id: "gyeonggi",
    label: "경기 그 외 지역",
    detail: "수원 · 안양 · 고양 등",
    available: true,
    stations: ["수원", "광교", "범계", "평촌", "일산", "화정", "구리", "다산"],
  },
  {
    id: "incheon",
    label: "인천",
    detail: "인천 · 송도",
    available: true,
    stations: ["부평", "인천시청", "송도달빛축제공원"],
  },
  { id: "busan", label: "부산", detail: "", available: true, stations: ["서면", "해운대", "광안"] },
  { id: "daegu", label: "대구", detail: "", available: true, stations: ["반월당", "동대구"] },
  { id: "daejeon", label: "대전·세종", detail: "", available: true, stations: ["대전", "시청"] },
  {
    id: "gwangju",
    label: "광주·전남",
    detail: "",
    available: true,
    stations: ["상무", "광주송정"],
  },
  { id: "ulsan", label: "울산·경남", detail: "", available: true, stations: [] },
  { id: "gyeongbuk", label: "경북", detail: "", available: true, stations: [] },
  { id: "gangwon", label: "강원", detail: "", available: true, stations: [] },
  { id: "chungcheong", label: "충북·충남", detail: "", available: true, stations: [] },
  { id: "jeonbuk", label: "전북", detail: "", available: true, stations: [] },
  { id: "jeju", label: "제주", detail: "", available: true, stations: [] },
] as const;

export type HubId = (typeof HUBS)[number]["id"];

/** 만남 장소를 고르는 지역 목록. 가입 자격이나 직장 소재지가 아니다. */
export const OPEN_HUBS = HUBS.filter((h) => h.available);

/** 회원이 직접 고를 수 있는 만남 권역(가입·환경설정 공통). 이미 저장된 다른 지역은
 * 그대로 남고, 운영자는 회원 상세에서 전국 목록으로 바꿀 수 있다.
 * DB open_meeting_areas() 와 같은 값이어야 한다(scripts/check-open-areas.ts). */
export const OPEN_HUB_IDS: readonly HubId[] = ["gangnam", "pangyo"];

/**
 * 만남 티켓 가격 (D 확정: 30,000원).
 * 서버 권위 값은 `ticket_orders.amount` CHECK 와 `create_ticket_order()` 에 있고,
 * 이건 화면 표기 전용이다 — PRD F5 "화면에 가격을 명시한다".
 */
export const MEETING_TICKET_PRICE_KRW = 30000;
export const MEETING_TICKET_PRICE_LABEL = `${MEETING_TICKET_PRICE_KRW.toLocaleString("ko-KR")}원`;

/**
 * 소개 티켓 가격 (v2, 5,000원). 소개 프로필을 **열람**할 때 1장이 쓰이고
 * 돌려받을 수 없다 — 만남 티켓과 성격이 다르므로 상수도 따로 둔다.
 * 서버 권위 값은 ticket_bundle_amount(quantity, kind) 다.
 */
export const INTRO_TICKET_PRICE_KRW = 5000;
export const INTRO_TICKET_PRICE_LABEL = `${INTRO_TICKET_PRICE_KRW.toLocaleString("ko-KR")}원`;

/**
 * 기존 회사 이메일 확인 이력을 분류할 때 쓰는 개인 도메인 목록.
 * 가입·소개 자격을 차단하지 않으며 재직 증명을 뜻하지 않는다.
 */
export const PERSONAL_EMAIL_DOMAINS = [
  "gmail.com",
  "naver.com",
  "daum.net",
  "hanmail.net",
  "kakao.com",
  "nate.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "yahoo.com",
  "protonmail.com",
];

export function isCompanyEmail(email: string) {
  const domain = email.trim().toLowerCase().split("@")[1];
  if (!domain || !domain.includes(".")) return false;
  return !PERSONAL_EMAIL_DOMAINS.includes(domain);
}
