import { supabase } from "@/lib/supabase";
import { VISIT_SOURCES, visitSource, type VisitSource } from "@/lib/visitSource";

type VisitStep = "landing" | "signup" | "joined";

const KEY = "after:visit";
type Visit = { source: VisitSource; steps: string[] };
let visit: Visit | null = null;

/**
 * 가입 도중 본인확인이나 카카오 화면을 다녀오면 페이지가 새로 열려 경로를 잃는다. 그래서 접은
 * 경로 이름과 이미 센 단계만 이 탭에 둔다. 탭을 닫으면 사라지고, 누구인지 알 수 있는 값은 없다.
 */
function currentVisit(): Visit {
  if (visit) return visit;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Visit | null;
    if (saved && Object.hasOwn(VISIT_SOURCES, saved.source) && Array.isArray(saved.steps))
      return (visit = saved);
  } catch {
    // 저장소를 못 쓰면 이 화면에서만 센다.
  }
  return (visit = { source: visitSource(window.location.href, document.referrer), steps: [] });
}

/** 방문 수를 센다. 사람을 구별하지 않는다 — 서버에는 단계와 유입 경로만 보낸다. */
export function countVisit(step: VisitStep) {
  if (typeof window === "undefined") return;
  const { source, steps } = currentVisit();
  if (steps.includes(step)) return;
  steps.push(step);
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ source, steps }));
  } catch {
    // 위와 같다.
  }
  // 세지 못해도 화면은 그대로 쓴다.
  void supabase.rpc("count_visit", { p_step: step, p_source: source }).then(
    () => undefined,
    () => undefined,
  );
}
