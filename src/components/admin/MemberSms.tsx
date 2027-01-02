import { useCallback, useEffect, useState } from "react";

import { NoteAction } from "@/components/admin/NoteAction";
import { Tag } from "@/components/admin/ui";
import { fetchMemberSmsStatus, setMemberSms, type MemberSmsStatus } from "@/lib/admin";

/** 회원 문자 스위치. 켜도 환경설정에서 「문자로도 받기」를 고른 회원에게만 나간다. */
export function MemberSms() {
  const [status, setStatus] = useState<MemberSmsStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchMemberSmsStatus());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="mt-10" aria-label="회원 문자">
      <h2 className="text-lg font-semibold">회원 문자</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        새 소개나 프로필의 도착·만남 요청·참석 확인을 「문자로도 받기」를 고른 회원에게만 보냅니다.
        08~21시에만 나가고, 회원이 먼저 읽으면 보내지 않습니다.
      </p>
      {failed ? (
        <p
          role="alert"
          className="mt-3 rounded-surface border border-destructive/30 px-4 py-3 text-sm"
        >
          회원 문자 상태를 확인하지 못했습니다.
        </p>
      ) : null}
      {status ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <Tag tone={status.enabled ? "alert" : "muted"}>{status.enabled ? "켜짐" : "꺼짐"}</Tag>
            <span className="text-muted-foreground">
              받기로 한 회원 {status.allowed_members}명 · 오늘 {status.used_today}/
              {status.daily_cap}건 · 최근 7일 {status.submitted_7d}건
            </span>
          </div>
          {!status.vault_ready ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              DB Vault 설정이 없어 문자가 나가지 않습니다. docs/member-sms.md의 준비 순서를 확인해
              주세요.
            </p>
          ) : null}
          {status.enabled && status.stuck > 0 ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              15분 넘게 나가지 못한 문자 {status.stuck}건 · Vault 값과 send-member-sms 함수 배포를
              확인해 주세요.
            </p>
          ) : null}
          {status.problems_24h > 0 ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              최근 24시간에 보내지 못했거나 결과를 모르는 문자 {status.problems_24h}건
              {status.last_error ? ` · 마지막 오류 ${status.last_error}` : ""} · 전할 소식에서 직접
              전해 주세요.
            </p>
          ) : null}
          <div className="mt-4 max-w-xl rounded-surface border border-border p-4">
            {!status.enabled ? (
              <p className="text-sm text-muted-foreground">
                켜면 회원 환경설정에 「문자로도 받기」가 나타납니다. 회원이 고르기 전에는 아무에게도
                보내지 않습니다.
              </p>
            ) : null}
            <NoteAction
              key={String(status.enabled)}
              placeholder={status.enabled ? "끄는 이유" : "켜는 이유 (예: 1차 초대 시작)"}
              onDone={load}
              actions={[
                status.enabled
                  ? {
                      label: "회원 문자 끄기",
                      done: "회원 문자를 껐습니다.",
                      variant: "outline",
                      run: (note) => setMemberSms(false, note),
                      confirmation: () =>
                        "문자를 받기로 한 회원에게도 문자가 가지 않아요. 보내려고 기다리던 문자도 취소돼요.",
                    }
                  : {
                      label: "회원 문자 켜기",
                      done: "회원 문자를 켰습니다.",
                      run: (note) => setMemberSms(true, note),
                      confirmation: () =>
                        "회원이 문자를 고를 수 있게 돼요. 고른 회원에게 보내는 문자마다 요금이 들어요.",
                    },
              ]}
            />
          </div>
        </>
      ) : failed ? null : (
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          불러오는 중…
        </p>
      )}
    </section>
  );
}
