import { supabase } from "./supabase";
import type { ScheduleInput } from "../../supabase/functions/_shared/haru-schedule-extraction";

export type AssistantFlags = {
  chat: boolean;
  memory: boolean;
  schedule: boolean;
  introduction?: boolean;
  profileEdit?: boolean;
};
export type AssistantMemory = {
  id: string;
  content: string;
  version: number;
  source_kind: string;
  approved_at: string;
  expires_at: string;
};
export type AssistantPrivateState = {
  flags: AssistantFlags;
  consented: boolean;
  revision: number;
  session_id?: string | null;
  memories: AssistantMemory[];
  turns: {
    id: string;
    session_id?: string | null;
    kind?: "conversation" | "profile_applied" | "schedule_applied";
    question: string;
    answer: string | null;
    state: "pending" | "complete" | "failed";
    created_at: string;
  }[];
};
type AssistantRpcName =
  | "my_introduction_consent"
  | "conversation_preparation_allowed"
  | "assistant_capabilities"
  | "assistant_temporary_revision"
  | "my_assistant_state"
  | "assistant_history"
  | "assistant_consent"
  | "assistant_manager_consent"
  | "assistant_save_memory"
  | "assistant_forget_memory"
  | "assistant_forget"
  | "my_assistant_schedule"
  | "haru_coordinate"
  | "assistant_draft_schedule"
  | "assistant_approve_schedule"
  | "assistant_revoke_schedule"
  | "admin_assistant_health";

export type AssistantHealth = {
  asOf: string;
  flags: AssistantFlags;
  turnsPending: number;
  turnsStalled: number;
  actionsAwaiting: number;
  actionsExpired: number;
  actionsSucceeded: number;
  runs24h: {
    feature: string;
    status: string;
    count: number;
    input_tokens: number;
    output_tokens: number;
  }[];
  cleanup: {
    name: string;
    active: boolean;
    lastStatus: string | null;
    lastFinished: string | null;
  }[];
};
// Explicit isolated RPC contract until the next generated schema refresh.
export async function assistantRpc<T>(
  name: AssistantRpcName,
  args: Record<string, unknown> = {},
): Promise<T> {
  const rpc = supabase as unknown as {
    rpc(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ data: T; error: { code?: string; message?: string } | null }>;
  };
  const { data, error } = await rpc.rpc(name, args);
  if (error)
    throw new Error(
      error.code === "PT409" ? "changed" : error.code === "PT429" ? "limit" : "unavailable",
    );
  return data;
}
export const getAssistantFlags = () => assistantRpc<AssistantFlags>("assistant_capabilities");
export const getPrivateAssistant = () => assistantRpc<AssistantPrivateState>("my_assistant_state");

export async function askPrivateAssistant(
  question: string,
  requestId: string,
  revision: number,
  purpose?: "profile_coaching",
) {
  return invokeConsultation({ question, requestId, revision, ...(purpose ? { purpose } : {}) });
}

export type TemporaryExchange = { question: string; answer: string };

export async function askTemporaryAssistant(
  question: string,
  history: TemporaryExchange[],
  requestId: string,
  revision: number,
  signal: AbortSignal,
) {
  const data = await invokeConsultation(
    {
      requestId,
      revision,
      temporary: { question, history: history.slice(-3) },
    },
    signal,
  );
  if (typeof data?.reply !== "string" || !data.reply) throw new Error("unknown_result");
  return data.reply;
}

async function invokeConsultation(body: Record<string, unknown>, signal?: AbortSignal) {
  const { data, error } = await supabase.functions.invoke<{
    code?: string;
    state?: string;
    reply?: string;
  }>("assistant-chat", { body, signal });
  if (error || data?.code) {
    let code = data?.code;
    if (error && "context" in error && error.context instanceof Response) {
      try {
        code = (await error.context.json()).code;
      } catch {
        /* safe fallback */
      }
    }
    throw new Error(code ?? "unknown_result");
  }
  if (data?.state === "failed") throw new Error("turn_failed");
  return data;
}

// Schedule hints require assistant consent in the UI and are independently gated
// on the server. A timeout is a clarification, never a second provider call.
async function readSchedule(
  owner: string,
  input: { hint: string } | { extraction: ScheduleInput },
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);
  try {
    const { data, error } = await supabase.functions.invoke<Record<string, unknown>>(
      "assistant-chat",
      {
        body: { requestId: crypto.randomUUID(), schedule: { owner, ...input } },
        signal: controller.signal,
      },
    );
    return error ? null : data;
  } finally {
    clearTimeout(timer);
  }
}

export async function chooseScheduleHint(owner: string, hint: string) {
  const data = await readSchedule(owner, { hint });
  if (!data || Object.keys(data).length !== 1) return "ask";
  return data.choice === "A" || data.choice === "B" ? data.choice : "ask";
}

export function extractScheduleFields(owner: string, extraction: ScheduleInput) {
  return readSchedule(owner, { extraction });
}
