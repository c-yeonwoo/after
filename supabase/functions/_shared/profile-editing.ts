type Fact = { text: string; sourceIds: string[] };
type Source = { id: string; question: string; text: string; public: boolean };
export type ProfileSection = { id: string; sentences: Fact[] };

// Only discard standalone non-answers. "술은 몰라도 커피는 좋아요" still
// carries information, as do explicit refusals and uncertainty about a plan.
export function isProfileFiller(text: string) {
  return /^(?:음+|그냥(?:요|이요)?|몰라(?:요)?|몰루|몰(?:겠음|겠어요)|모름|잘모르겠(?:어|어요|습니다)|아무거나(?:요)?|암거나|글쎄(?:요)?|패스|[ㅋㅎ]+)$/u.test(
    text.replace(/[\s.。!?,~…]/gu, ""),
  );
}

// Keep one confirmation row per answer, even when the model splits a contrast
// into multiple facts. Never mix an answer with a fact from another source.
export function profileUnderstanding(sources: Source[], facts: Fact[]): Fact[] {
  const rows = sources
    .filter((s) => s.id.startsWith("answer:") && !isProfileFiller(s.text))
    .map(({ id, text }) => {
      const parts = facts
        .filter((f) => f.sourceIds.length === 1 && f.sourceIds[0] === id)
        .map((f) => f.text.trim())
        .filter(Boolean);
      const unique = [...new Set(parts)];
      const joined = unique.join(" ");
      // A short multi-sentence answer can lose the whole second half in a
      // single extracted fact. Show it intact rather than clipping a qualifier.
      const useOriginal =
        !joined ||
        joined.length > 160 ||
        (text.length <= 160 && splitAnswer(text).length > unique.length);
      return { text: useOriginal ? text : joined, sourceIds: [id] };
    });
  const useful = new Set(sources.filter((s) => !isProfileFiller(s.text)).map((s) => s.id));
  return (
    rows.length ? rows : facts.filter((fact) => fact.sourceIds.every((id) => useful.has(id)))
  ).slice(0, 3);
}

