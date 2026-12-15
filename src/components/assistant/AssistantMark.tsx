import symbol from "@/assets/concierge/after-voice.svg?no-inline";
import { cn } from "@/lib/utils";

export function AssistantMark({ className }: { className?: string }) {
  return (
    <span className={cn("assistant-mark", className)} aria-hidden="true">
      <img src={symbol} alt="" width="64" height="64" data-assistant-symbol="" />
    </span>
  );
}
