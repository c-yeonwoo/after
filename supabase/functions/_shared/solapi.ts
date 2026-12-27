// 솔라피 단건 발송. 인증번호(phone-otp)와 운영자 문자(send-operator-sms)가 함께 쓴다.
// https://solapi.com/developers/api/start — HMAC-SHA256 서명 헤더로 인증한다.
//
// 이 파일은 번호와 본문을 로그에 남기지 않고, 오류에도 싣지 않는다.

export type SolapiConfig = { apiKey: string; apiSecret: string; sender: string };

export type SolapiResult = {
  /** HTTP 응답이 성공이었는가 */
  ok: boolean;
  status: number;
  /** 접수 상태 코드. 2000 = 정상 접수 (https://solapi.com/developers/api/msgstatus) */
  code: string | null;
  /** 접수번호. 솔라피 콘솔에서 찾을 때 쓴다 */
  ref: string | null;
};

export function solapiConfigFromEnv(env: (key: string) => string | undefined): SolapiConfig | null {
  const apiKey = env("SOLAPI_API_KEY");
  const apiSecret = env("SOLAPI_API_SECRET");
  const sender = env("SOLAPI_SENDER");
  return apiKey && apiSecret && sender ? { apiKey, apiSecret, sender } : null;
}

/** 010-1234-5678 · 01012345678 · +82 10… → +821012345678. 휴대폰 번호만 받는다. */
export function normalizeKoreanMobile(raw: string): string | null {
  const digits = raw.replace(/[^0-9+]/g, "");
  const local = digits.startsWith("+82") ? `0${digits.slice(3)}` : digits;
  if (!/^01[016789][0-9]{7,8}$/.test(local)) return null;
  return `+82${local.slice(1)}`;
}

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/**
 * 한 건을 보낸다. 응답이 오면 거절이어도 결과로 돌려준다.
 * 시간 초과나 연결 끊김은 던진다 — 접수됐는지 알 수 없으므로 부르는 쪽이 재발송하면 안 된다.
 */
export async function sendSolapiSms(
  config: SolapiConfig,
  /** +8210… 형식 */
  message: { to: string; text: string; type?: "SMS" },
  options: { timeoutMs?: number; fetch?: typeof fetch } = {},
): Promise<SolapiResult> {
  const date = new Date().toISOString();
  const salt = crypto.randomUUID().replace(/-/g, "");
  const signature = await hmacHex(config.apiSecret, date + salt);
  const res = await (options.fetch ?? fetch)("https://api.solapi.com/messages/v4/send", {
    method: "POST",
    headers: {
      Authorization: `HMAC-SHA256 apiKey=${config.apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        // 솔라피는 국내 번호를 0으로 시작하는 형태로 받는다.
        to: `0${message.to.slice(3)}`,
        from: config.sender,
        text: message.text,
        ...(message.type ? { type: message.type } : {}),
      },
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  });
  // 본문을 못 읽어도 HTTP 결과는 확정됐다.
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return {
    ok: res.ok,
    status: res.status,
    code: text(body?.statusCode) ?? text(body?.errorCode),
    ref: text(body?.messageId) ?? text(body?.groupId),
  };
}
