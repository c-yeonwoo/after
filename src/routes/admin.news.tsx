import { createFileRoute, Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Tag } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { fetchMemberNews, markMemberNews, type MemberNewsItem } from "@/lib/admin";
import { BRAND } from "@/lib/brand";
import { notificationCopy } from "../../supabase/functions/_shared/notification-copy";

export const Route = createFileRoute("/admin/news")({ component: AdminNews });

const TIME = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** 대화방에 그대로 붙여 넣는 글. 앱 알림과 같은 문구에 여는 주소만 더한다. */
function newsMessage(item: MemberNewsItem) {
  const copy = notificationCopy(item.kind, {
    counterpart: item.counterpart_name,
    meetingId: item.meeting_id,
    requestUsedAt: item.request_used_at,
  });
  return `[${BRAND.name}] ${copy.title}\n${copy.body}\nhttps://${BRAND.domain}${copy.path}`;
}

/**
 * 전할 소식.
 *
 * 웹 회원은 앱 푸시를 받지 못한다. 첫 초대에서는 운영자가 초대한 대화방에서 직접
 * 전한다. 회원이 앱에서 먼저 읽거나 상황이 끝나면 목록에서 저절로 빠진다.
 */
function AdminNews() {
  const [items, setItems] = useState<MemberNewsItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await fetchMemberNews();
      if (id !== request.current) return;
      setItems(next);
      setFailed(false);
      setCheckedAt(new Date());
    } catch {
      if (id === request.current) setFailed(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.current += 1;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  async function copy(item: MemberNewsItem) {
    try {
      await navigator.clipboard.writeText(newsMessage(item));
      toast.success("문구를 복사했어요.");
    } catch {
      toast.error("복사하지 못했어요. 문구를 눌러 선택한 뒤 복사해 주세요.");
    }
  }

  async function undo(id: string) {
    try {
      await markMemberNews(id, false);
      await load();
    } catch {
      toast.error("되돌리지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
  }

  async function done(item: MemberNewsItem) {
    setBusy(item.id);
    try {
      await markMemberNews(item.id, true);
      toast.success(`${item.user_name ?? "회원"}님에게 전한 것으로 표시했어요.`, {
        action: { label: "되돌리기", onClick: () => void undo(item.id) },
      });
      await load();
    } catch {
      toast.error("표시하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(null);
    }
  }

  const now = checkedAt?.getTime() ?? Date.now();

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">전할 소식</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            앱에서 아직 읽지 않은 소식이에요. 초대한 대화방에 문구를 붙여 넣고 전달 완료를 눌러
            주세요. 회원이 먼저 읽으면 목록에서 빠져요.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw
            className={`size-3.5 motion-reduce:animate-none ${loading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          새로고침
        </Button>
      </div>

      {failed ? (
        <p
          role="alert"
          className="mt-5 rounded-surface border border-destructive/30 px-4 py-3 text-sm"
        >
          소식을 확인하지 못했습니다.
          {items ? " 마지막으로 확인한 목록을 보여 드려요." : " 새로고침해 주세요."}
        </p>
      ) : null}

      {items === null ? (
        failed ? null : (
          <p role="status" className="mt-6 text-sm text-muted-foreground">
            불러오는 중…
          </p>
        )
      ) : items.length === 0 ? (
        <p className="mt-6 rounded-surface border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          지금 전할 소식이 없습니다.
        </p>
      ) : (
        <ul className="mt-6 space-y-4" aria-label="전할 소식 목록">
          {items.map((item) => {
            const soon = item.due_at !== null && Date.parse(item.due_at) - now < 6 * 60 * 60 * 1000;
            // 만남 요청을 하루 넘게 읽지 않았다. 자동으로 취소하지 않고 사흘까지 열어 두므로
            // 그동안 운영자가 직접 알려야 한다.
            const unreadPastDay =
              item.request_used_at !== null &&
              now - Date.parse(item.request_used_at) > 24 * 60 * 60 * 1000;
            return (
              <li
                key={item.id}
                data-news-id={item.id}
                className="app-elevated rounded-surface bg-card p-5"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link
                    to="/admin/members/$id"
                    params={{ id: item.user_id }}
                    className="font-semibold underline-offset-2 hover:underline"
                  >
                    {item.user_name ?? "(이름 없음)"}
                  </Link>
                  {unreadPastDay ? (
                    <Tag tone="alert">하루 넘게 읽지 않음 · 직접 알려 주세요</Tag>
                  ) : null}
                  {item.due_at ? (
                    <Tag tone={soon ? "alert" : "muted"}>
                      {TIME.format(new Date(item.due_at))}까지
                    </Tag>
                  ) : null}
                  {item.sms_sent_at ? (
                    <Tag tone="muted">문자 보냄 {TIME.format(new Date(item.sms_sent_at))}</Tag>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {TIME.format(new Date(item.created_at))} 생김
                  </span>
                </div>
                <p className="mt-3 rounded-control bg-surface-subtle p-3 text-sm leading-relaxed break-words whitespace-pre-wrap select-all">
                  {newsMessage(item)}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => void copy(item)}>
                    문구 복사
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy === item.id}
                    onClick={() => void done(item)}
                  >
                    전달 완료
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
