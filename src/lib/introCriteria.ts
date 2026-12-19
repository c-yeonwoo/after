// Separate from public profile signals, interview drafts and LLM inputs.
export const criteriaFields = [
  {
    id: "marriage",
    title: "결혼에 대한 생각",
    choices: {
      soon: "좋은 분을 만나면 1~2년 안에",
      later: "2년보다 더 여유 있게",
      open: "아직 생각 중",
      no: "결혼 생각 없음",
    },
  },
  {
    id: "age",
    title: "나이",
    partnerOnly: true,
    choices: { younger: "연하", same: "동갑", older: "연상" },
  },
  { id: "smoking", title: "흡연", partnerOnly: true, choices: { none: "비흡연" } },
  {
    id: "drinking",
    title: "음주",
    partnerOnly: true,
    choices: { none: "마시지 않음", light: "안 마시거나 가끔", together: "가끔 또는 즐기는 편" },
  },
  {
    id: "care",
    title: "마음을 표현하는 방식",
    softOnly: true,
    choices: {
      listen: "이야기 잘 들어주기",
      space: "혼자 쉴 시간 주기",
      small: "사소한 것 챙기기",
      checkin: "짧게라도 안부 묻기",
    },
  },
  {
    id: "exercise",
    title: "운동",
    choices: { enjoy: "운동을 즐겨요", not_for_me: "운동은 취향이 아니에요" },
  },
  { id: "nightlife", title: "클럽·파티", choices: { quiet: "즐기지 않아요", party: "즐겨요" } },
  { id: "tattoo", title: "타투", choices: { none: "타투 없음", yes: "타투 있음" } },
  {
    id: "style",
    title: "옷차림",
    softOnly: true,
    choices: { neat: "단정한", casual: "편안한", sporty: "스포티한", classic: "클래식한" },
  },
] as const;

type Field = (typeof criteriaFields)[number];
export type CriteriaKey = Field["id"];
export type Section = "traits" | "wants";
type Answers = Partial<Record<CriteriaKey, string>>;
export type Criteria = {
  revision: number;
  confirmedAt: string | null;
  due: boolean;
  traits: Answers;
  wants: Answers;
  must: CriteriaKey[];
};

export function canRequire(field: Field) {
  return !("softOnly" in field);
}

export function matchesSection(field: Field, section: Section) {
  return section === "wants" || !("partnerOnly" in field);
}

export function criteriaLines(data: Criteria, section: Section, required = false) {
  return criteriaFields.flatMap(({ id, title, choices }) => {
    const value = data[section][id];
    if (!value || (section === "wants" && required !== data.must.includes(id))) return [];
    const label = (choices as Record<string, string>)[value];
    return label ? [{ id, title, label }] : [];
  });
}

export function choose(data: Criteria, section: Section, id: CriteriaKey, value: string): Criteria {
  const field = criteriaFields.find((f) => f.id === id);
  if (!field || !matchesSection(field, section) || !Object.hasOwn(field.choices, value))
    return data;
  const answers = { ...data[section] };
  if (answers[id] === value) delete answers[id];
  else answers[id] = value;
  // A changed answer must never silently become a new deal-breaker.
  return {
    ...data,
    [section]: answers,
    must: section === "wants" ? data.must.filter((k) => k !== id) : data.must,
  };
}

export function toggleRequired(data: Criteria, id: CriteriaKey): Criteria {
  const field = criteriaFields.find((f) => f.id === id);
  if (!field || !canRequire(field) || !data.wants[id]) return data;
  return {
    ...data,
    must: data.must.includes(id) ? data.must.filter((k) => k !== id) : [...data.must, id],
  };
}

export function hasAnswers(data: Criteria) {
  return Object.keys(data.wants).length + Object.keys(data.traits).length > 0;
}
