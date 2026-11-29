import { launchHostedIdentity, type IdentityLaunch } from "./hostedIdentity";
import { supabase } from "@/lib/supabase";
import { POLICY_VERSION } from "@/lib/policy";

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

  const signupToken = () => sessionStorage.getItem(KEY);
  const pendingSignupIdentity = () => sessionStorage.getItem(PENDING_KEY);
  function discardPendingIdentity(id: string) {
    if (pendingSignupIdentity() === id) sessionStorage.removeItem(PENDING_KEY);
  }
  function clearSignupSession() {
    sessionStorage.removeItem(KEY);
    sessionStorage.removeItem(PENDING_KEY);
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
    await invoke({ action: "preview-redeem", invite, policyVersion: POLICY_VERSION });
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
    const { phone } = await invoke<{ phone: string }>({ action: "phone-account", password });
    const { error } = await client.auth.signInWithPassword({ phone, password });
    if (error) throw error;
  }

  async function startSignupIdentity(): Promise<SignupSession> {
    const current = await loadSignupSession();
    if (current?.verified) return current;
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
    const result = await invoke<SignupSession>({
      action: preview ? "preview-complete" : "complete",
      identityVerificationId: id,
    });
    discardPendingIdentity(id);
    return result;
  }

  return {
    signupToken,
    redeemPreview,
    signInWithVerifiedPhone,
    pendingSignupIdentity,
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
  clearSignupSession,
  beginSignup,
  loadSignupSession,
  startSignupIdentity,
  finishSignupIdentity,
} = createSignupSession(supabase, "after-signup");
