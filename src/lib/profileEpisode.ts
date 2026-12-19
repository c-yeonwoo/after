import { isProfileFiller } from "../../supabase/functions/_shared/profile-editing";
import { sceneQuestion, rhythmQuestion } from "../../supabase/functions/_shared/profile-episode";
import { approvedProfileSignals } from "../../supabase/functions/_shared/profile-signals";
import type { ProfileInterviewV3Data } from "./profileInterviewV3";
import type { StorySectionId } from "./profileStory";

// One optional exchange per interview. The answer stays in the original
// section so editing, autosave and deselecting it have the same privacy scope.
export type EpisodeMarker = {
  section: StorySectionId;
  openingLength: number;
  where: "inline" | "review";
  rhythm?: string;
  /** Missing on saved drafts from the original set of questions. */
  version?: 2;
};

type Material = Pick<
  ProfileInterviewV3Data,
  "answers" | "publicIds" | "choices" | "episode" | "followups"
>;
const sections: StorySectionId[] = ["daily_life", "getting_closer", "conversation"];
const compactLength = (s: string) => s.replace(/\s/gu, "").length;

export function episodePrompt(data: Material, only?: StorySectionId) {
  const saved = data.episode;
  if (
    saved &&
    (only ? saved.section !== only || saved.where !== "inline" : saved.where !== "review")
  )
    return null;
  if (!saved && Object.values(data.followups ?? {}).some((s) => s.trim() && !isProfileFiller(s)))
    return null;
  const allowed = (id: StorySectionId) => data.publicIds.includes("answer:" + id);
  const open = (id: StorySectionId) => {
    const value = data.answers[id] ?? "";
    return saved?.section === id ? value.slice(0, saved.openingLength) : value;
  };
  const ids = sections.filter(
    (id) => allowed(id) && (!only || only === id) && (!saved || saved.section === id),
  );
  // When the user goes straight to review, prefer their own words over a chip.
  if (!only && !saved)
    ids.sort(
      (a, b) =>
        Number(!open(a).trim() || isProfileFiller(open(a))) -
        Number(!open(b).trim() || isProfileFiller(open(b))),
    );
  const brief = (only ? [only] : sections).every(
    (id) => !allowed(id) || compactLength(open(id)) < 17,
  );
  for (const id of ids) {
    const opening = open(id);
    const text = opening.trim();
    if (
      opening.length > 258 ||
      opening.includes("\n") ||
      /[?？]$/u.test(text) ||
      /패스/u.test(text)
    )
      continue;
    const blank = !text || isProfileFiller(text);
    const rhythm = approvedProfileSignals(data.choices, data.publicIds).rhythm ?? [];
    const chosen = saved?.rhythm ?? rhythm[0];
    if (saved?.rhythm && !rhythm.includes(saved.rhythm)) return null;
    const question = blank
      ? id === "daily_life" && chosen
        ? rhythmQuestion([chosen])
        : null
      : sceneQuestion(text, id, saved && saved.version !== 2 ? 1 : 2);
    if (!question) continue;
    const detail = saved ? data.answers[id].slice(opening.length + (opening ? 1 : 0)) : "";
    const marker: EpisodeMarker = {
      section: id,
      ...(!blank && question !== sceneQuestion(text, id, 1) ? { version: 2 as const } : {}),
      openingLength: blank ? 0 : opening.length,
      where: only ? "inline" : "review",
      ...(blank && chosen ? { rhythm: chosen } : {}),
    };
    return {
      question,
      marker,
      opening: blank ? "" : opening,
      detail,
      offered: !!saved,
      expanded: !!detail || brief || !!saved,
      limit: Math.min(120, 300 - opening.length - (opening ? 1 : 0)),
    };
  }
  return null;
}

export function addEpisode(opening: string, detail: string) {
  return [opening, detail].filter(Boolean).join("\n").slice(0, 300);
}
