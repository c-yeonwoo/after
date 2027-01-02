// 회원 문자 워커. member_sms_tick(5분 cron)이 보낼 것이 있을 때만 부른다.
//
// 운영자가 「회원 문자 켜기」를 누르고 회원이 받기를 고른 경우에만 대기열이 생긴다.
// 필요한 시크릿: SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_SENDER(인증번호와 공용).
// 번호와 본문은 로그에 남기지 않는다.
import { createClient } from "npm:@supabase/supabase-js@2";

import { sendSolapiSms, solapiConfigFromEnv } from "../_shared/solapi.ts";
import { deliverMemberSms, type ClaimedMemberSms } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  // JWT 검증만으로는 일반 회원 토큰도 통과한다. cron 의 service-role 만 받는다.
  if (!SERVICE_ROLE_KEY || req.headers.get("authorization") !== `Bearer ${SERVICE_ROLE_KEY}`)
    return json({ error: "unauthorized" }, 401);

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const { data, error } = await db.rpc("claim_member_sms", { p_limit: 10 });
  if (error) {
    console.error("send-member-sms claim failed", error.code);
    return json({ error: "claim failed" }, 500);
  }

  const solapi = solapiConfigFromEnv((key) => Deno.env.get(key));
  const send = solapi
    ? (message: Parameters<typeof sendSolapiSms>[1]) => sendSolapiSms(solapi, message)
    : null;
  const summary = { submitted: 0, failed: 0, unknown: 0 };
  for (const sms of (data ?? []) as ClaimedMemberSms[]) {
    const outcome = await deliverMemberSms(sms, send);
    summary[outcome.state]++;
    const finished = await db.rpc("finish_member_sms", {
      p_id: sms.id,
      p_lease_token: sms.lease_token,
      p_state: outcome.state,
      p_error_code: outcome.error,
      p_provider_ref: outcome.ref,
      p_retryable: outcome.retryable,
    });
    // 기록에 실패하면 임대가 끝난 뒤 unknown 으로 닫힌다. 다시 보내지 않는다.
    if (finished.error) console.error("send-member-sms finish failed", finished.error.code);
  }
  return json(summary);
});
