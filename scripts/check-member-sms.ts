import assert from "node:assert/strict";
import { MEMBER_SMS_KINDS, memberSmsText } from "../supabase/functions/_shared/member-sms-copy";
import { smsBytes } from "../supabase/functions/_shared/operator-sms-copy";
import {
  deliverMemberSms,
  type ClaimedMemberSms,
} from "../supabase/functions/send-member-sms/handler";

// ── 문구: 한 건(90바이트)에 들어가고, 잠금화면에 이름·날짜·링크 변수가 보이지 않는다 ──
for (const kind of MEMBER_SMS_KINDS) {
  const text = memberSmsText(kind);
  assert.ok(smsBytes(text) <= 90, `${kind}: ${smsBytes(text)} bytes`);
  assert.match(text, /^\[애프터\] .+\naftersunset\.kr\/(home|requests)$/);
  assert.doesNotMatch(text, /undefined|님|\d/);
}

// ── 발송 ──
const sms: ClaimedMemberSms = {
  id: "a",
  kind: "meeting_requested",
  phone: "010-0000-0000",
  lease_token: "b",
};
const sent: { to: string; text: string; type: string }[] = [];
const ok = { ok: true, status: 200, code: "2000", ref: "m1" };
assert.deepEqual(
  await deliverMemberSms(sms, async (message) => {
    sent.push(message);
    return ok;
  }),
  { state: "submitted", error: null, ref: "m1", retryable: false },
);
assert.deepEqual(sent, [
  { to: "+821000000000", text: memberSmsText("meeting_requested"), type: "SMS" },
]);
assert.equal((await deliverMemberSms(sms, null)).error, "solapi_not_configured");
assert.equal(
  (await deliverMemberSms({ ...sms, phone: "02-000-0000" }, async () => ok)).error,
  "phone_invalid",
);
// 결과를 모르면 다시 보내지 않는다.
const lost = await deliverMemberSms(sms, async () => {
  throw new Error("timeout");
});
assert.deepEqual([lost.state, lost.retryable], ["unknown", false]);
const busy = await deliverMemberSms(sms, async () => ({
  ok: false,
  status: 429,
  code: "TooMany",
  ref: null,
}));
assert.deepEqual([busy.state, busy.retryable], ["failed", true]);

console.log("member sms: ok");
