import { offlineAdvice, serviceGuides } from "../../supabase/functions/_shared/assistant-guidance";
import { profileCoachSources } from "../../supabase/functions/_shared/profile-coach";
import type { AssistantIntent } from "./assistant";
import { assistantServiceReply } from "../../supabase/functions/_shared/assistant-workflow";

export type AssistantAction =
  | "account"
  | "profile"
  | "edit"
  | "revise"
  | "intro"
  | "meeting"
  | "store"
  | "schedule"
  | "availability"
  | "requests"
  | "appointments"
  | "memory"
  | "privacy"
  | "support"
  | "settings"
  | "prepare"
  | "home";
export type AssistantReply = { text: string; actions: AssistantAction[] };
export type AssistantContext = {
  gender: "male" | "female" | null;
  complete: boolean;
  status?: string;
  payments?: boolean | null;
  introReason?: string | null;
  waitUpdate?: string;
  ownProfile?: unknown;
  state?: string;
  counterpartId?: string | null;
  hasMeeting?: boolean;
  hasOpenIntro?: boolean;
  schedule: boolean;
  memory: boolean;
  profileEdit?: boolean;
  introduction?: boolean;
};

/** A small welcome, not an AI call or a claim about the member's mood. */
export function assistantWelcome(name: string | null | undefined, now: number | null) {
  const displayName = name?.trim().replace(/\s+/gu, " ");
  const greeting = displayName ? `${displayName}님, 반가워요.` : "안녕하세요, 반가워요.";
  let invitation = "오늘은 어떤 이야기를 나눠볼까요?";
  if (now !== null && Number.isFinite(now)) {
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Seoul",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date(now)),
    );
    if (hour >= 5 && hour < 11) invitation = "오늘 하루는 어떻게 시작하고 계세요?";
    else if (hour >= 17 && hour < 22) invitation = "오늘 하루는 어땠어요?";
    else if (hour >= 22 || hour < 5) invitation = "늦은 시간에도 편하게 이야기해요.";
  }
  return { greeting, invitation };
}

/** Keep navigation useful on the current surface, including empty replies. */
export function visibleAssistantActions(
  actions: AssistantAction[],
  pathname: string,
  counterpartId?: string | null,
): AssistantAction[] {
  const currentPath = pathname.replace(/\/+$/, "");
  return actions.filter(
    (action) =>
      !(action === "home" && currentPath === "/home") && !(action === "prepare" && !counterpartId),
  );
}

