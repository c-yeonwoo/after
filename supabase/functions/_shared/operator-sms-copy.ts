/**
 * 운영자 문자 문구.
 *
 * 잠금화면에 그대로 뜨므로 회원 이름·장소·시간·신고 내용을 넣지 않는다. 자세한 것은
 * 관리자 화면에서 본다. 한 건이 90바이트(SMS)를 넘지 않게 유지한다 —
 * scripts/check-operator-sms.ts 가 확인한다.
 */

export type OperatorSmsReason =
  | "content_report"
  | "no_show_report"
  | "safety_support"
  | "meeting_followup"
  | "meeting_cancelled"
  | "meeting_changed"
  | "job_failed";

export type OperatorSms = {
  target: "operator" | "backup";
  kind: "urgent" | "news" | "daily" | "escalation" | "test";
  reason: OperatorSmsReason | null;
  counts: { news?: number; today?: number; cases?: number; likes?: number };
};

const ADMIN = "aftersunset.kr/admin";

const URGENT: Record<OperatorSmsReason, string> = {
  content_report: `신고가 접수됐어요. 바로 확인해 주세요.\n${ADMIN}/tasks`,
  no_show_report: `노쇼 신고가 접수됐어요. 확인해 주세요.\n${ADMIN}/tasks`,
  safety_support: `안전 문의가 왔어요. 바로 확인해 주세요.\n${ADMIN}/tasks`,
  meeting_followup: `곧 시작할 약속에 참석 확인이 없어요.\n${ADMIN}/tasks`,
  meeting_cancelled: `확정된 약속이 취소됐어요. 상대에게 전해 주세요.\n${ADMIN}/news`,
  meeting_changed: `확정된 약속 시간이 바뀌었어요.\n${ADMIN}/news`,
  job_failed: `자동 작업이 계속 실패해요. 확인해 주세요.\n${ADMIN}/system`,
};

export function operatorSmsText(sms: OperatorSms): string {
  const n = (value: number | undefined) => value ?? 0;
  const body = (() => {
    switch (sms.kind) {
      case "urgent":
        return sms.reason ? URGENT[sms.reason] : `확인할 일이 생겼어요.\n${ADMIN}/tasks`;
      case "news":
        return `회원에게 전할 소식이 ${n(sms.counts.news)}건 있어요.\n${ADMIN}/news`;
      case "daily":
        return `오늘 약속 ${n(sms.counts.today)}, 미처리 ${n(sms.counts.cases)}, 호감 대기 ${n(sms.counts.likes)}, 전할 소식 ${n(sms.counts.news)}\n${ADMIN}`;
      // 대행자는 관리자 화면에 들어올 수 없다. 링크 없이 전화만 부탁한다.
      case "escalation":
        return "확인할 일이 30분째 남아 있어요. 담당자에게 전화해 주세요.";
      case "test":
        return "시험 문자예요. 운영 알림이 이 번호로 와요.";
    }
  })();
  return `[애프터] ${body}`;
}

/** 통신사 SMS 기준(EUC-KR): 한글 2바이트, 영문·숫자·줄바꿈 1바이트. */
export function smsBytes(value: string) {
  return Array.from(value).reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? 1 : 2), 0);
}
