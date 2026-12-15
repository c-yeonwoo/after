import { homeStateV2, paymentsEnabled } from "./api";
import { useMemberLiveQuery } from "./useMemberLiveQuery";

/** One account-scoped snapshot shared by home and the full conversation. */
export function useMemberHome(owner: string | undefined, enabled = true) {
  return useMemberLiveQuery(
    "member-home",
    owner,
    async (signal) => {
      const state = await homeStateV2(signal);
      if (state.me?.id && state.me.id !== owner) throw new Error("로그인한 계정이 바뀌었어요.");
      // The availability editor owns its read. Only a locked offer needs price copy.
      const payments =
        !state.candidate && state.queued_intros > 0
          ? await paymentsEnabled().catch(() => null)
          : null;
      return { state, payments };
    },
    enabled,
  );
}
