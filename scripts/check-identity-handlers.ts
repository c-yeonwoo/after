import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Transpiler } from "bun";
import { kcpAppOrigin, kcpConfig } from "../supabase/functions/_shared/kcp-direct";
import { localAuthBypassAllowed } from "../supabase/functions/_shared/local-auth";
import {
  normalizeKoreanMobile,
  sendSolapiSms,
  solapiConfigFromEnv,
} from "../supabase/functions/_shared/solapi";

// Execute the actual Edge handlers with isolated transports. No provider/network calls.
const token = "a".repeat(64);
const id = `av${"1".repeat(32)}`;
const env = {
  SUPABASE_URL: "http://kong:8000",
  SUPABASE_ANON_KEY: "test-anon",
  SUPABASE_SERVICE_ROLE_KEY: "test-service",
  PORTONE_STORE_ID: "test-store",
  PORTONE_KCP_IDENTITY_CHANNEL_KEY: "test-channel",
  PORTONE_API_SECRET: "test-secret",
};
async function invoke(
  name: string,
  body: unknown,
  options: {
    env?: Record<string, string | undefined>;
    tables?: Record<string, unknown[]>;
    rpc?: Record<string, unknown>;
    user?: boolean;
    email?: string;
    confirmed?: boolean;
    providerError?: string;
    phoneSettings?: { external: { phone: boolean }; phone_autoconfirm: boolean };
    /** 솔라피가 돌려줄 HTTP 상태. "timeout" 이면 응답이 오지 않는다 */
    sms?: number | "timeout";
  } = {},
) {
  const calls: { name: string; args: unknown }[] = [];
  let providerCalls = 0;
  let handler: (req: Request) => Promise<Response>;
  const db = {
    auth: {
      getUser: async () => ({
        data: {
          user:
            options.user === false
              ? null
              : {
                  id: "user-a",
                  email: options.email,
                  email_confirmed_at: options.confirmed ? "confirmed" : null,
                },
        },
      }),
      signInWithOtp: async (args: unknown) => {
        calls.push({ name: "send-email", args });
        return { error: null };
      },
    },
    rpc: async (name: string, args: unknown) => {
      calls.push({ name, args });
      return { data: options.rpc?.[name] ?? null, error: null };
    },
    from: (name: string) => {
      const result = () => ({ data: options.tables?.[name]?.shift() ?? null, error: null });
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "gte", "gt", "is", "insert", "delete", "update"])
        query[method] = () => query;
      query.maybeSingle = async () => result();
      query.then = (resolve: (v: unknown) => void) => resolve(result());
      return query;
    },
  };
  const source = [
    readFileSync("supabase/functions/_shared/carrier-provider.ts", "utf8"),
    readFileSync(`supabase/functions/${name}/index.ts`, "utf8"),
  ]
    .join("\n")
    .replace(/^import[\s\S]*?;\n/gm, "");
  const code = new Transpiler({ loader: "ts" }).transformSync(source).replace(/^export /gm, "");
  const config = { ...env, ...options.env };
  new Function(
    "Deno",
    "createClient",
    "corsHeaders",
    "readVerifiedCarrierIdentity",
    "localAuthBypassAllowed",
    "kcpAppOrigin",
    "kcpConfig",
    "registerKcp",
    "queryKcp",
    "normalizeKoreanMobile",
    "solapiConfigFromEnv",
    "sendSolapiSms",
    "fetch",
    code,
  )(
    {
      env: { get: (key: string) => config[key] },
      serve: (value: typeof handler) => {
        handler = value;
      },
    },
    () => db,
    {},
    async (_id: string, providerConfig: { storeId: string }) => {
      assert.equal(providerConfig.storeId, env.PORTONE_STORE_ID);
      providerCalls++;
      if (options.providerError) throw Error(options.providerError);
      return { gender: "female", birth: "1994-02-15", phone: "+821012345678", di: "synthetic-di" };
    },
    localAuthBypassAllowed,
    kcpAppOrigin,
    kcpConfig,
    async () => {
      providerCalls++;
      if (options.providerError) throw Error(options.providerError);
      return { callUrl: "https://cert.kcp.co.kr/form", registrationKey: "fixture" };
    },
    async () => {
      providerCalls++;
      return { gender: "female", birth: "1994-02-15", phone: "+821012345678", di: "fixture" };
    },
    normalizeKoreanMobile,
    solapiConfigFromEnv,
    (config: Parameters<typeof sendSolapiSms>[0], message: Parameters<typeof sendSolapiSms>[1]) =>
      sendSolapiSms(config, message, {
        fetch: (async (_url: string, init: RequestInit) => {
          calls.push({ name: "send-sms", args: JSON.parse(String(init.body)) });
          if (options.sms === "timeout") throw new DOMException("timed out", "TimeoutError");
          return Response.json({}, { status: options.sms ?? 200 });
        }) as unknown as typeof fetch,
      }),
    async () => Response.json(options.phoneSettings ?? {}),
  );
  const response = await handler!(
    new Request("http://local.test", {
      method: "POST",
      headers: {
        Authorization: "Bearer synthetic",
        "Content-Type": "application/json",
        Origin: "https://www.aftersunset.kr",
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json(), calls, providerCalls };
}

for (const [url, flag, expected] of [
  ["http://kong:8000", "true", 200],
  ["http://kong:8000", "false", 403],
  ["https://prod.supabase.co", "true", 403],
  ["http://kong.evil.example", "true", 403],
] as const) {
  const r = await invoke(
    "signup-identity",
    { action: "dev-status" },
    {
      env: { SUPABASE_URL: url, DEV_AUTH_BYPASS: flag },
    },
  );
  assert.equal(r.status, expected);
  assert.equal(r.calls.length, 0);
}
assert.equal(
  (
    await invoke(
      "signup-identity",
      { action: "start", token },
      {
        env: { PORTONE_API_SECRET: undefined },
      },
    )
  ).status,
  503,
);

const signupBody = { action: "complete", token, identityVerificationId: id };
const owned = () => ({
  signup_identity_attempts: [
    { session_id: "session-a", created_at: new Date().toISOString(), consumed_at: null },
  ],
  signup_sessions: [{ id: "session-a", verification_id: id }],
});
const completed = owned();
Object.assign(completed.signup_identity_attempts[0], {
  consumed_at: "2026-01-01",
  created_at: "2026-01-01",
});
const replay = await invoke("signup-identity", signupBody, {
  tables: completed,
  rpc: { signup_session_status: { verified: true, birth: "1994-02-15" } },
});
assert.equal(replay.status, 200);
assert.equal(replay.providerCalls, 0);
const other = owned();
other.signup_sessions[0].id = "session-b";
const stolen = await invoke("signup-identity", signupBody, {
  tables: other,
  rpc: { signup_session_status: { verified: false } },
});
assert.equal(stolen.status, 409);
assert.equal(stolen.providerCalls, 0);
const success = await invoke("signup-identity", signupBody, {
  tables: owned(),
  rpc: {
    signup_session_status: { verified: false },
    finish_signup_identity: { verified: true },
  },
});
assert.equal(success.status, 200);
assert.equal(success.providerCalls, 1);
assert.equal((success.calls.at(-1)!.args as { p_gender: string }).p_gender, "female");

const carrierBody = { action: "complete", identityVerificationId: id };
const attempt = () => ({
  user_id: "user-a",
  created_at: new Date().toISOString(),
  consumed_at: null,
});
const carrier = await invoke("carrier-identity", carrierBody, {
  tables: { identity_verification_attempts: [attempt()] },
});
assert.equal(carrier.status, 200);
assert.equal((carrier.calls.at(-1)!.args as { p_gender: string }).p_gender, "female");
const receipt = await invoke("carrier-identity", carrierBody, {
  tables: {
    identity_verification_attempts: [
      { ...attempt(), consumed_at: "2026-01-01", created_at: "2026-01-01" },
    ],
    profiles: [{ birth: "1994-02-15", identity_verified_at: "2026-01-01" }],
  },
});
assert.equal(receipt.status, 200);
assert.equal(receipt.providerCalls, 0);
const stolenCarrier = await invoke("carrier-identity", carrierBody, {
  tables: {
    identity_verification_attempts: [{ ...attempt(), user_id: "user-b" }],
  },
});
assert.equal(stolenCarrier.status, 409);
assert.equal(stolenCarrier.providerCalls, 0);
assert.equal((await invoke("carrier-identity", carrierBody, { user: false })).status, 401);
assert.equal((await invoke("carrier-identity", null)).status, 400);
assert.equal(
  (
    await invoke("carrier-identity", carrierBody, {
      tables: {
        identity_verification_attempts: [attempt()],
      },
      providerError: "verification channel mismatch",
    })
  ).status,
  409,
);

const directEnv = {
  KCP_LIVE_ACCESS: "public",
  CARRIER_IDENTITY_PROVIDER: "kcp_direct",
  KCP_SITE_CODE: "Z9999",
  KCP_ENC_KEY: "fixture",
  SUPABASE_URL: "https://project.supabase.co",
};
const previewEnv = {
  ...directEnv,
  KCP_LIVE_ACCESS: undefined,
};
const invite = "3".repeat(64);
const redeem = await invoke(
  "signup-identity",
  { action: "preview-redeem", token, invite, policyVersion: "test" },
  { env: previewEnv },
);
assert.equal(redeem.status, 200);
assert.equal(redeem.calls[0].name, "redeem_kcp_preview");
assert.equal(
  (redeem.calls[0].args as { p_invite_hash: string }).p_invite_hash,
  new Bun.CryptoHasher("sha256").update(invite).digest("hex"),
);
assert.equal(redeem.providerCalls, 0);
for (const action of ["preview-email", "preview-access", "start", "complete", "phone-account"]) {
  const r = await invoke("signup-identity", { ...signupBody, action }, { env: previewEnv });
  assert.equal(r.status, 403);
  assert.equal(r.calls.length, 0);
  assert.equal(r.providerCalls, 0);
}
for (const action of [
  "preview-redeem",
  "preview-start",
  "preview-complete",
  "preview-check",
  "preview-phone-account",
]) {
  assert.equal(
    (await invoke("signup-identity", { ...signupBody, action }, { env: directEnv })).status,
    403,
  );
}
for (const action of ["preview-start", "preview-complete"]) {
  const r = await invoke("signup-identity", { ...signupBody, action }, { env: previewEnv });
  assert.equal(r.status, 403);
  assert.equal(r.providerCalls, 0);
}
const deviceStart = await invoke(
  "signup-identity",
  { action: "preview-start", token },
  { env: previewEnv, rpc: { has_kcp_preview_session: true } },
);
assert.equal(deviceStart.status, 200);
assert.equal(deviceStart.providerCalls, 1);
const identityOnlyProvision = await invoke(
  "signup-identity",
  { action: "preview-phone-account", token, password: "synthetic-only" },
  {
    env: previewEnv,
    rpc: { has_kcp_preview_session: true },
  },
);
assert.equal(identityOnlyProvision.status, 403);
assert.ok(!identityOnlyProvision.calls.some((call) => call.name === "signup_account_phone"));
const admissionUnavailable = await invoke(
  "signup-identity",
  { action: "preview-start", token },
  {
    env: previewEnv,
    rpc: { has_kcp_preview_session: true, kcp_signup_invited: true },
  },
);
assert.equal(admissionUnavailable.status, 503);
assert.equal(admissionUnavailable.providerCalls, 0);
const wrongInvitePhone = await invoke(
  "signup-identity",
  { ...signupBody, action: "preview-complete" },
  {
    env: previewEnv,
    tables: {
      ...owned(),
      kcp_direct_registrations: [
        { registration_key: "fixture", returned_at: new Date().toISOString() },
      ],
    },
    rpc: {
      has_kcp_preview_session: true,
      kcp_signup_invited: true,
      signup_session_status: { verified: false },
      kcp_signup_phone_matches: false,
    },
  },
);
assert.equal(wrongInvitePhone.status, 403);
assert.ok(!wrongInvitePhone.calls.some((call) => call.name === "finish_signup_identity"));
for (const [env, reason, expected] of [
  [previewEnv, "carrier refusal A123", "carrier refusal A123"],
  [previewEnv, "carrier refusal A123 synthetic private detail", "verification unavailable"],
  [directEnv, "carrier refusal A123", "verification unavailable"],
] as const) {
  const result = await invoke(
    "signup-identity",
    { action: env === previewEnv ? "preview-start" : "start", token },
    { env, rpc: { has_kcp_preview_session: true }, providerError: reason },
  );
  assert.equal(result.status, 503);
  assert.equal(result.body.error, expected);
}

assert.equal(
  (await invoke("carrier-identity", { action: "start" }, { env: previewEnv })).status,
  403,
);
for (const isSignup of [true, false]) {
  const name = isSignup ? "signup-identity" : "carrier-identity";
  const rpc = {
    signup_session_status: { verified: false },
    finish_signup_identity: { verified: true },
  };
  const tables = () => (isSignup ? owned() : { identity_verification_attempts: [attempt()] });
  const start = { action: "start", ...(isSignup ? { token } : {}) };
  const profile = () => ({ profiles: [{ account_state: "active", identity_verified_at: null }] });
  const launched = await invoke(name, start, { env: directEnv, tables: profile(), rpc });
  assert.equal(launched.status, 200);
  assert.equal(launched.body.provider, "kcp_direct");
  assert.equal(launched.body.registrationKey, "fixture");
  assert.ok(!Object.hasOwn(launched.body, "key"));
  const failed = await invoke(name, start, {
    env: directEnv,
    tables: profile(),
    rpc,
    providerError: "registration unavailable",
  });
  assert.equal(failed.status, 503);
  for (const returned of [false, true]) {
    const completed = await invoke(name, isSignup ? signupBody : carrierBody, {
      env: directEnv,
      rpc,
      tables: {
        ...tables(),
        kcp_direct_registrations: [
          { registration_key: "fixture", returned_at: returned ? "2026-01-01" : null },
        ],
      },
    });
    assert.equal(completed.status, returned ? 200 : 409);
    assert.equal(completed.providerCalls, returned ? 1 : 0);
  }
}

for (const [url, flag, bypass, expected] of [
  ["http://kong:8000", "true", true, 200],
  ["http://kong:8000", "false", true, 403],
  ["https://prod.supabase.co", "true", true, 403],
  ["http://kong:8000", "true", false, 503],
] as const) {
  const r = await invoke(
    "phone-otp",
    { phone: "01012345678", bypass },
    {
      env: { SUPABASE_URL: url, DEV_AUTH_BYPASS: flag },
      rpc: { issue_phone_code: "123456" },
    },
  );
  assert.equal(r.status, expected);
  assert.equal(r.calls.length, expected === 200 ? 1 : 0);
  assert.equal(r.body.devCode, expected === 200 ? "123456" : undefined);
}
assert.equal(
  (await invoke("phone-otp", { phone: "01012345678", bypass: true }, { user: false })).status,
  401,
);
for (const [sms, expected] of [
  [200, 200],
  [400, 502],
  ["timeout", 502],
] as const) {
  const r = await invoke(
    "phone-otp",
    { phone: "010-1234-5678" },
    {
      env: { SOLAPI_API_KEY: "k", SOLAPI_API_SECRET: "s", SOLAPI_SENDER: "0200000000" },
      rpc: { issue_phone_code: "123456" },
      sms,
    },
  );
  assert.equal(r.status, expected);
  assert.equal(r.body.sent, expected === 200 ? true : undefined);
  assert.equal(r.body.devCode, undefined);
  assert.deepEqual(r.calls.at(-1), {
    name: "send-sms",
    args: {
      message: {
        to: "01012345678",
        from: "0200000000",
        text: "[애프터] 인증번호 123456. 3분 안에 입력해 주세요.",
      },
    },
  });
}
console.log(
  "Identity Edge handlers: bypass refusal, ownership, completion receipts, provider validation PASS",
);
