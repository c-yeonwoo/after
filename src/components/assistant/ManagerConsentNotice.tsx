import { OpenAITransferNotice } from "@/components/assistant/OpenAITransferNotice";
import { Link } from "@tanstack/react-router";

/** The same explicit notice is shown at signup and to existing members once. */
export function ManagerConsentNotice({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="py-4">
      <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-label="AI 맞춤 상담 동의 (선택)"
          className="mt-0.5 size-5 shrink-0 accent-selection"
        />
        <span>
          <span className="font-semibold">AI 맞춤 상담·소개 지원 및 국외 이전</span>{" "}
          <span className="text-muted-foreground">(선택)</span>
        </span>
      </label>
      <p className="mt-2 pl-8 text-xs leading-relaxed text-muted-foreground">
        OpenAI 국외 이전에 동의해요. 맞춤 조언에는 내 공개 프로필(나이·직업·활동 지역·MBTI·소개글),
        질문, 관련 이전 대화와 기억을, 약속 해석에는 필요한 문구와 일정 후보를 보내요. 두 분이
        동의하면 소개 해설과 대화 준비, 운영팀의 소개 검토에 내 공개 프로필 문장을 사용해요.
      </p>
      <div className="pl-8">
        <OpenAITransferNotice />
      </div>
      <p className="mt-2 pl-8 text-xs leading-relaxed text-muted-foreground">
        일반 상담은 초기화·동의 철회·탈퇴 전까지 보관해요. 임시 상담은 애프터에 저장하지 않아요.
        대화 설정에서 철회할 수 있어요. 연락처나 민감한 내용은 적지 마세요.
      </p>
      <Link
        to="/privacy"
        target="_blank"
        className="ml-8 inline-flex min-h-11 items-center text-xs font-semibold text-primary-strong underline underline-offset-4"
      >
        개인정보 처리 안내
      </Link>
    </div>
  );
}
