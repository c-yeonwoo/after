import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { NoteAction } from "@/components/admin/NoteAction";
import { Tag } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import {
  ALREADY_RESOLVED,
  fetchOperatorSmsStatus,
  sendTestOperatorSms,
  setOperatorSms,
  type OperatorSmsStatus,
} from "@/lib/admin";

const TIME = new Intl.DateTimeFormat("ko-KR", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const time = (value: string | null) => (value ? TIME.format(new Date(value)) : "기록 없음");

const KIND: Record<string, string> = {
  content_report: "신고",
  no_show_report: "노쇼 신고",
  safety_support: "안전 문의",
  meeting_followup: "참석 미확인",
  meeting_cancelled: "약속 취소",
  meeting_changed: "약속 시간 변경",
  job_failed: "자동 작업 실패",
  news: "전할 소식",
  daily: "아침 요약",
  escalation: "대행자 연락",
  test: "시험 문자",
};

const STATE: Record<OperatorSmsStatus["recent"][number]["state"], string> = {
  pending: "대기",
  running: "발송 중",
  submitted: "접수됨",
  failed: "실패",
  unknown: "결과 불명",
  skipped: "보내지 않음",
  expired: "기한 지남",
};

const ERROR: Record<string, string> = {
  already_handled: "이미 처리한 작업",
  just_told: "방금 보낸 같은 문자로 갈음",
  nothing_to_tell: "전할 소식 없음",
  switched_off: "문자를 꺼서 취소",
  solapi_not_configured: "솔라피 시크릿 없음",
  operator_phone_missing: "운영자 번호 없음",
  backup_phone_missing: "대행자 번호 없음",
  no_response: "솔라피 응답 없음",
  lease_expired: "발송 결과를 받지 못함",
};

/** 신고·당일 약속 문제를 운영자 휴대폰으로 알리는 문자의 스위치와 상태. */
export function OperatorSms() {
  const [status, setStatus] = useState<OperatorSmsStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchOperatorSmsStatus());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function test(target: "operator" | "backup") {
    setTesting(true);
    try {
      await sendTestOperatorSms(target);
      toast.success("시험 문자를 요청했어요. 1~2분 안에 도착해야 해요.");
      await load();
    } catch (error) {
      toast.error(
        (error as { code?: string } | null)?.code === ALREADY_RESOLVED
          ? "방금 요청했어요. 1분 뒤에 다시 시도해 주세요."
          : "시험 문자를 요청하지 못했어요.",
      );
    } finally {
      setTesting(false);
    }
  }

  // 매분 도는 점검이 5분 넘게 없으면 신고가 와도 문자가 나가지 않는다.
  const stalled =
    status !== null &&
    status.enabled &&
    Date.parse(status.as_of) - Date.parse(status.enabled_at ?? status.as_of) > 5 * 60_000 &&
    (!status.last_tick_at ||
      Date.parse(status.as_of) - Date.parse(status.last_tick_at) > 5 * 60_000);

  return (
    <section className="mt-10" aria-label="운영자 문자">
      <h2 className="text-lg font-semibold">운영자 문자</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        신고·안전 문의·당일 약속 문제를 휴대폰 문자로 알립니다. 회원에게는 보내지 않습니다.
      </p>
      {failed ? (
        <p
          role="alert"
          className="mt-3 rounded-surface border border-destructive/30 px-4 py-3 text-sm"
        >
          문자 상태를 확인하지 못했습니다.
          {status ? " 마지막으로 확인한 상태를 보여 드려요." : ""}
        </p>
      ) : null}
      {status ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <Tag tone={status.enabled ? "alert" : "muted"}>{status.enabled ? "켜짐" : "꺼짐"}</Tag>
            <span className="text-muted-foreground">
              오늘 {status.used_today}/{status.daily_cap}건 · 마지막 접수{" "}
              {time(status.last_submitted_at)}
            </span>
          </div>
          {!status.vault_ready ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              DB Vault 설정이 없어 문자가 나가지 않습니다. docs/operator-sms.md의 준비 순서를 확인해
              주세요.
            </p>
          ) : null}
          {stalled ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              매분 도는 발송 점검이 멈췄습니다. 마지막 실행 {time(status.last_tick_at)}
            </p>
          ) : null}
          {status.enabled && status.stuck > 0 ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              5분 넘게 나가지 못한 문자 {status.stuck}건 · Vault 값과 send-operator-sms 함수 배포를
              확인해 주세요.
            </p>
          ) : null}
          {status.problems_24h > 0 ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              최근 24시간에 보내지 못했거나 결과를 모르는 문자 {status.problems_24h}건 · 자동으로
              다시 보내지 않습니다.
            </p>
          ) : null}

          <div className="mt-4 max-w-xl rounded-surface border border-border p-4">
            {status.enabled ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={testing}
                  onClick={() => void test("operator")}
                >
                  내 번호로 시험
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={testing}
                  onClick={() => void test("backup")}
                >
                  대행자 번호로 시험
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                꺼져 있는 동안 생긴 일은 나중에 켜도 문자로 보내지 않습니다.
              </p>
            )}
            <NoteAction
              key={String(status.enabled)}
              placeholder={status.enabled ? "끄는 이유" : "켜는 이유 (예: 1차 초대 시작)"}
              onDone={load}
              actions={[
                status.enabled
                  ? {
                      label: "운영자 문자 끄기",
                      done: "운영자 문자를 껐습니다.",
                      variant: "outline",
                      run: (note) => setOperatorSms(false, note),
                      confirmation: () =>
                        "신고가 들어와도 문자가 오지 않아요. 보내려고 기다리던 문자도 취소돼요.",
                    }
                  : {
                      label: "운영자 문자 켜기",
                      done: "운영자 문자를 켰습니다.",
                      run: (note) => setOperatorSms(true, note),
                      confirmation: () =>
                        "지금부터 생기는 신고·약속 문제를 문자로 보내요. 문자 요금이 들어요.",
                    },
              ]}
            />
          </div>

          {status.recent.length > 0 ? (
            <ol className="mt-4 divide-y divide-border rounded-surface border border-border text-sm">
              {status.recent.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                  <span className="font-medium">
                    {KIND[row.reason ?? row.kind] ?? row.reason ?? row.kind}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {row.target === "operator" ? "운영자" : "대행자"} · {time(row.created_at)}
                  </span>
                  <span className="ml-auto">
                    <Tag
                      tone={
                        ["failed", "unknown", "expired"].includes(row.state) ? "alert" : "muted"
                      }
                    >
                      {STATE[row.state]}
                    </Tag>
                  </span>
                  {row.error_code ? (
                    <span className="w-full text-xs text-muted-foreground">
                      {ERROR[row.error_code] ?? row.error_code}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
        </>
      ) : failed ? null : (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          불러오는 중…
        </p>
      )}
    </section>
  );
}
