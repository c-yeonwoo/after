import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { PairReasonPanel, PairReasonTag } from "@/components/admin/PairReasonPanel";
import { ReviewError, ReviewHeader } from "@/components/admin/ReviewWorkspace";
import { useReviewGuard, useReviewQueue } from "@/components/admin/useReviewWorkspace";
import { fetchPairReasons } from "@/lib/admin";
import { cn } from "@/lib/utils";

const UUID = /^[0-9a-f-]{36}$/i;
const id = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value : undefined);

export const Route = createFileRoute("/admin/reasons")({
  validateSearch: (
    s: Record<string, unknown>,
  ): { member?: string; male?: string; female?: string } => ({
    member: id(s.member),
    male: id(s.male),
    female: id(s.female),
  }),
  component: ReasonsTab,
});

function ReasonsTab() {
  const { member } = Route.useSearch();
  return <ReasonsWorkspace key={member ?? "all"} member={member} />;
}

/**
 * 소개 이유.
 *
 * 여성은 상대가 승인되는 즉시 카드를 보므로, 사진을 승인하기 전에 여기서 먼저 쓴다.
 */
function ReasonsWorkspace({ member }: { member?: string }) {
  const { male, female } = Route.useSearch();
  const fetchRows = useCallback(() => fetchPairReasons(member), [member]);
  const { data, loading, error, load } = useReviewQueue(fetchRows);
  const [editing, setEditing] = useState({ dirty: false, busy: false });
  const [refreshKey, setRefreshKey] = useState(0);
  const { ask, dialog } = useReviewGuard(editing.dirty, editing.busy);
  const panel = useRef<HTMLDivElement>(null);
  const selected = male && female ? `${male}:${female}` : null;
  useEffect(() => {
    if (selected && window.matchMedia("(max-width: 1279px)").matches) {
      document.querySelector("main")?.scrollTo(0, 0);
      panel.current?.focus({ preventScroll: true });
    }
  }, [selected]);
  const shown = data?.items.find((item) => `${item.male_id}:${item.female_id}` === selected);
  const owner = data?.items.find((item) => item.male_id === member || item.female_id === member);
  const total = data ? data.ready + data.stale + data.missing : 0;
  return (
    <section>
      <ReviewHeader
        title="소개 이유"
        description="아직 열지 않은 쌍마다 두 분에게 전할 이유를 씁니다. 사진을 승인하기 전에 써 두면 첫 소개부터 보여요."
        loading={loading}
        disabled={editing.busy}
        onRefresh={() =>
          ask(() => {
            setRefreshKey((value) => value + 1);
            void load();
          })
        }
      />
      {dialog}
      {error && <ReviewError loading={loading} retry={() => void load()} />}
      {member && (
        <p className="mb-4 text-sm">
          {owner
            ? `${(owner.male_id === member ? owner.male_name : owner.female_name) ?? "회원"}님과 이어질 수 있는 쌍만 보고 있어요.`
            : "한 회원과 이어질 수 있는 쌍만 보고 있어요."}{" "}
          <Link
            to="/admin/reasons"
            className="inline-flex min-h-11 items-center font-semibold text-primary-strong underline-offset-4 hover:underline"
          >
            모든 쌍 보기
          </Link>
        </p>
      )}
      {data === null ? (
        loading && (
          <p role="status" className="text-sm text-muted-foreground">
            쌍을 불러오는 중…
          </p>
        )
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[20rem_minmax(0,1fr)]">
          <div className={cn("min-w-0", selected && "hidden xl:block")}>
            <p className="text-sm tabular-nums text-muted-foreground">
              재확인 {data.stale} · 아직 없음 {data.missing} · 작성됨 {data.ready}
            </p>
            {total === 0 ? (
              <p className="mt-3 rounded-surface bg-card p-5 text-sm text-muted-foreground">
                지금 이유를 쓸 쌍이 없어요. 프로필을 마친 회원끼리 만남 지역이 겹치면 나타나요.
              </p>
            ) : (
              <>
                <ul className="mt-3 space-y-2" aria-label="소개 이유 목록">
                  {data.items.map((item) => {
                    const key = `${item.male_id}:${item.female_id}`;
                    return (
                      <li key={key}>
                        <Link
                          to="/admin/reasons"
                          search={{ member, male: item.male_id, female: item.female_id }}
                          aria-current={key === selected ? "true" : undefined}
                          className="app-elevated pressable block rounded-surface bg-card px-4 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=true]:bg-selection"
                        >
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                            {item.male_name ?? "이름 없음"} · {item.female_name ?? "이름 없음"}
                            <PairReasonTag status={item.status} />
                          </span>
                          {item.liked && (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              여성이 호감을 보냈어요
                            </span>
                          )}
                          {item.reason && (
                            <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                              {item.reason}
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {total > data.items.length && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    먼저 볼 {data.items.length}쌍만 표시했어요.
                  </p>
                )}
                <p className="mt-3 break-keep text-xs leading-relaxed text-muted-foreground">
                  회원의 비공개 조건 때문에 실제로는 소개되지 않는 쌍이 섞여 있을 수 있어요.
                </p>
              </>
            )}
          </div>
          <div
            ref={panel}
            tabIndex={-1}
            className={cn("min-w-0 outline-none", !selected && "hidden xl:block")}
          >
            {male && female ? (
              <>
                <Link
                  to="/admin/reasons"
                  search={{ member }}
                  className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground xl:hidden"
                >
                  <ArrowLeft className="size-4" aria-hidden="true" />
                  목록으로
                </Link>
                {shown && (
                  <h2 className="mb-3 text-lg font-semibold">
                    {shown.male_name ?? "이름 없음"} · {shown.female_name ?? "이름 없음"}
                  </h2>
                )}
                <PairReasonPanel
                  key={`${selected}:${refreshKey}`}
                  maleId={male}
                  femaleId={female}
                  onSaved={() => void load()}
                  onEditingChange={setEditing}
                />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                쌍을 고르면 두 분의 글과 원래 답이 여기에 열려요.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
