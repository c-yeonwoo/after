import { matchingHint } from "@/lib/matchingHint";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import type { HaruBatchStatus } from "@/lib/admin";

const stages = [
  ["total", "가입 회원"],
  ["completed", "프로필 작성 완료"],
  ["phone", "휴대폰 인증"],
  ["photos", "사진 3장 이상 승인"],
  ["pending", "사진 검수 대기"],
  ["eligible", "소개 가능"],
  ["sufficient", "그중 공개 선호 2개 영역 이상"],
] as const;
const reasons: Record<string, string> = {
  goal: "관계 목표 차이",
  schedule: "가능 요일 불일치",
  busy: "진행 중인 소개·약속",
  evidence: "공개 선호 일치 부족",
  review: "운영팀 확인 중",
  reserved: "다른 추천과 중복",
  previous: "이전 소개",
  ineligible: "자격 변경",
  ready: "동시 검토로 보류",
};

export function MatchingFunnel({ batch }: { batch: HaruBatchStatus }) {
  const f = batch.funnel;
  if (!f) return null;
  const { female, male } = f.population;
  const pending = female.pending + male.pending;
  const comparison = batch.mode === "shadow" ? batch.comparison : null;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="text-base font-semibold leading-snug">
          소개 가능 · 여성 {female.eligible}명 · 남성 {male.eligible}명
        </p>
        {pending > 0 && (
          <Link
            className="pressable inline-flex min-h-11 items-center text-sm font-semibold text-primary-strong"
            to="/admin/photos"
            search={{ state: "pending" }}
          >
            사진 검수 {pending}건
          </Link>
        )}
      </div>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{matchingHint(f)}</p>
      {comparison && (
        <p className="mt-3 text-sm tabular-nums">
          직전 비교 · 1순위 {batch.ready}쌍 · 다음 순위 {comparison.next}쌍 · 수동 검토{" "}
          {comparison.manual}쌍
        </p>
      )}
      <details className="group mt-1">
        <summary className="pressable flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-primary-strong">
          가입 현황과 보류 사유{" "}
          <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="grid gap-x-8 gap-y-5 pb-3 text-sm tabular-nums md:grid-cols-2">
          <div>
            <table className="w-full text-right">
              <caption className="pb-2 text-left text-xs text-muted-foreground">
                현재 활성 회원 · 운영자와 심사용 제외
              </caption>
              <thead>
                <tr className="text-muted-foreground">
                  <th className="text-left" scope="col">
                    확인 항목
                  </th>
                  <th scope="col">여성</th>
                  <th scope="col">남성</th>
                </tr>
              </thead>
              <tbody>
                {stages.map(([key, label]) => (
                  <tr
                    key={key}
                    className={
                      key === "eligible"
                        ? "bg-selection text-selection-foreground font-semibold"
                        : ""
                    }
                  >
                    <th className="py-1.5 text-left font-normal" scope="row">
                      {label}
                    </th>
                    <td>{female[key]}</td>
                    <td>{male[key]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              항목별 인원은 중복될 수 있어요. 통신사 본인확인 필수 설정은{" "}
              {f.carrier_required ? "켜져" : "꺼져"} 있어요.
            </p>
          </div>
          <div>
            <h3 className="font-semibold">
              후보 노출 {f.seen}쌍 · 현재 호감 {f.likes}건
            </h3>
            <dl className="mt-2 space-y-1.5">
              {(
                [
                  ["소개 자격 미충족", f.eligibility],
                  ["만남 지역 불일치", f.area],
                  ["차단 등 제외", f.exclusion],
                  ["이미 대기·소개·만료", f.known],
                  ["새 후보", f.pool],
                ] as const
              ).map(([label, count]) => (
                <div className="flex justify-between gap-2" key={label}>
                  <dt>{label}</dt>
                  <dd>{count}건</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              호감은 처음 걸린 조건에만 집계해요. 새 후보는 다음 정기 검사에서 달라질 수 있어요.
            </p>
            {comparison && (
              <>
                <h3 className="mt-4 font-semibold">직전 검사에서 1순위 보류 {comparison.held}명</h3>
                <ul>
                  {Object.entries(comparison.reasons).map(([why, n]) => (
                    <li key={why} className="mt-1 flex justify-between gap-2">
                      <span>{reasons[why] ?? "기타"}</span>
                      <span>{n}명</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  다음 순위는 같은 기준을 통과했어요. 공개 선호가 적고 공통점이 있는 쌍은 수동
                  검토로만 분류해요. 두 분을 중복 집계하지 않아요.
                </p>
              </>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
