import { useEffect, useState, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useMe } from "./me";
import { haruCommand, type HaruPlan } from "./haruCommands";
import { fieldQuestion, scheduleTurn } from "./haruExtraction";
import { clearAxis } from "./haruLanguage";
import { executeHaru, prepareHaru } from "./haruCoordinator";
import { privateAssistantSafety } from "../../supabase/functions/_shared/assistant-private";

type Turn = { question: string; plan: HaruPlan };
type Options = {
  owner: string;
  enabled: boolean;
  state?: string;
  peer?: string | null;
  scope?: string;
  profileEdit?: boolean;
  meetingOnly?: boolean;
  allowInterpretation?: boolean;
};

export function useHaruCoordination({
  owner,
  enabled,
  state,
  peer,
  scope,
  profileEdit,
  meetingOnly,
  allowInterpretation = false,
}: Options) {
  const client = useQueryClient();
  const { refresh, me } = useMe();
  const identity = JSON.stringify([owner, enabled, scope]);
  const [session, setSession] = useState<{ identity: string; turns: Turn[] }>({
    identity,
    turns: [],
  });
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const epoch = useRef(0);
  const turns = enabled && session.identity === identity ? session.turns : [];
  const plan = turns.at(-1)?.plan;
  useEffect(() => {
    const key = ++epoch.current;
    lock.current = false;
    setBusy(false);
    setSession({ identity, turns: [] });
    return () => {
      epoch.current = key + 1;
    };
  }, [identity]);
  const clear = () => {
    if (!lock.current) setSession({ identity, turns: [] });
  };
  function show(question: string, next: HaruPlan) {
    // Sensitive operational prompts are transient and are never added to AI history.
    setSession({ identity, turns: [...turns.slice(-3), { question, plan: next }] });
  }
  const expires = plan?.draft?.expires;
  useEffect(() => {
    if (!expires) return;
    const timer = window.setTimeout(
      () => {
        if (!lock.current)
          setSession({
            identity,
            turns: [
              {
                question: "",
                plan: { text: "시간이 지나 초안을 닫았어요. 바뀐 일정이 있다면 다시 알려주세요." },
              },
            ],
          });
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expires, identity]);
  function run(question: string, work: () => Promise<HaruPlan>) {
    if (lock.current) return;
    const captured = epoch.current;
    lock.current = true;
    setBusy(true);
    void work()
      .then((result) => {
        if (captured === epoch.current) show(question, result);
      })
      .catch((e: unknown) => {
        if (captured !== epoch.current) return;
        const changed = e instanceof Error && e.message === "changed";
        show(question, {
          text: changed
            ? "소개나 약속 상태가 바뀌었어요. 최신 내용을 보고 다시 말씀해 주세요."
            : "결과를 확인하지 못했어요. 다시 보내기 전에 홈에서 상태를 확인해 주세요.",
        });
        void client.invalidateQueries({ queryKey: ["member-home", owner] });
      })
      .finally(() => {
        if (captured === epoch.current) {
          lock.current = false;
          setBusy(false);
        }
      });
  }
  function approve(question = "") {
    if (!plan?.action || !plan.draft || lock.current) return;
    const action = plan.action;
    if (question && action.buttonOnly) {
      show(question, { ...plan, text: "중요한 결정이라 아래 내용을 확인하고 버튼을 눌러 주세요." });
      return;
    }
    run(question, async () => {
      await executeHaru(owner, plan);
      const meeting = [
        "accept",
        "confirm",
        "change",
        "answer_change",
        "second_propose",
        "second_accept",
        "request",
        "counter",
      ].includes(action.kind);
      void client.invalidateQueries({
        predicate: (q) =>
          q.queryKey.includes(owner) &&
          (String(q.queryKey[0]).startsWith("second-date:") ||
            [
              "member-home",
              "member-requests",
              "assistant-schedule",
              "assistant-private",
              "meet-window",
              "member-chats",
            ].includes(String(q.queryKey[0]))),
      });
      if (action.kind === "pause") void refresh();
      return { text: action.receipt, link: meeting ? "appointments" : undefined };
    });
  }
  function submit(raw: string): boolean {
    if (!enabled) return false;
    if (lock.current) return true;
    const text = raw.trim();
    const active = plan?.draft;
    const safety = privateAssistantSafety(text, { execution: false });
    if (safety) {
      clear();
      return false;
    }
    const parsed = haruCommand(text, Date.now(), active, state === "meeting_outcome_required");
    const command = scheduleTurn(text, parsed, active, Boolean(meetingOnly), state);
    if (
      meetingOnly &&
      (!command ||
        !["meet", "interpret", "extract", "approve", "stop", "clarify"].includes(command.kind))
    ) {
      show(text, {
        text: "이곳에서는 첫 약속만 준비해요. 원하는 요일·시간과 가까운 역을 알려주세요.",
        draft: active,
      });
      return true;
    }
    if (!command) {
      if (active && !/신고|차단|노쇼|고객센터|도와줘|위험|취소|환불/.test(text)) {
        show(text, {
          text: "어떤 부분을 바꿀까요? 날짜, 시간, 역 이름을 짧게 알려주세요. 그만하려면 ‘취소’라고 해 주세요.",
          draft: active,
        });
        return true;
      }
      clear();
      return false;
    }
    if (active && active.expires <= Date.now()) {
      show(text, { text: "확인 시간이 지났어요. 다시 말씀해 주세요." });
      return true;
    }
    if (command.kind === "stop") {
      show(text, { text: "초안을 닫았어요. 아무것도 보내지 않았어요." });
      return true;
    }
    if (command.kind === "clarify") {
      if (active && (active.kind === "meet" || active.kind === "change")) {
        const focus = /그\s*시간|시간만|시각/.test(text)
          ? "time"
          : /그\s*날|날짜만/.test(text)
            ? "day"
            : /장소만|그\s*역|거기/.test(text)
              ? "place"
              : undefined;
        // Retain other answers on rejection, but remove the actionable preview.
        if (focus && /안\s*돼|안\s*되|힘들|어려|말고|바꿔/.test(text)) {
          show(text, {
            text: fieldQuestion(focus),
            draft: { ...active, parts: clearAxis(active.parts, focus), awaiting: focus, focus },
          });
          return true;
        }
      }
      show(text, {
        text: /요일|욜|내일|모레|\d\s*시|약속|\d:\d|역/.test(text)
          ? "일정은 그대로예요. 가능한 날과 시간만 알려주세요."
          : "아직 아무것도 바꾸지 않았어요. 원하는 내용을 다시 말씀해 주세요.",
      });
      return true;
    }
    if (command.kind === "approve") {
      if (plan?.action) approve(text);
      else show(text, { text: "아직 정하지 않은 내용이 있어요. " + plan?.text, draft: active });
      return true;
    }
    if (command.kind === "profile") {
      show(
        text,
        profileEdit
          ? {
              text: "요청하신 내용을 소개글 편집기에 옮길게요. 초안을 검토한 뒤에만 공개돼요.",
              link: "revise",
            }
          : {
              text: "지금은 소개글을 직접 수정할 수 있어요. 아직 프로필은 바뀌지 않았어요.",
              link: "edit",
            },
      );
      return true;
    }
    run(text, () => prepareHaru(owner, command, text, active, peer, allowInterpretation));
    return true;
  }
  const placeholder = plan?.action
    ? plan.action.buttonOnly
      ? "버튼으로 확인해 주세요"
      : "맞으면 ‘응 좋아’"
    : plan?.draft
      ? "이어서 알려주세요"
      : state === "request_received"
        ? "예) 금요일 7시가 좋아"
        : state === "meeting_confirmed"
          ? "예) 약속 시간 바꿔줘"
          : state === "meeting_outcome_required"
            ? "예) 한 번 더 만나고 싶어"
            : state === "intro_available" && peer && me?.gender === "female"
              ? "예) 이 사람 만나보고 싶어"
              : state === "intro_delivered" || state === "intro_available"
                ? "예) 목요일 7시 강남역"
                : state === "schedule_selection"
                  ? "예) 금요일로 확정해줘"
                  : "예) 매주 화목 7시부터";
  return { turns, busy, submit, approve, clear, owner, enabled, placeholder };
}
