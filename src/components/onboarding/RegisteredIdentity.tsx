import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { StepShell } from "./StepShell";

export function RegisteredIdentity({
  preview = false,
  onExit,
}: {
  preview?: boolean;
  onExit: () => void;
}) {
  return (
    <StepShell
      step={2}
      total={2}
      eyebrow="휴대폰 본인확인"
      title="이전에 가입한 계정이 있어요"
      description="기존 계정으로 로그인하면 내 프로필과 소개를 이어서 볼 수 있어요."
      assistant={false}
      footer={
        <div className="grid gap-1">
          <Button asChild size="lg">
            <Link to="/login" onClick={onExit}>
              기존 계정으로 로그인
            </Link>
          </Button>
          <Button asChild variant="ghost">
            <Link to="/support">로그인이 어려워요</Link>
          </Button>
        </div>
      }
    >
      {preview && (
        <p className="text-sm text-muted-foreground">
          이번 테스트는 여기까지예요. 기존 계정은 그대로예요.
        </p>
      )}
    </StepShell>
  );
}
