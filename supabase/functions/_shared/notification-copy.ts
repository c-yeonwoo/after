/**
 * 알림 문구 — 앱 푸시(send-notifications)와 화면 속 알림 목록(/notifications)이
 * **같은 파일**을 쓴다(2026-10-10, 메일 알림 → 앱 알림).
 *
 * Deno 와 브라우저가 둘 다 읽으므로 이 파일은 아무것도 import 하지 않는다. 화면은
 * 상대 경로로 이 파일을 가져간다(src/lib/notifications.ts). 문구가 두 곳에 있으면
 * 푸시와 목록이 다른 말을 하게 된다.
 *
 * 푸시 제목은 잠금화면에 그대로 뜬다. 상대 이름은 넣되 사적인 내용(사진·소개글·
 * 대화 본문)은 넣지 않는다.
 */

export type NotificationKind =
  | "notification_email_verify"
  | "intro_delivered"
  | "candidates_refilled"
  | "no_show_response_required"
  | "meeting_requested"
  | "meeting_request_reminder"
  | "meeting_checkin_reminder"
  | "meeting_checkin_final"
  | "meeting_checkin_cancelled"
  | "feedback_followup"
  | "meeting_change_requested"
  | "meeting_changed"
  | "prefs_submitted"
  | "meeting_confirmed"
  | "meeting_released"
  | "meeting_cancelled"
  | "photo_approved"
  | "photo_rejected"
  | "intro_unopened"
  | "haru_before_date"
  | "second_date_update"
  | "feedback_due";

export type NotificationCopy = { title: string; body: string; path: string };

const deadlineFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const HOUR = 60 * 60_000;

/**
 * 만남 요청에 답할 수 있는 마지막 시각. 서버의 meeting_request_deadline 과 같은 규칙이다.
 * 요청한 지 24시간 안에 읽지 않은 요청은 72시간까지 열려 있다. 24시간이 지났는데 아직
 * 답할 수 있는 요청은 그 경우뿐이므로, 읽음 여부 없이 지금 시각만으로 가른다.
 */
export function requestDeadlineAt(usedAt: number, now = Date.now()) {
  return now < usedAt + 24 * HOUR ? usedAt + 24 * HOUR : usedAt + 72 * HOUR;
}

export function requestDeadlineLabel(deadline: number) {
  return deadlineFormat.format(deadline);
}