function splitAnswer(text: string) {
  return text
    .split(/(?<=[.!?。！？])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Both writing passes and both reviews use exactly the same public material.
// Client-supplied paraphrases can be stale or quote a now-private answer.
export function profileWritingSources(material: Source[]) {
  return material
    .filter(
      (s) => s.public && !/^choice:(contact|planning):/u.test(s.id) && !isProfileFiller(s.text),
    )
    .map(({ id, question, text }) =>
      id.startsWith("answer:")
        ? { id, section: id.slice("answer:".length), question, parts: splitAnswer(text) }
        : { id, question, text },
    );
}

// The verified text may include several separate reader prompts. Only take
// away an extra prompt, never a claim, a new source or the member's own words.
export function trimExtraQuestions(
  sections: ProfileSection[],
  sources: ReturnType<typeof profileWritingSources>,
) {
  const key = (text: string) => text.replace(/[\s.!?。！？,]/gu, "");
  const hasQuestion = (line: Fact) => /[?？]$/u.test(line.text.trim());
  const last = sections.find((s) => s.id === "conversation");
  if (!last?.sentences.some(hasQuestion)) return sections;
  const isOriginal = (line: Fact) =>
    sources.some(
      (s) =>
        line.sourceIds.includes(s.id) &&
        (s.parts ?? [s.text ?? ""]).some((text) => key(text) === key(line.text)),
    );
  const keep =
    last.sentences.find((line) => hasQuestion(line) && isOriginal(line)) ??
    last.sentences.filter(hasQuestion).at(-1);
  return sections.map((s) => {
    const extra = s.sentences.at(-1);
    if (
      !extra ||
      extra === keep ||
      !hasQuestion(extra) ||
      isOriginal(extra) ||
      !/^[^.!?。！？]+[?？]$/u.test(extra.text.trim()) ||
      !/(?:세요|나요|셨어요|실래요|볼까요|예요)[?？]$/u.test(extra.text.trim())
    )
      return s;
    const earlier = s.sentences.slice(0, -1);
    const used = new Set(earlier.flatMap((line) => line.sourceIds));
    return earlier.length && extra.sourceIds.every((id) => used.has(id))
      ? { ...s, sentences: earlier }
      : s;
  });
}

export const PROFILE_ISSUES = [
  "unsupported",
  "meaning_changed",
  "missing_detail",
  "wrong_source",
  "privacy",
  "headline_routine",
  "duplication",
  "format",
] as const;
type Finding = { sectionId: string; reasonCode: string; correction: string };

type Draft = {
  sections: ProfileSection[];
  headline: string;
  summary: string;
  conversationHooks: string[];
};

// Do not let a correction to one line replace an unrelated, already good
// anecdote. Unknown/global findings require a full rewrite. The combined
// candidate must still pass the same structural and semantic checks.
export function applyProfileRepair(before: Draft, next: Draft, findings: Finding[]): Draft {
  const fields = new Set(findings.map((f) => f.sectionId));
  const ids = new Set([...before.sections, ...next.sections].map((s) => s.id));
  const known = new Set([...ids, "sections", "headline", "summary", "conversationHooks"]);
  if ([...fields].some((id) => !known.has(id))) return next;
  const byId = (id: string) => (fields.has(id) ? next : before).sections.find((s) => s.id === id);
  return {
    headline: fields.has("headline") ? next.headline : before.headline,
    summary: fields.has("summary") ? next.summary : before.summary,
    conversationHooks: fields.has("conversationHooks")
      ? next.conversationHooks
      : before.conversationHooks,
    sections: fields.has("sections")
      ? next.sections
      : ["daily_life", "getting_closer", "conversation"].flatMap((id) => byId(id) ?? []),
  };
}

// One authoritative verdict. A malformed response never means approval.
export function profileReview(
  result: unknown,
  sources: ReturnType<typeof profileWritingSources>,
  sections: ProfileSection[],
  headline = "",
) {
  if (
    !result ||
    typeof result !== "object" ||
    !("findings" in result) ||
    !Array.isArray(result.findings) ||
    Object.keys(result).length !== 1 ||
    !result.findings.every(
      (f) =>
        f &&
        typeof f.sectionId === "string" &&
        f.sectionId.trim() &&
        PROFILE_ISSUES.includes(f.reasonCode) &&
        typeof f.correction === "string" &&
        f.correction.trim(),
    )
  ) {
    return null;
  }
  const findings: Finding[] = [...result.findings];
  const compact = (text: string) => text.replace(/[\s.,!?。！？]/gu, "");
  if (
    headline &&
    (/(?:고요|는데요|지만요)[.!…\s]*$/u.test(headline) ||
      sections.some(
        (s) => compact(s.sentences.map((line) => line.text).join(" ")) === compact(headline),
      ))
  ) {
    findings.push({
      sectionId: "headline",
      reasonCode: "format",
      correction:
        "본문 한 줄을 그대로 옮기거나 말을 끊지 말고, 기억에 남을 대목을 한 줄로 완결해 주세요.",
    });
  }
  const answers = sources.flatMap((s) => {
    if (!s.parts) return [];
    const original = compact(s.parts.join(" "));
    if (original.length < 12 || /\[(연락처|이메일|링크)\]/u.test(original)) return [];
    const section = sections.find((item) => item.id === s.section);
    if (!section?.sentences.some((sentence) => sentence.sourceIds.includes(s.id))) {
      findings.push({
        sectionId: s.section,
        reasonCode: "missing_detail",
        correction:
          "이 문답의 공개 원문을 근거로 핵심 내용을 살리세요. 연락처나 지시문은 제외하세요.",
      });
    }
    return [{ original, section }];
  });
  // Keep one good line. Changing just one of three copied paragraphs still
  // leaves most of the interview unedited.
  const copies = answers.filter(
    ({ original, section }) =>
      section && compact(section.sentences.map((item) => item.text).join(" ")) === original,
  );
  if (copies.length >= 2) {
    findings.push({
      sectionId: "sections",
      reasonCode: "duplication",
      correction:
        "두 대목 이상이 원문과 같아요. 좋은 한 문장은 살리고 다른 대목은 장면이 먼저 그려지도록 다시 쓰세요.",
    });
  }
  return { pass: findings.length === 0, findings };
}
