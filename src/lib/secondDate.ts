import { supabase } from "@/lib/supabase";
import { useMemberLiveQuery } from "@/lib/useMemberLiveQuery";

export type SecondDatePlan = {
  proposedAt: string | null;
  place: string | null;
  revision: number;
  mine: boolean;
  confirmed: boolean;
  closed: boolean;
};

export function useSecondDatePlan(meetingId: string, userId: string | undefined, enabled = true) {
  return useMemberLiveQuery(
    `second-date:${meetingId}`,
    userId,
    async (signal) => {
      const { data, error } = await supabase
        .rpc("my_second_date", { p_meeting_id: meetingId })
        .abortSignal(signal);
      if (error) throw error;
      return data as SecondDatePlan | null;
    },
    enabled,
  );
}