/** Routes to a bounded structured step; never executes a consequential action. */
export function assistantReply(
  intent: AssistantIntent,
  context: AssistantContext,
  question = "",
): AssistantReply {
  const generic = (query: string, actions: AssistantAction[]): AssistantReply => ({
    text: assistantServiceReply(query, undefined, context.gender)!,
    actions,
  });
  switch (intent) {
    case "ticket_open":
      return {
        text:
          context.gender === "female" || context.payments === false
            ? "지금은 프로필을 무료로 열 수 있어요. 소개 티켓이 차감되지 않아요."
            : context.payments && context.gender === "male"
              ? "프로필을 열면 소개 티켓 1장을 써요. 열람 후에는 돌려받을 수 없어요."
              : serviceGuides.ticket_open,
        actions: ["intro"],
      };
    case "ticket_return":
      if (context.gender === "female")
        return {
          text: "만남 요청을 거절해도 내 티켓이 차감되지 않아요. 요청한 분이 쓴 만남 티켓만 돌아가요.",
          actions: ["requests"],
        };
      return {
        text:
          (context.payments === false ? "지금 무료로 진행하는 요청에는 티켓을 쓰지 않아요. " : "") +
          serviceGuides.ticket_return,
        actions: context.payments === false ? ["intro"] : ["store"],
      };
    case "time_change":
      if (context.state === "meeting_confirmed")
        return {
          text: serviceGuides.time_change,
          actions: context.schedule ? ["schedule"] : ["appointments"],
        };
      return assistantReply("schedule", context);
    case "block_visibility":
      return { text: serviceGuides.block_visibility, actions: ["support"] };
    case "employer_visibility":
      return {
        text: serviceGuides.employer_visibility,
        actions: [context.complete ? "profile" : "account"],
      };
    case "feedback_visibility":
      return {
        text: serviceGuides.feedback_visibility,
        actions: context.state === "meeting_outcome_required" ? ["appointments"] : [],
      };
    case "intro_reason":
      return {
        text:
          (context.state === "intro_available" || context.state === "intro_delivered") &&
          context.introReason
            ? context.introReason
            : "확인된 공통점이 없어 잘 맞는다고 단정하긴 어려워요. 소개에서 상대가 직접 쓴 이야기를 살펴볼까요?",
        actions: ["intro"],
      };
    case "preference":
      return {
        text: /술|음주/.test(question)
          ? "첫 만남에 술을 마시지 않는 자리와 평소에 술을 안 마시는 분 중 어느 쪽이 더 중요한가요? 아직 소개 조건은 바뀌지 않았어요."
          : serviceGuides.preference,
        actions: [],
      };
    case "identity":
      return generic("너는 누구야?", []);
    case "consult_visibility":
      return generic("상담 내용은 상대도 보나요?", ["privacy"]);
    case "operator":
      return generic("운영팀에 문의", ["support"]);
    case "status":
      return {
        text:
          (context.state === "waiting" ? context.waitUpdate : undefined) ??
          context.status ??
          "홈에서 실제 진행 상황과 다음 단계를 확인해 주세요.",
        actions:
          context.state === "request_received"
            ? ["requests"]
            : context.state === "meeting_confirmed" || context.state === "meeting_outcome_required"
              ? ["appointments"]
              : context.state === "schedule_selection"
                ? [context.schedule ? "schedule" : "meeting"]
                : ["home"],
      };
    case "signup":
      return context.complete
        ? {
            text: "계정에서 필요한 인증은 홈에 안내돼요. 문제가 계속되면 고객센터로 알려주세요.",
            actions: ["home", "support"],
          }
        : generic("가입", ["account"]);
    case "profile":
      return context.complete
        ? {
            text: "상대에게 보이는 내 프로필이에요. 바꾸고 싶은 내용은 수정에서 정리해요.",
            actions: ["profile"],
          }
        : generic("프로필 준비", ["account"]);
    case "edit":
      if (context.complete && /어디|경로|방법/.test(question))
        return {
          text: "프로필 직접 수정에서 사진, 기본 정보, 소개글을 바꿀 수 있어요.",
          actions: ["edit"],
        };
      return generic("프로필 수정", context.complete ? ["profile"] : ["account"]);
    case "coach_profile": {
      const sources = profileCoachSources(context.ownProfile);
      const line = sources
        .filter((s) => s.field.startsWith("story.") || s.field === "intro")
        .flatMap((s) => s.text.split(/(?<=[.!?])\s|\n/u))
        .map((part) => part.trim())
        .find(
          (part) =>
            part.length >= 8 &&
            part.length <= 110 &&
            !/싫|않|별로|안\s*(?:좋아|해|가|봐|하|즐)|못\s*(?:해|가|봐|하)|거절|바라요|분이면|사람이면|싶어요|없어요/.test(
              part,
            ) &&
            /(?:좋아|즐겨|즐기|취미|주말|퇴근|쉴 때|봐요|읽어요|해요|다녀요|가는 편)/.test(part),
        );
      const questionIdea =
        line && /책|영화|작품|전시|음악/.test(line)
          ? "‘요즘 가장 기억에 남는 작품이 뭐예요?’처럼 취향을 묻기 좋아요."
          : "‘그 시간에 어떤 순간이 제일 좋아요?’처럼 일상을 묻기 좋아요.";
      return {
        text: line
          ? "“" + line + "” 이 대목부터 보여주세요. " + questionIdea
          : "지금은 구체적인 대목을 짚기 어려워요. 내 프로필에서 좋아하는 일을 한 가지 골라, 가장 즐거웠던 순간을 덧붙여 보세요.",
        actions: [context.complete ? "profile" : "account"],
      };
    }
    /* General edit preserves the existing confirmation flow. */
    case "edit_photo":
      return generic("사진 바꿔줘", [context.complete ? "edit" : "account"]);
    case "edit_facts":
      return generic("기본정보 변경해줘", [context.complete ? "edit" : "account"]);
    case "edit_story":
      return context.complete && context.profileEdit
        ? {
            text: "바꾸고 싶은 이야기를 들려주세요. 수정안을 함께 보고, 괜찮으면 프로필에 반영해요.",
            actions: ["revise"],
          }
        : generic("소개글 수정", [context.complete ? "edit" : "account"]);
    case "clarify":
      return { text: "한 가지씩 도와드릴게요. 어떤 것부터 할까요?", actions: [] };
    case "feedback":
      return generic("만남 후기 남기고 싶어", [context.complete ? "appointments" : "account"]);
    case "intro":
      if (context.complete && context.state === "waiting")
        return {
          text: "아직 새 소개가 없어요. 도착한 소개는 소개 탭에서 확인할 수 있어요.",
          actions: [],
        };
      if (context.complete && context.state === "paused")
        return {
          text: "소개를 잠시 쉬고 있어요. 나 → 환경설정에서 다시 받을 수 있어요.",
          actions: ["settings"],
        };
      return generic("소개 보여줘", [context.complete ? "intro" : "account"]);
    case "interest":
      return context.gender === "female"
        ? generic("좋아요", [context.complete ? "intro" : "account"])
        : {
            text: "소개를 읽고 마음이 가면 만남을 요청해 주세요. 티켓 사용과 날짜·장소는 보내기 전에 확인해요.",
            actions: [context.complete ? "intro" : "account"],
          };
    case "payment":
      if (context.complete && context.payments === false && context.gender === "male")
        return {
          text: "지금은 무료 베타라 결제하지 않아도 소개와 만남 요청을 이용할 수 있어요.",
          actions: ["store"],
        };
      return context.gender === "male" && context.complete
        ? generic("결제", ["store", "meeting"])
        : {
            text:
              context.gender === "female"
                ? "현재 여성 회원에게 티켓 구매를 요청하지 않아요. 소개와 도착한 만남 요청을 확인해 주세요."
                : "먼저 가입과 프로필 준비를 마쳐주세요. 현재 이용 조건은 이후 화면에서 확인해요.",
            actions: context.complete ? ["intro", "requests"] : ["account"],
          };
    case "schedule":
      if (context.state === "meeting_confirmed" && /확인|어디/.test(question))
        return {
          text: "약속 상세에서 정해진 시간과 장소를 확인할 수 있어요.",
          actions: ["appointments"],
        };
      if (context.complete && context.hasMeeting === false)
        return {
          text:
            context.gender === "male"
              ? "먼저 소개를 확인하고 만남을 요청해 주세요. 날짜·장소를 함께 제안할 수 있어요."
              : "만남 요청이 오면 편한 시간을 고를 수 있어요.",
          actions:
            context.gender === "male"
              ? [context.hasOpenIntro ? "meeting" : "intro", "availability"]
              : ["availability"],
        };
      return !context.complete
        ? generic("일정", ["account"])
        : context.schedule
          ? generic("일정", ["schedule", "availability"])
          : {
              text: "비서의 일정 조율은 준비 중이에요. 약속 화면에서 직접 조율할 수 있어요.",
              actions:
                context.gender === "female"
                  ? ["requests", "appointments", "availability"]
                  : ["meeting", "appointments", "availability"],
            };
    case "prepare":
      return context.counterpartId && context.state === "meeting_confirmed"
        ? {
            text: "공개된 프로필에서 취미 하나를 골라 “처음엔 어떻게 시작하셨어요?”라고 물어보세요. 답을 들은 뒤 내 경험도 한 가지 보태면 대화가 자연스럽게 이어져요.",
            actions: context.introduction === false ? [] : ["prepare"],
          }
        : {
            text: "약속이 확정되면 그분에게 맞는 대화 팁을 준비해요. 일반적인 고민은 자유롭게 물어봐 주세요.",
            actions: ["intro"],
          };
    case "memory":
      return context.memory
        ? generic("기억 관리", ["memory"])
        : {
            text: /기억해\s*(?:줘|주세요)|저장/.test(question)
              ? "지금은 따로 기억을 저장할 수 없어요. 이 내용은 소개 조건이나 공개 프로필에 반영되지 않았어요."
              : "지금은 지난 대화를 불러올 수 없어요. 가장 중요한 한 가지만 다시 알려주시겠어요?",
            actions: [],
          };
    case "support":
      return generic("약속 취소", ["appointments", "support"]);
    case "unknown":
      return {
        text:
          offlineAdvice(question) ??
          "지금은 기본 안내만 가능해요. 소개가 궁금한지, 프로필을 수정하고 싶은지 조금만 더 알려주세요.",
        actions: [],
      };
  }
}

/** Historical text is not authority to choose today's counterpart or execute a task. */
export function historicalAssistantActions(
  intent: AssistantIntent,
  context: Pick<AssistantContext, "gender" | "complete" | "memory" | "profileEdit">,
): AssistantAction[] {
  if (intent === "status") return ["home"];
  if (["schedule", "feedback", "support"].includes(intent))
    return intent === "support" ? ["appointments", "support"] : ["appointments"];
  if (["prepare", "intro", "interest"].includes(intent)) return ["intro"];
  if (intent === "payment") return context.gender === "male" ? ["store"] : ["intro"];
  return assistantReply(intent, { ...context, schedule: false }).actions;
}
