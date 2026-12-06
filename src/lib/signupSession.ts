import { launchHostedIdentity, type IdentityLaunch } from "./hostedIdentity";
import { supabase } from "@/lib/supabase";
import { POLICY_VERSION } from "@/lib/policy";
import { isRegisteredIdentity } from "./carrierIdentity";

export type SignupSession = {
  policyVersion: string;
  acceptedAt: string;
  expiresAt: string;
  verified: boolean;
  invited?: boolean;
  gender?: "male" | "female" | null;
  birth?: string | null;
};
export function createSignupSession(client: typeof supabase, prefix: string, preview = false) {
  const KEY = prefix + "-session";
  const PENDING_KEY = prefix + "-identity";
  const DUPLICATE_KEY = prefix + "-duplicate";

  const signupToken = () => sessionStorage.getItem(KEY);
  const pendingSignupIdentity = () => sessionStorage.getItem(PENDING_KEY);
  const hasRegisteredIdentity = () =>
    Boolean(signupToken()) && sessionStorage.getItem(DUPLICATE_KEY) === "1";
  function discardPendingIdentity(id: string) {
    if (pendingSignupIdentity() === id) sessionStorage.removeItem(PENDING_KEY);
  }
  function clearSignupSession() {
    sessionStorage.removeItem(KEY);
    sessionStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem(DUPLICATE_KEY);
  }

  function newToken() {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }

  async function redeemPreview(invite: string) {
    if (!preview) throw Error("preview denied");
    // Keep the browser's independent capability across an ambiguous response.
    if (!signupToken()) sessionStorage.setItem(KEY, newToken());
    return invoke<{ redeemed: boolean; signup?: boolean }>({
      action: "preview-redeem",
      invite,
      policyVersion: POLICY_VERSION,
    });
  }

  async function beginSignup(invitation?: string): Promise<SignupSession> {
    const token = newToken();
    const args = {
      p_token: token,
      p_policy_version: POLICY_VERSION,
      p_manager_policy_version: null,
    };
    const { data, error } = invitation
      ? await client.rpc("begin_wave_signup", { ...args, p_code: invitation })
      : await client.rpc("begin_signup_with_manager", args);
    if (error) throw error;
    sessionStorage.setItem(KEY, token);
    sessionStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem(DUPLICATE_KEY);
    return data as unknown as SignupSession;
  }

  async function loadSignupSession(): Promise<SignupSession | null> {
    const token = signupToken();
    if (!token) return null;
    const { data, error } = await client.rpc("signup_session_status", { p_token: token });
    if (error) {
      if (error.code === "P0002" || error.code === "PT409") {
        if (signupToken() === token) clearSignupSession();
        return null;
      }
      // A network failure must not discard a completed carrier verification.
      throw error;
    }
    return data as unknown as SignupSession;
  }

  async function invoke<T>(body: Record<string, string>): Promise<T> {
    const token = signupToken();
    if (!token) throw new Error("signup expired");
    const { data, error } = await client.functions.invoke<T>("signup-identity", {
      body: { ...body, token },
    });
    if (error) {
      const response = (error as { context?: Response }).context;
      let message = "verification unavailable";
      try {
        const payload = await response?.json();
        if (typeof payload?.error === "string") message = payload.error;
      } catch {
        // Provider response bodies can contain private identity information.
      }
      throw new Error(message);
    }
    return data as T;
  }

  async function signInWithVerifiedPhone(password: string) {
    const { phone } = await invoke<{ phone: string }>({
      action: preview ? "preview-phone-account" : "phone-account",
      password,
    });
    const { data, error } = await client.auth.signInWithPassword({ phone, password });
    if (error) throw error;
    return data.session;
  }

  async function claimInvitedSignup(password: string) {
    const token = signupToken();
    if (!preview || !token) throw Error("preview denied");
    const session = await signInWithVerifiedPhone(password);
    const { data, error } = await client.rpc("create_signup_profile", {
      p_token: token,
      p_hub_id: "undecided",
    });
    if (error) throw error;
    if (!data || data.id !== session.user.id || !data.identity_verified_at)
      throw Error("signup unavailable");
    return session;
  }

  async function startSignupIdentity(): Promise<SignupSession> {
    const current = await loadSignupSession();
    if (current?.verified) return current;
    if (hasRegisteredIdentity()) throw new Error("identity already in use");
    const pending = pendingSignupIdentity();
    if (pending) {
      try {
        return await finishSignupIdentity(pending);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "";
        if (!["not verified", "verification expired"].includes(reason)) throw error;
        sessionStorage.removeItem(PENDING_KEY);
      }
    }
    const started = await invoke<IdentityLaunch>({ action: preview ? "preview-start" : "start" });
    sessionStorage.setItem(PENDING_KEY, started.identityVerificationId);
    await launchHostedIdentity(started, "/signup", () => sessionStorage.removeItem(PENDING_KEY));
    return finishSignupIdentity(started.identityVerificationId);
  }

  async function finishSignupIdentity(id: string): Promise<SignupSession> {
    if (pendingSignupIdentity() !== id) throw new Error("verification expired");
    try {
      const result = await invoke<SignupSession>({
        action: preview ? "preview-complete" : "complete",
        identityVerificationId: id,
      });
      discardPendingIdentity(id);
      return result;
    } catch (error) {
      if (isRegisteredIdentity(error) && pendingSignupIdentity() === id) {
        sessionStorage.setItem(DUPLICATE_KEY, "1");
        discardPendingIdentity(id);
      }
      throw error;
    }
  }

  return {
    signupToken,
    redeemPreview,
    claimInvitedSignup,
    checkInvitedSignup: () => invoke({ action: "preview-check" }),
    signInWithVerifiedPhone,
    pendingSignupIdentity,
    hasRegisteredIdentity,
    discardPendingIdentity,
    clearSignupSession,
    beginSignup,
    loadSignupSession,
    startSignupIdentity,
    finishSignupIdentity,
  };
}

export const {
  signupToken,
  signInWithVerifiedPhone,
  pendingSignupIdentity,
  discardPendingIdentity,
  hasRegisteredIdentity,
  clearSignupSession,
  beginSignup,
  loadSignupSession,
  startSignupIdentity,
  finishSignupIdentity,
} = createSignupSession(supabase, "after-signup");
