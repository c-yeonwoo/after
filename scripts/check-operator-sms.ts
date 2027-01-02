import assert from "node:assert/strict";
import {
  operatorSmsText,
  smsBytes,
  type OperatorSms,
  type OperatorSmsReason,
} from "../supabase/functions/_shared/operator-sms-copy";
import {
  normalizeKoreanMobile,
  sendSolapiSms,
  solapiConfigFromEnv,
} from "../supabase/functions/_shared/solapi";
import { classifySolapi } from "../supabase/functions/_shared/sms-outcome";
import {
  deliverOperatorSms,
  type ClaimedSms,
} from "../supabase/functions/send-operator-sms/handler";
import { notificationCopy } from "../supabase/functions/_shared/notification-copy";

// ── 문구: 모든 종류가 SMS 한 건(90바이트)에 들어간다 ──
const reasons: OperatorSmsReason[] = [
  "content_report",
  "no_show_report",
  "safety_support",
  "meeting_followup",
  "meeting_cancelled",
  "meeting_changed",
  "job_failed",
];
const big = { news: 99, today: 99, cases: 999, likes: 99 };
const all: OperatorSms[] = [
  ...reasons.map((reason) => ({
    target: "operator" as const,
    kind: "urgent" as const,
    reason,
    counts: {},
  })),
  { target: "operator", kind: "news", reason: null, counts: { news: 999 } },
  { target: "operator", kind: "daily", reason: null, counts: big },
  { target: "backup", kind: "escalation", reason: null, counts: {} },
  { target: "operator", kind: "test", reason: null, counts: {} },
];
for (const sms of all) {
  const text = operatorSmsText(sms);
  assert.ok(smsBytes(text) <= 90, `${sms.kind}/${sms.reason}: ${smsBytes(text)} bytes`);
  assert.match(text, /^\[애프터\] /);
  assert.doesNotMatch(text, /undefined|NaN/);
}
assert.equal(new Set(reasons.map((_, i) => operatorSmsText(all[i]))).size, reasons.length);
// 대행자는 관리자 화면에 들어올 수 없다.
assert.doesNotMatch(operatorSmsText(all.find((s) => s.kind === "escalation")!), /aftersunset/);

// ── 번호 정리 ──
assert.equal(normalizeKoreanMobile("010-0000-0000"), "+821000000000");
assert.equal(normalizeKoreanMobile("+82 10 0000 0000"), "+821000000000");
assert.equal(normalizeKoreanMobile("02-000-0000"), null);
assert.equal(normalizeKoreanMobile(""), null);
assert.equal(
  solapiConfigFromEnv((k) => (k === "SOLAPI_API_KEY" ? "k" : undefined)),
  null,
);

// ── 솔라피 요청: 실제 네트워크 없이 형식만 확인한다 ──
const config = { apiKey: "key", apiSecret: "secret", sender: "0200000000" };
let sent: { url: string; init: RequestInit } | null = null;
const reply = (status: number, body: unknown) =>
  (async (url: string, init: RequestInit) => {
    sent = { url, init };
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
const accepted = await sendSolapiSms(
  config,
  { to: "+821000000000", text: "시험", type: "SMS" },
  { fetch: reply(200, { statusCode: "2000", messageId: "M4V1", groupId: "G4V1" }) },
);
assert.deepEqual(accepted, { ok: true, status: 200, code: "2000", ref: "M4V1" });
assert.equal(sent!.url, "https://api.solapi.com/messages/v4/send");
assert.deepEqual(JSON.parse(String(sent!.init.body)), {
  message: { to: "01000000000", from: "0200000000", text: "시험", type: "SMS" },
});
assert.match(
  (sent!.init.headers as Record<string, string>).Authorization,
  /^HMAC-SHA256 apiKey=key, date=\S+, salt=[0-9a-f]{32}, signature=[0-9a-f]{64}$/,
);
assert.ok(sent!.init.signal, "a hung provider call must time out");
// 인증번호는 기존처럼 type 을 정하지 않는다.
await sendSolapiSms(config, { to: "+821000000000", text: "x" }, { fetch: reply(200, "") });
assert.equal("type" in JSON.parse(String(sent!.init.body)).message, false);

// ── 결과 분류 ──
const result = (status: number, code: string | null = null) =>
  classifySolapi({ ok: status < 300, status, code, ref: null });
assert.equal(result(200, "2000").state, "submitted");
assert.equal(result(200).state, "submitted");
assert.deepEqual([result(200, "1030").state, result(200, "1030").retryable], ["failed", false]);
assert.deepEqual([result(400, "x").state, result(400, "x").retryable], ["failed", false]);
assert.deepEqual([result(429).state, result(429).retryable], ["failed", true]);
assert.deepEqual([result(502).state, result(502).retryable], ["unknown", false]);

// ── 발송 판단 ──
const claimed: ClaimedSms = {
  id: "1",
  lease_token: "2",
  target: "operator",
  kind: "urgent",
  reason: "content_report",
  counts: {},
};
const phones = { operator: "+821000000000", backup: null };
const seen: string[] = [];
const send = async (message: { to: string }) => {
  seen.push(message.to);
  return { ok: true, status: 200, code: "2000", ref: "M" };
};
assert.equal((await deliverOperatorSms(claimed, { phones, send })).state, "submitted");
assert.deepEqual(seen, ["+821000000000"]);
const noBackup = await deliverOperatorSms({ ...claimed, target: "backup" }, { phones, send });
assert.deepEqual([noBackup.state, noBackup.error], ["failed", "backup_phone_missing"]);
assert.equal(seen.length, 1, "a missing number must not fall back to the operator");
assert.equal(
  (await deliverOperatorSms(claimed, { phones, send: null })).error,
  "solapi_not_configured",
);
const hung = await deliverOperatorSms(claimed, {
  phones,
  send: () => Promise.reject(new Error("timeout")),
});
assert.deepEqual([hung.state, hung.retryable], ["unknown", false]);

// ── 회원 알림: 취소 문구는 사유를 드러내지 않는다 ──
const cancelled = notificationCopy("meeting_cancelled", { counterpart: "가나다", meetingId: "m" });
assert.doesNotMatch(cancelled.title + cancelled.body, /신고|차단|탈퇴|정지|가나다/);
assert.equal(notificationCopy("photo_rejected", {}).path, "/profile-edit");
assert.equal(notificationCopy("future_kind" as never, {}).path, "/home");

console.log("operator sms checks passed");
