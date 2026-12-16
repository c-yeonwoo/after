import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import {
  PROFILE_CHOICES,
  publicProfileSignals,
} from "../../../supabase/functions/_shared/profile-signals";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/onboarding/Chip";
import { useMe } from "@/lib/me";
import { supabase } from "@/lib/supabase";
import type { Profile } from "@/lib/api";

const questions = PROFILE_CHOICES.filter(
  (q) => q.id === "first_date" || q.id === "relationship_goal",
);

// Only show previously unpublished questions. Never prefill from private choices.
export function IntroPreferencePrompt({ member }: { member: Profile }) {
  const { setMe } = useMe();
  const query = useQueryClient();
  const existing = publicProfileSignals(member.profile_public_signals);
  const missing = questions.filter((q) => !existing[q.id]);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(false);
  const [error, setError] = useState("");
  const current = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  if (later || Object.keys(existing).length >= 2 || !missing.length) return null;
  const additions = publicProfileSignals(answers);
  async function publish() {
    if (lock.current || !Object.keys(additions).length) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.rpc("add_my_intro_preferences", {
        p_owner: member.id,
        p_expected: existing,
        p_additions: additions,
      });
      if (!current.current) return;
      if (error?.code === "PT409") {
        setError("다른 화면에서 취향을 바꿨어요. 최신 프로필을 확인해 주세요.");
        await query.invalidateQueries({ queryKey: ["member-home", member.id] });
        return;
      }
      if (error || data?.id !== member.id) throw error;
      setMe(data);
      setLater(true);
      toast.success("고른 답을 프로필에 공개했어요.");
      await query.invalidateQueries({ queryKey: ["member-home", member.id] });
    } catch {
      if (current.current) setError("저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      lock.current = false;
      if (current.current) setBusy(false);
    }
  }
  return (
    <details className="group app-elevated mt-4 rounded-surface bg-card px-4">
      <summary className="pressable flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-left text-sm font-semibold">
        {missing[0].id === "first_date"
          ? "첫 만남은 어떻게 보내고 싶어요?"
          : "어떤 연애를 기대하세요?"}
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-4 pb-4">
        <p className="text-sm leading-relaxed text-muted-foreground">
          고른 답만 프로필에 공개해요. 다음 소개에서 잘 맞는 분을 찾을 때 참고할게요.
        </p>
        {missing.map((q) => (
          <fieldset key={q.id} disabled={busy}>
            <legend className="mb-2 text-sm font-medium">
              {q.id === "first_date" ? "편한 첫 만남" : "기대하는 관계"} · 한 가지씩 선택
            </legend>
            <div className="flex flex-wrap gap-2">
              {q.options.map((option) => (
                <Chip
                  key={option}
                  selected={answers[q.id]?.[0] === option}
                  onClick={() =>
                    setAnswers((a) => ({ ...a, [q.id]: a[q.id]?.[0] === option ? [] : [option] }))
                  }
                >
                  {option}
                </Chip>
              ))}
            </div>
          </fieldset>
        ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}{" "}
            <Link className="underline" to="/profile">
              내 프로필
            </Link>
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setLater(true)}>
            나중에
          </Button>
          <Button
            className="flex-1"
            disabled={busy || !Object.keys(additions).length}
            onClick={() => void publish()}
          >
            {busy ? "저장 중…" : "선택한 답 공개하기"}
          </Button>
        </div>
      </div>
    </details>
  );
}