export function notificationCopy(
  kind: NotificationKind,
  ctx: { counterpart?: string | null; meetingId?: string | null; requestUsedAt?: string | null },
): NotificationCopy {
  // "님" 은 받침이 있어 "이·과" 를, 이름이 없을 때의 "상대" 는 "가·와" 를 받는다.
  const whoGa = ctx.counterpart ? `${ctx.counterpart}님이` : "상대가";
  const whoWa = ctx.counterpart ? `${ctx.counterpart}님과` : "상대와";
  const m = ctx.meetingId;

  const usedAt = ctx.requestUsedAt ? Date.parse(ctx.requestUsedAt) : NaN;
  const replyBy = Number.isFinite(usedAt)
    ? `답변 기한은 ${requestDeadlineLabel(requestDeadlineAt(usedAt))}까지예요.`
    : "만남 요청에서 답변 기한을 확인해 주세요.";

  switch (kind) {
    case "meeting_change_requested":
      return {
        title: "약속 일정 변경 제안이 왔어요",
        body: "새 시간을 확인해 주세요. 서로 동의하기 전까지는 기존 약속이 유지돼요.",
        path: m ? `/chat/${m}` : "/chats",
      };
    case "meeting_changed":
      return {
        title: "약속 일정이 변경됐어요",
        body: "두 분이 동의한 새 시간을 대화방에서 확인해 주세요. 장소와 티켓은 그대로예요.",
        path: m ? `/chat/${m}` : "/chats",
      };
    case "intro_delivered":
      return {
        title: "새 소개가 도착했어요",
        body: "준비되셨을 때 천천히 열어 보세요.",
        path: "/intro",
      };
    // 3주 동안 열지 않은 것이지 거절이 아니다. 누구인지는 본문에서만 말한다.
    case "intro_unopened":
      return {
        title: "호감을 전한 소개가 마무리됐어요",
        body: `${whoGa} 3주 동안 소개를 열지 않았어요. 거절한 것은 아니에요. 운영팀이 다시 살펴볼게요.`,
        path: "/intro",
      };
    case "candidates_refilled":
      return {
        title: "새로 살펴볼 프로필이 있어요",
        body: "선택한 만남 지역에 새 프로필이 있어요.",
        path: "/intro",
      };
    case "no_show_response_required":
      return {
        title: "약속 불참 신고에 답해 주세요",
        body: "사실과 다르다면 24시간 안에 답해 주세요. 운영팀이 양쪽 기록을 확인해요.",
        path: "/home",
      };
    case "meeting_requested":
      return {
        title: `${whoGa} 만나고 싶어 해요`,
        body: `보내 준 시간 중 하나만 고르면 약속이 정해져요. ${replyBy}`,
        path: "/requests",
      };
    case "meeting_request_reminder":
      return {
        title: "아직 답변하지 않은 만남 요청이 있어요",
        body: `가능한 시간을 고르거나, 어려우시면 거절할 수 있어요. ${replyBy}`,
        path: "/requests",
      };
    case "prefs_submitted":
      return {
        title: `${whoGa} 가능한 날짜를 보냈어요`,
        body: "하나를 고르면 약속이 정해지고 대화가 열려요.",
        path: m ? `/schedule?meetingId=${m}` : "/home",
      };
    case "meeting_checkin_reminder":
      return {
        title: "약속이 가까워졌어요",
        body: "정해 둔 약속, 그대로 괜찮으세요? 약속 화면에서 참석을 확인해 주세요.",
        path: m ? `/chat/${m}` : "/home",
      };
    case "meeting_checkin_final":
      return {
        title: "참석 확인을 한 번 더 부탁드려요",
        body: "약속 2시간 전까지 두 분 모두 확인하지 않으면 약속은 자동취소돼요. 참석을 확인해 주세요.",
        path: m ? `/chat/${m}` : "/home",
      };
    case "meeting_checkin_cancelled":
      return {
        title: "이번 약속이 취소됐어요",
        body: "참석 확인 기한이 지나 약속을 정리했어요. 미응답이 반복되면 운영팀이 확인해요.",
        path: "/home",
      };
    // 신고·차단·탈퇴·운영자 취소가 모두 이 문구 하나를 쓴다. 사유를 짐작하게 하는 말을 넣지 않는다.
    case "meeting_cancelled":
      return {
        title: "약속이 취소됐어요",
        body: "예정된 약속은 진행되지 않아요. 궁금한 점은 문의하기에 남겨 주세요.",
        path: "/home",
      };
    case "photo_approved":
      return {
        title: "사진 확인이 끝났어요",
        body: "올려 주신 사진을 모두 확인했어요. 홈에서 다음 단계를 확인해 보세요.",
        path: "/home",
      };
    case "photo_rejected":
      return {
        title: "사진을 다시 올려 주세요",
        body: "확인이 필요한 사진이 있어요. 안내를 보고 새 사진을 올려 주시면 다시 확인할게요.",
        path: "/profile-edit",
      };
    case "haru_before_date":
      return {
        title: "에피가 첫마디를 준비했어요",
        body: "약속 전에 나만 볼 수 있는 대화 팁을 확인해 보세요.",
        path: m ? `/chat/${m}` : "/home",
      };
    case "second_date_update":
      return {
        title: "두 번째 약속 소식",
        body: "약속 상세에서 달라진 내용을 확인해 주세요.",
        path: m ? `/feedback?meetingId=${m}` : "/home",
      };
    case "feedback_followup":
      return {
        title: "지난 만남은 어떠셨어요?",
        body: "짧게 남겨 주셔도 다음 소개에 도움이 돼요. 답변은 상대에게 공개되지 않아요.",
        path: m ? `/feedback?meetingId=${m}` : "/home",
      };
    case "meeting_confirmed":
      return {
        title: "만남이 정해졌어요",
        body: `${whoWa}의 약속이 확정됐어요. 대화방에서 인사를 나눠 보세요.`,
        path: "/chats",
      };
    // 거절인지 무응답인지는 말하지 않는다(DeclineRequest 의 약속). 티켓이 돌아왔다는 사실만.
    case "meeting_released":
      return {
        title: "만남 티켓을 돌려드렸어요",
        body: "이번 소개는 약속으로 이어지지 않았어요. 다음 소개에 그대로 쓰실 수 있어요.",
        path: "/home",
      };
    case "feedback_due":
      return {
        title: "어제 만남은 어떠셨어요?",
        body: `${whoWa} 만나셨는지만 알려 주셔도 큰 도움이 돼요. 상대에게는 보이지 않아요.`,
        path: m ? `/feedback?meetingId=${m}` : "/home",
      };
    case "notification_email_verify":
      // 메일 알림을 걷어내며 더 만들지 않는다. 예전에 쌓인 행만 남아 있을 수 있다.
      return { title: "알림 설정", body: "", path: "/settings" };
    default: {
      // DB 가 먼저 배포되므로, 다음에 종류를 더하면 이 화면이 모르는 종류를 받는다. 목록 전체가 깨지면 안 된다.
      kind satisfies never;
      return { title: "새 소식이 있어요", body: "홈에서 확인해 주세요.", path: "/home" };
    }
  }
}
