import { useEffect, useState } from "react";

import { fetchVisitCounts, type AdminVisitCounts } from "@/lib/admin";
import { VISIT_SOURCES, type VisitSource } from "@/lib/visitSource";

/** 어디서 와서 어디까지 갔는지. 사람을 구별하지 않는 건수라 같은 사람이 여러 번 셀 수 있다. */
export function VisitCounts() {
  const [data, setData] = useState<AdminVisitCounts | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchVisitCounts().then(
      (value) => active && setData(value),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <section aria-labelledby="visit-counts" className="mt-8 border-t border-border pt-5">
      <h2 id="visit-counts" className="text-sm font-semibold">
        방문과 유입 경로 · 최근 14일
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        사람을 구별하지 않은 방문 건수예요. 같은 사람이 나중에 다시 오면 또 셉니다. 링크 끝에{" "}
        <code>?from=blind</code>처럼 붙이면 그 경로로 셉니다.
      </p>
      {failed ? (
        <p role="alert" className="mt-3 text-sm">
          방문 수를 불러오지 못했습니다.
        </p>
      ) : !data ? (
        <p className="mt-3 text-sm text-muted-foreground">불러오는 중…</p>
      ) : data.sources.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">아직 센 방문이 없습니다.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[20rem] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="py-2 font-medium">
                  경로
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  첫 화면
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  가입 화면
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  계정 생성
                </th>
              </tr>
            </thead>
            <tbody>
              {data.sources.map((row) => (
                <tr key={row.source} className="border-b border-border/60">
                  <th scope="row" className="py-2 text-left font-medium">
                    {VISIT_SOURCES[row.source as VisitSource] ?? row.source}
                  </th>
                  <td className="py-2 text-right">{row.landing}</td>
                  <td className="py-2 text-right">{row.signup}</td>
                  <td className="py-2 text-right">{row.joined}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
