import {
  PROFILE_CHOICES,
  publicProfileSignals,
  type PublicProfileSignals,
} from "../../../supabase/functions/_shared/profile-signals";
import { Chip } from "./Chip";
import { Button } from "@/components/ui/button";

/** Optional, concrete preferences. Private coordination answers never enter this form. */
export function PublicSignalEditor({
  value,
  previous,
  onChange,
}: {
  value: PublicProfileSignals;
  previous?: unknown;
  onChange: (value: PublicProfileSignals) => void;
}) {
  const selected = publicProfileSignals(value);
  const prior = publicProfileSignals(previous);
  const ids = [
    "relationship_goal",
    "care",
    "rhythm",
    "first_date",
    ...(selected.closeness?.length || prior.closeness?.length ? ["closeness"] : []),
    "topics",
  ];
  return (
    <section aria-labelledby="profile-style-title" className="space-y-5">
      <div>
        <h2 id="profile-style-title" className="text-base font-semibold">
          만남 스타일
        </h2>
        <p className="mt-1 break-keep text-sm leading-relaxed text-muted-foreground">
          선택한 답은 프로필과 에피의 소개에 쓰여요. 모두 건너뛰어도 괜찮아요.
        </p>
      </div>
      {Object.keys(prior).some((id) => !selected[id]?.length) ? (
        <Button size="sm" variant="ghost" onClick={() => onChange({ ...prior, ...selected })}>
          이전에 고른 답 불러오기
        </Button>
      ) : null}
      {ids.map((id) => {
        const q = PROFILE_CHOICES.find((question) => question.id === id)!;
        const field = (
          <fieldset key={id} className="min-w-0">
            <legend className="break-keep text-sm font-medium">{q.title}</legend>
            <p className="mt-1 text-xs text-muted-foreground">
              선택 · {q.max === 1 ? "한 가지" : `최대 ${q.max}가지`}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {q.options.map((option) => (
                <Chip
                  key={option}
                  selected={selected[id]?.includes(option) ?? false}
                  disabled={
                    id === "topics" &&
                    (selected[id]?.length ?? 0) >= q.max &&
                    !selected[id]?.includes(option)
                  }
                  onClick={() => {
                    const values = selected[id] ?? [];
                    onChange({
                      ...value,
                      [id]: values.includes(option)
                        ? values.filter((item) => item !== option)
                        : [...values, option].slice(-q.max),
                    });
                  }}
                >
                  {option}
                </Chip>
              ))}
            </div>
          </fieldset>
        );
        if (id !== "topics") return field;
        return (
          <details key={id} className="rounded-control bg-muted px-4">
            <summary className="min-h-12 cursor-pointer py-3 text-sm font-medium">
              요즘 관심사만 바꾸기
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {selected.topics?.join(" · ") || "프로필에 공개할 대화 소재를 골라 보세요."}
              </span>
            </summary>
            <div className="pb-4">
              {field}
              {selected.topics?.length === q.max && (
                <p role="status" className="mt-2 text-xs text-muted-foreground">
                  다른 소재를 고르려면 하나를 먼저 해제해 주세요.
                </p>
              )}
            </div>
          </details>
        );
      })}
    </section>
  );
}
