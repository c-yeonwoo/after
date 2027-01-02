import { RotateCcw } from "lucide-react";

import { TICKET_RETURN } from "@/lib/ticketTerms";
import { cn } from "@/lib/utils";

/** 돈을 쓰는 화면에서 티켓이 돌아오는 조건을 본문 크기로 알린다. */
export function TicketReturnNote({
  kind,
  className,
}: {
  kind: keyof typeof TICKET_RETURN;
  className?: string;
}) {
  return (
    <p className={cn("flex gap-2.5 break-keep text-sm leading-relaxed text-foreground", className)}>
      <RotateCcw className="mt-1 size-4 shrink-0 text-primary-strong" aria-hidden="true" />
      <span>{TICKET_RETURN[kind]}</span>
    </p>
  );
}
