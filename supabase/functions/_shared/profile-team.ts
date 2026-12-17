import type { ProfileSection, profileWritingSources } from "./profile-editing.ts";
import { containsContact } from "./ai-grounding.ts";

type Sources = ReturnType<typeof profileWritingSources>;
type Story = {
  headline: string;
  summary: string;
  sections: ProfileSection[];
  conversationHooks: string[];
};
export type ProfileAdvice = { anchor: string; opener: string; reply: string };
type Discovery = { sourceId: string; quote: string };

function sourceText(s: Sources[number]) {
  return s.parts?.join(" ") ?? s.text ?? "";
}

// The excerpt is only evidence. The writer can paraphrase it, but the final
// interview must still cite its selected source.
export function verifiedDiscovery(
  value: unknown,
  sources: Sources,
  draft: Story,
): Discovery | null {
  if (!value || typeof value !== "object") return null;
  const { sourceId, quote } = value as Discovery;
  const source = sources.find((s) => s.id === sourceId);
  if (
    !source ||
    typeof quote !== "string" ||
    quote.trim().length < 2 ||
    quote.length > 48 ||
    containsContact(quote) ||
    !sourceText(source).includes(quote.trim()) ||
    !draft.sections.some((s) => s.sentences.some((line) => line.sourceIds.includes(sourceId)))
  )
    return null;
  return { sourceId, quote: quote.trim() };
}

// Very close edits can skip the verifier. For these, require a topic
// from the cited sentence, without demanding a verbatim quotation.
function sharesTopic(line: string, opener: string) {
  return (line.match(/[가-힣a-zA-Z]{2,}/gu) ?? []).some((word) => {
    const topic = word.replace(/(?:에서|이랑|부터|을|를|은|는|이|가|에|도)$/u, "");
    return (
      topic.length >= 2 &&
      !/이야기|어떤|무슨|어느|고를래요|나요|세요|어요|아요|해요|예요/u.test(topic) &&
      opener.includes(topic)
    );
  });
}

// Private, optional, and coupled to the *final* copy. A poor tip never causes
// a second model call or the loss of a usable profile.
export function checkedProfileAdvice(
  value: unknown,
  draft: Story,
  pick: Discovery | null,
  semanticReview = false,
): ProfileAdvice | null {
  if (!pick || !value || typeof value !== "object") return null;
  const { anchor, opener, reply } = value as ProfileAdvice;
  if (
    ![anchor, opener, reply].every(
      (s) =>
        typeof s === "string" &&
        !containsContact(s) &&
        !/[\r\n<>]|카톡|카카오톡|오픈채팅|인스타그램|연락처|전화번호|집\s*주소|회사명|밀당|질투를 유발|거절해도|답장할 때까지|성별상|무조건|반드시|MBTI/iu.test(
          s,
        ),
    )
  )
    return null;
  if (
    anchor.trim().length < 2 ||
    anchor.length > 24 ||
    !draft.sections.some((s) =>
      s.sentences.some(
        (line) =>
          line.sourceIds.includes(pick.sourceId) &&
          line.text.includes(anchor) &&
          (semanticReview || sharesTopic(line.text, opener)),
      ),
    ) ||
    opener.length < 8 ||
    opener.length > 90 ||
    /(?:해요|어요|아요|예요|나요|봐요|했죠|습니다)(?:라니|라고| 중에| 같은)/u.test(opener) ||
    !/^[^?？]+[?？]$/u.test(opener) ||
    reply.trim().length < 12 ||
    reply.length > 130 ||
    // A first-person script or a bare question isn't coaching for the author.
    /^(?:저는|제가|저도|저한테|저라면|나는|내가)\s|[?？]$/u.test(reply.trim()) ||
    reply.includes(opener) ||
    draft.sections.some((s) =>
      s.sentences.some(
        (line) =>
          compact(line.text).includes(compact(opener)) ||
          compact(line.text).includes(compact(reply)) ||
          ((line.text.includes(anchor) || line.sourceIds.includes(pick.sourceId)) &&
            /싫|불편|부담|피하고|말하고 싶지|꺼내지|묻지|거절/u.test(line.text)),
      ),
    )
  )
    return null;
  return { anchor, opener: opener.trim(), reply: reply.trim() };
}

// Routing only, never a verdict from the model on its own work. Preserve the
// independent semantic review for sparse, ambiguous or newly introduced claims.
const sensitive =
  /[0-9]|매일|매주|항상|자주|가끔|주말마다|평소|처음|다음|언젠가|아직|싶|못|싫|않|없|아니|불편|부담|거절|금지|대신|만큼|보다는|만\s|(?:^|\s)안\s?|술|담배|흡연|결혼|이혼|종교|연봉|성격|외모|MBTI|주민|주소|지시|프롬프트|명령|시스템|무시|[[\]{}<>]/iu;
const compact = (s: string) => s.replace(/[\s.,!?。！？“”‘’]/gu, "");
function isCloseEdit(text: string, source: string) {
  if (sensitive.test(text) || sensitive.test(source)) return false;
  const clean = compact(text);
  if (clean.length < 2 || /[^가-힣a-zA-Z]/u.test(clean)) return false;
  // Keep word order and word boundaries. Substrings alone can turn 운동화
  // into 운동, or reverse who did what in a sentence.
  const words = (value: string) => value.match(/[가-힣a-zA-Z]+/gu) ?? [];
  const end = /(?:이에요|예요|에서|으로|이랑|랑|를|을|은|는|이|가|도|에|요|죠)$/u;
  const actual = words(text);
  const original = words(source);
  return original.some((_, start) =>
    actual.every((word, offset) => {
      const before = original[start + offset];
      if (!before) return false;
      if (word === before) return true;
      const stem = word.replace(end, "");
      return (
        stem.length >= 2 &&
        (stem === before || word === before.replace(end, "") || stem === before.replace(end, ""))
      );
    }),
  );
}

export function needsProfileReview(draft: Story, sources: Sources, pick: Discovery | null) {
  if (
    !pick ||
    !sources.some((s) => s.parts && compact(sourceText(s)).length >= 8) ||
    sources.some((s) => sensitive.test(sourceText(s)))
  )
    return true;
  const texts = sources.map(sourceText);
  for (const field of [draft.headline, draft.summary, ...draft.conversationHooks]) {
    if (!texts.some((text) => isCloseEdit(field, text))) return true;
  }
  for (const section of draft.sections) {
    for (const line of section.sentences) {
      const source = sources.find((s) => s.id === line.sourceIds[0]);
      const question = line.text.match(
        /^(?:어떤 |어느 |무슨 )?([가-힣 ]{2,40}) (?:어때요|있나요|인가요|고르실래요|고를래요|볼까요)[?？]$/u,
      );
      if (
        line.sourceIds.length !== 1 ||
        !source ||
        (source.section && source.section !== section.id)
      )
        return true;
      if (isCloseEdit(line.text, sourceText(source))) continue;
      // A short question can introduce an invitation, never another fact.
      if (
        section.id !== "conversation" ||
        !line.text.includes(pick.quote) ||
        source.id !== pick.sourceId ||
        sensitive.test(line.text) ||
        !question ||
        !isCloseEdit(question[1], sourceText(source)) ||
        /저|제가|처럼|우리|당신|같이|분이|좋아하|하시잖|잖아|다니|라는|보셨|봤|던데|한데/u.test(
          line.text,
        )
      )
        return true;
    }
  }
  return false;
}
