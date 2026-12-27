import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Heart } from "lucide-react";
import { toast } from "sonner";
import { AssistantMark } from "@/components/assistant/AssistantMark";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { BRAND } from "@/lib/brand";
import { supabase } from "@/lib/supabase";
import { LetterArt } from "./LetterArt";
import "./intro-letter.css";

type Props = {
  owner: string;
  name: string | null;
  target: string | null;
  queued: boolean;
  paid: boolean | null;
  tickets: number;
  reason?: string | null;
  /** 이유를 누가 어디에서 가져왔는지. 이유가 있을 때만 보인다. */
  author?: string | null;
  refresh: () => Promise<unknown>;
  children: ReactNode;
};

export function IntroLetter({
  owner,
  name,
  target,
  queued,
  paid,
  tickets,
  reason,
  author,
  refresh,
  children,
}: Props) {
  const cache = useQueryClient();
  const root = useRef<HTMLElement>(null);
  const sending = useRef(false);
  const finishFlight = useRef<(() => void) | null>(null);
  const focusAfterOpen = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [seenId, setSeenId] = useState(() => cache.getQueryData<string>(["epi-letter", owner]));
  const seen = !!target && seenId === target;
  const show = !!target && (seen || opening === target);
  const flight = !!target && opening === target;
  const sealed = !show || flight;

  useEffect(() => {
    if (!queued || paid !== true) setConfirm(false);
    if (target && opening && target !== opening) setOpening(null);
  }, [queued, paid, target, opening]);

  async function open(useTicket: boolean) {
    if (sending.current || show || (useTicket && !confirm)) return;
    if (target) {
      setOpening(target);
      return;
    }
    if (!queued || paid === null || paid !== useTicket) return;
    sending.current = true;
    setBusy(true);
    setConfirm(false);
    try {
      const { data, error } = await supabase.rpc("open_intro_letter", {
        p_owner: owner,
        p_use_ticket: useTicket,
      });
      if (error || !data) {
        toast.error(
          error?.code === "P0003"
            ? "소개 티켓이 없어요."
            : error?.code === "P0002"
              ? "지금 열 수 있는 소개가 없어요."
              : "열람 조건을 다시 확인해 주세요.",
        );
      } else {
        setOpening(data);
      }
      await refresh();
    } catch {
      toast.error("소개 상태를 다시 확인해 주세요.");
      await refresh();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  // Restore keyboard focus once the portrait is interactive. The user may
  // already be typing a question or have moved to another control.
  useLayoutEffect(() => {
    if (flight || !focusAfterOpen.current) return;
    const opened = focusAfterOpen.current;
    focusAfterOpen.current = null;
    if (seen && target === opened && document.activeElement === document.body) {
      root.current
        ?.querySelector<HTMLElement>(".intro-identity h2")
        ?.focus({ preventScroll: true });
    }
  }, [flight, seen, target]);

  // The portrait component (including its signed URL hook) is mounted only after a tap.
  useLayoutEffect(() => {
    if (!flight || !target || !root.current) return;
    const host = root.current;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let finished = false;
    let animations: Animation[] = [];
    const stop = () => {
      finished = true;
      animations.forEach((a) => a.cancel());
    };
    const finish = () => {
      if (finished) return;
      stop();
      focusAfterOpen.current = target;
      setSeenId(target);
      cache.setQueryData(["epi-letter", owner], target);
      setOpening(null);
    };
    const run = () => {
      if (finished || animations.length) return;
      const img = host.querySelector<HTMLImageElement>(".intro-portrait img");
      if (!img?.complete || !img.naturalWidth) return;
      if (motion.matches || !img.animate) {
        finish();
        return;
      }
      animations = animateLetter(host);
      void Promise.all(animations.map((a) => a.finished)).then(finish, finish);
    };
    const error = (e: Event) => {
      if (e.target instanceof HTMLImageElement && e.target.closest(".intro-portrait")) finish();
    };
    finishFlight.current = finish;
    const interrupt = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".epi-open")) return;
      finish();
    };
    host.addEventListener("pointerdown", interrupt);
    host.addEventListener("wheel", interrupt, { passive: true });
    host.addEventListener("load", run, true);
    host.addEventListener("error", error, true);
    motion.addEventListener("change", finish);
    window.addEventListener("resize", finish);
    const timer = window.setTimeout(finish, 4000);
    if (motion.matches) finish();
    else run();
    return () => {
      finishFlight.current = null;
      host.removeEventListener("pointerdown", interrupt);
      host.removeEventListener("wheel", interrupt);
      stop();
      clearTimeout(timer);
      window.removeEventListener("resize", finish);
      motion.removeEventListener("change", finish);
      host.removeEventListener("load", run, true);
      host.removeEventListener("error", error, true);
    };
  }, [flight, owner, target, cache]);

  return (
    <section
      ref={root}
      className="epi-letter"
      aria-label="도착한 소개"
      aria-busy={busy || flight}
      data-open={!!show}
      data-flight={flight}
    >
      {show && <div className="epi-wash" aria-hidden="true" />}
      {show && (
        <div className="epi-result" inert={flight}>
          {children}
        </div>
      )}
      {sealed && (
        <div className="epi-seal">
          <div className="epi-welcome">
            <div className="epi-sign">
              <AssistantMark />
              {BRAND.assistantName}
            </div>
            {reason ? (
              <h2>
                {name ? name + "님에게 " : ""}꼭 소개하고 싶은
                <br />한 분이 있어요.
              </h2>
            ) : (
              <h2>
                {name ? name + "님에게 " : ""}새로
                <br />
                소개할 분이 있어요.
              </h2>
            )}
          </div>
          <div className="epi-art-space" aria-hidden="true">
            <LetterArt />
          </div>
          <div className="epi-note">
            {reason && (
              <div className="epi-reason-label">
                <Heart size={16} aria-hidden="true" />
                {author ?? "이분을 소개한 이유"}
              </div>
            )}
            <p>{reason || "어떤 분인지, 함께 프로필을 읽어볼까요?"}</p>
            {queued && paid === null ? (
              <Link className="epi-open app-primary-button pressable" to="/intro">
                열람 조건 확인하기
              </Link>
            ) : queued && paid && tickets < 1 ? (
              <Link
                to="/store"
                search={{ kind: "intro" }}
                className="epi-open app-primary-button pressable"
              >
                소개 티켓 구매하기
              </Link>
            ) : (
              <button
                type="button"
                disabled={busy && !flight}
                aria-busy={busy && !flight}
                className="epi-open app-primary-button pressable"
                onClick={() => {
                  if (flight) finishFlight.current?.();
                  else if (queued && paid) setConfirm(true);
                  else void open(false);
                }}
              >
                {flight ? "바로 보기" : busy ? "소개를 열고 있어요…" : "새 소개 보기"}
                {(!busy || flight) && <ArrowRight size={19} aria-hidden="true" />}
              </button>
            )}
            {queued && (
              <div className="epi-fees">
                <span>
                  {paid === false
                    ? "베타 기간에는 무료로 열 수 있어요."
                    : paid
                      ? "열람 시 소개 티켓 1장을 사용해요."
                      : null}
                </span>
                <Link to="/intro" className="pressable">
                  소개 미리보기
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
      {queued && paid && (
        <Sheet open={confirm} onOpenChange={setConfirm}>
          <SheetContent side="bottom">
            <SheetTitle>소개 티켓 1장을 쓸까요?</SheetTitle>
            <SheetDescription className="my-4">
              보유 티켓 {tickets}장 · 열람 후에는 돌려받을 수 없어요. 만남 요청은 별도예요.
            </SheetDescription>
            <Button
              className="w-full"
              disabled={busy || tickets < 1}
              onClick={() => void open(true)}
            >
              소개 티켓 1장 쓰고 열기
            </Button>
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
}

// Keep the photo at its final aspect ratio. Only the visible paper crop changes.
function animateLetter(host: HTMLElement) {
  const node = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const paper = node(".epi-art").getBoundingClientRect();
  const photo = node(".intro-portrait").getBoundingClientRect();
  const unit = paper.width / 360;
  const scale = (199 * unit) / photo.width;
  const x = paper.left + 173 * unit - photo.left - photo.width / 2;
  const y = paper.top + 60 * unit - photo.top;
  const lift = Math.max(6, paper.top - photo.top - 124 * unit);
  const play = (
    selector: string,
    keys: Keyframe[],
    duration: number,
    delay = 0,
    easing = "cubic-bezier(.2,.78,.26,1)",
  ) =>
    node(selector).animate(keys, {
      duration: duration * 0.76,
      delay: delay * 0.76,
      easing,
      fill: "both",
    });
  const drop = [
    { transform: "none", opacity: 1, offset: 0 },
    {
      transform: "translateY(5px) rotate(1deg)",
      opacity: 1,
      offset: 0.22,
      easing: "cubic-bezier(.4,0,.5,1)",
    },
    { transform: "translateY(" + 128 * unit + "px) rotate(5deg)", opacity: 1, offset: 0.71 },
    { transform: "translateY(" + 215 * unit + "px) rotate(6deg)", opacity: 0 },
  ];
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  return [
    ...[".epi-back", ".epi-pocket", ".epi-heart"].map((s) => play(s, drop, 383, 0, "linear")),
    play(".epi-heart", [{ scale: 1 }, { scale: 0.88, offset: 0.37 }, { scale: 1.04 }], 162),
    play(
      ".epi-paper",
      [
        { transform: "none", opacity: 1 },
        { transform: "translateY(34px) rotate(-4deg)", opacity: 0 },
      ],
      173,
    ),
    play(".epi-welcome", [{ opacity: 1 }, { opacity: 0 }], 140),
    play(".epi-note", [{ opacity: 1 }, { opacity: 0, transform: "translateY(12px)" }], 152, 26),
    play(
      ".intro-portrait",
      [
        {
          transform: "translate(" + x + "px," + y + "px) rotate(3.4deg) scale(" + scale + ")",
          clipPath:
            "inset(0 0 " +
            Math.max(0, 100 - (11600 * unit) / (photo.height * scale)) +
            "% 0 round 10px)",
          offset: 0,
          easing: "cubic-bezier(.18,.55,.29,1)",
        },
        {
          transform:
            "translate(" +
            x * 0.3 +
            "px," +
            lift +
            "px) rotate(-2.3deg) scale(" +
            Math.max(0.53, scale * 1.12) +
            ")",
          clipPath: "inset(0 0 13% 0 round 13px)",
          offset: 0.42,
          easing: "cubic-bezier(.22,.69,.25,1)",
        },
        { transform: "none", clipPath: "inset(0 round 0px)" },
      ],
      614,
      52,
      "linear",
    ),
    play(".intro-portrait", fade, 16, 21),
    play(".intro-identity", fade, 215, 455),
    play(
      ".epi-result .epi-caption",
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ],
      228,
      505,
    ),
    play(".epi-wash", fade, 335, 224),
  ];
}
