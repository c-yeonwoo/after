import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  carrierConfig,
  isKcpDevicePreview,
  startCarrierProvider,
  finishCarrierProvider,
} from "../_shared/carrier-provider.ts";
import { localAuthBypassAllowed } from "../_shared/local-auth.ts";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function phoneSignupReady(url: string): Promise<boolean> {
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!key) return false;
  try {
    const response = await fetch(new URL("/auth/v1/settings", url), {
      headers: { apikey: key },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const settings = await response.json();
    return settings.external?.phone === true && settings.phone_autoconfirm === false;
  } catch {
    return false;
  }
}

// The caller has no account yet. A random signup capability and its prior
// server-side consent record authorize only this one registration attempt.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (Number(req.headers.get("content-length") ?? 0) > 4096)
    return json({ error: "invalid request" }, 413);
  let body: {
    action?: string;
    invite?: string;
    policyVersion?: string;
    password?: string;
    token?: string;
    identityVerificationId?: string;
  };
  try {
    const raw = await req.text();
    if (raw.length > 4096) return json({ error: "invalid request" }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return json({ error: "invalid json" }, 400);
    body = parsed;
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  if (body.action === "dev-status") {
    const enabled = localAuthBypassAllowed(
      Deno.env.get("DEV_AUTH_BYPASS"),
      Deno.env.get("SUPABASE_URL"),
    );
    return json(
      enabled ? { enabled: true } : { error: "dev bypass disabled" },
      enabled ? 200 : 403,
    );
  }
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const config = carrierConfig();
  // Provisioning consumes an existing DB receipt and performs no provider lookup.
  if (!url || !serviceKey || (!config && body.action !== "phone-account"))
    return json({ error: "not configured" }, 503);
  const preview = config !== null && isKcpDevicePreview(config);
  const isPreviewAction = [
    "preview-redeem",
    "preview-start",
    "preview-complete",
    "preview-phone-account",
    "preview-check",
  ].includes(body.action ?? "");
  if (isPreviewAction && !preview) return json({ error: "preview closed" }, 403);
  if (preview && !isPreviewAction) return json({ error: "preview denied" }, 403);
  if (typeof body.token !== "string" || !/^[0-9a-f]{64}$/.test(body.token))
    return json({ error: "invalid request" }, 400);
  const db = createClient(url, serviceKey);
  try {
    if (body.action === "preview-redeem") {
      if (
        typeof body.invite !== "string" ||
        !/^[0-9a-f]{64}$/.test(body.invite) ||
        typeof body.policyVersion !== "string" ||
        body.policyVersion.length > 64
      )
        return json({ error: "preview denied" }, 403);
      const { error } = await db.rpc("redeem_kcp_preview", {
        p_invite_hash: await sha256(body.invite),
        p_token: body.token,
        p_policy_version: body.policyVersion,
      });
      if (error?.code === "42501") return json({ error: "preview denied" }, 403);
      if (error) throw new Error(error.message);
      const purpose = await db.rpc("kcp_signup_invited", { p_token: body.token });
      if (purpose.error) throw new Error("verification unavailable");
      if (purpose.data === true && !(await phoneSignupReady(url)))
        return json({ error: "enrollment unavailable" }, 503);
      return json({ redeemed: true, signup: purpose.data === true });
    }
    if (preview) {
      const { data, error } = await db.rpc("has_kcp_preview_session", { p_token: body.token });
      if (error) throw Error("verification unavailable");
      if (data !== true) return json({ error: "preview denied" }, 403);
      if (["preview-start", "preview-phone-account", "preview-check"].includes(body.action ?? "")) {
        const pilot = await db.rpc("kcp_signup_invited", { p_token: body.token });
        if (pilot.error) throw Error("verification unavailable");
        if (body.action !== "preview-start" && pilot.data !== true)
          return json({ error: "preview denied" }, 403);
        if (pilot.data === true && !(await phoneSignupReady(url)))
          return json({ error: "enrollment unavailable" }, 503);
        if (body.action === "preview-check") return json({ ready: true });
      }
    }
    const action =
      body.action === "preview-start"
        ? "start"
        : body.action === "preview-complete"
          ? "complete"
          : body.action === "preview-phone-account"
            ? "phone-account"
            : body.action;
    if (!["start", "complete", "phone-account"].includes(action ?? ""))
      return json({ error: "invalid request" }, 400);
    if (action === "phone-account") {
      const password = body.password;
      if (
        typeof password !== "string" ||
        password.length < 8 ||
        new TextEncoder().encode(password).length > 72
      )
        return json({ error: "weak password" }, 400);
      const { data: phone, error } = await db.rpc("signup_account_phone", { p_token: body.token });
      if (error || !phone) throw new Error(error?.message ?? "signup identity required");
      const { error: provisionError } = await db.auth.admin.createUser({
        phone,
        password,
        phone_confirm: true,
        app_metadata: { after_phone_signup: true },
      });
      // A lost response can leave an Auth user without a profile. The original
      // password must still succeed in GoTrue. Never overwrite an existing password.
      if (
        provisionError &&
        !["phone_exists", "user_already_exists"].includes(provisionError.code ?? "")
      ) {
        if (provisionError.code === "weak_password") return json({ error: "weak password" }, 400);
        throw new Error("signup unavailable");
      }
      return json({ phone });
    }
    if (!config) return json({ error: "not configured" }, 503);
    if (action === "start") {
      const id = `av${crypto.randomUUID().replaceAll("-", "")}`;
      const { error } = await db.rpc("start_signup_identity", { p_token: body.token, p_id: id });
      if (error) throw new Error(error.message);
      return json(await startCarrierProvider(db, config, id, "signup", req.headers.get("origin")));
    }
    const id = body.identityVerificationId;
    if (!id || !/^av[0-9a-f]{32}$/.test(id)) return json({ error: "invalid id" }, 400);
    // Validate the capability before querying a paid external provider.
    const { data: status, error: statusError } = await db.rpc("signup_session_status", {
      p_token: body.token,
    });
    if (statusError) {
      if (statusError.code === "P0002") throw new Error("signup expired");
      if (statusError.code === "PT409") throw new Error("policy_version_mismatch");
      throw new Error("verification unavailable");
    }
    if (!status) throw new Error("signup expired");
    const { data: attempt, error: attemptError } = await db
      .from("signup_identity_attempts")
      .select("session_id, created_at, consumed_at")
      .eq("id", id)
      .maybeSingle();
    const { data: ownedSession } = await db
      .from("signup_sessions")
      .select("id, verification_id")
      .eq("token_hash", await sha256(body.token))
      .maybeSingle();
    if (attemptError || !attempt || !ownedSession || attempt.session_id !== ownedSession.id) {
      throw new Error("verification expired");
    }
    // A lost successful response must not consume another paid provider lookup.
    if (attempt.consumed_at && ownedSession?.verification_id === id && status.verified)
      return json(status);
    if (attempt.consumed_at || Date.now() - new Date(attempt.created_at).getTime() > 15 * 60_000)
      throw new Error("verification expired");
    const verified = await finishCarrierProvider(db, config, id, "signup");
    if (preview) {
      const pilot = await db.rpc("kcp_signup_invited", { p_token: body.token });
      if (pilot.error) throw Error("verification unavailable");
      if (pilot.data === true) {
        const allowed = await db.rpc("kcp_signup_phone_matches", {
          p_session: ownedSession.id,
          p_phone: verified.phone,
        });
        if (allowed.error) throw Error("verification unavailable");
        if (allowed.data !== true) {
          const invalidated = await db
            .from("signup_identity_attempts")
            .update({ consumed_at: new Date().toISOString() })
            .eq("id", id)
            .is("consumed_at", null);
          if (invalidated.error) throw Error("verification unavailable");
          return json({ error: "preview denied" }, 403);
        }
      }
    }
    const { data, error } = await db.rpc("finish_signup_identity", {
      p_token: body.token,
      p_id: id,
      p_gender: verified.gender,
      p_birth: verified.birth,
      p_phone: verified.phone,
      p_di: verified.di,
    });
    if (error) throw new Error(error.message);
    return json(data);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "";
    if (
      preview &&
      body.action === "preview-start" &&
      (/^carrier (refusal [A-Z0-9]{4}|HTTP [1-5][0-9]{2}|connection failed)$/.test(message) ||
        message === "invalid provider response" ||
        message === "invalid application origin" ||
        message === "carrier registration preparation failed" ||
        message === "carrier registration storage failed")
    ) {
      return json({ error: message }, 503);
    }
    const known = [
      "adult only",
      "identity already in use",
      "daily limit",
      "signup expired",
      "verification expired",
      "not verified",
      "verification channel mismatch",
      "incomplete verified identity",
      "policy_version_mismatch",
    ].find((key) => message.includes(key));
    return json({ error: known ?? "verification unavailable" }, known ? 409 : 503);
  }
});

async function sha256(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
