import { useQuery } from "@tanstack/react-query";
import { getAssistantFlags } from "./privateAssistant";

export const ASSISTANT_FLAGS_TTL = 120_000;

/** Shared UI capability snapshot, not an authorization decision. Every write
 * remains protected by the live server flags/consent. No persistent storage.
 */
export function useAssistantFlags(owner: string | undefined) {
  return useQuery({
    queryKey: ["assistant-capabilities", owner ?? null],
    queryFn: getAssistantFlags,
    enabled: Boolean(owner),
    staleTime: ASSISTANT_FLAGS_TTL,
    gcTime: 5 * 60_000,
    retry: false,
    refetchInterval: ASSISTANT_FLAGS_TTL,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}
