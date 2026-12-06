import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { AppScreen } from "@/components/app/AppScreen";
import { HomeComposer } from "./HomeComposer";

export function ConversationFrame({
  compact,
  embedded,
  settingsMode,
  temporary = false,
  footer,
  children,
}: {
  compact: boolean;
  embedded: boolean;
  settingsMode: boolean;
  temporary?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  if (embedded)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          data-assistant-scroll
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4"
        >
          {children}
        </div>
        {footer ? <div className="shrink-0 px-3 pb-3">{footer}</div> : null}
      </div>
    );
  return compact ? (
    <section aria-label="나와 매니저의 대화" className="assistant-dock">
      {children}
      {footer ? <HomeComposer>{footer}</HomeComposer> : null}
    </section>
  ) : (
    <AppScreen
      title={settingsMode ? "대화 설정" : temporary ? "기억하지 않는 대화" : "나와 매니저"}
      back={settingsMode ? "/assistant" : "/home"}
      action={
        !settingsMode && !temporary ? (
          <Link
            to="/assistant"
            search={{ panel: "memory" }}
            aria-label="기억 관리"
            className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-medium"
          >
            <Settings2 className="size-4" aria-hidden="true" /> 기억 관리
          </Link>
        ) : undefined
      }
      hideTabs
      keyboardAware
      footer={footer}
    >
      {children}
    </AppScreen>
  );
}
