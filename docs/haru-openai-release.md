# 하루 AI 운영 전환

## 서버와 비용

애프터 Supabase Edge Functions의 OPENAI_API_KEY만 사용한다. 브라우저 환경변수에는 키를 두지 않는다. 구형 공급자의 키와 모델 변수는 읽지 않는다. 프로필 본문 생성은 기본 gpt-5.4, 분석·검수·수정·상담·소개 해설·대화 준비·일정 해석은 gpt-5.4-mini다. 서버의 OPENAI_PROFILE_EDITOR_MODEL, OPENAI_PROFILE_ANALYSIS_MODEL, OPENAI_PROFILE_VERIFIER_MODEL, OPENAI_PROFILE_REVISION_MODEL, OPENAI_ASSISTANT_COACH_MODEL, OPENAI_PAIR_EDITOR_MODEL, OPENAI_PAIR_VERIFIER_MODEL, OPENAI_MEMBER_INTRODUCTION_MODEL, OPENAI_CONVERSATION_PREP_MODEL, HARU_SCHEDULE_OPENAI_MODEL로 기능별로 정할 수 있다. 가격표에 없는 모델은 호출을 차단한다.

Responses API에 store=false를 보내고 응답 ID, 도구, 백그라운드 실행을 사용하지 않는다. 각 요청 전 일·월 예산을 예약하고 확인된 사용량만 정산한다. 응답이 불확실하면 예약액을 유지한다. 이 장부는 애프터를 경유하는 요청만 집계한다. 다른 클라이언트, 계약·환율·과금 변경은 공급자 대시보드에서 별도 점검한다.

## 동의와 제공 범위

- 일반 가입 동의와 별개로 맞춤 도움은 haru-openai-v3에 직접 동의한 회원만 사용한다. 기존 기록의 동의 버전을 대체하지 않는다. 재동의 전에는 관련 이전 상담도 전송하지 않는다.
- 공개 프로필을 활용한 두 사람의 소개 해설·관리자 소개 검토·대화 준비는 두 사람의 현재 동의가 모두 필요하다. 대화 준비는 약속 확인 후 요청자 본인의 추가 확인이 필요하다.
- 소개글 작성·수정은 해당 동작마다 openai-2026-12-17 안내와 선택을 확인한다. 거절 시 직접 작성할 수 있다.
- 운영 전 실제 OpenAI 계약 주체, 처리 국가, 보관 예외, 조직의 데이터 공유 비활성화를 확인한다. store=false도 오남용 방지 기록의 무보관을 보장하지 않는다.
- 일정과 후기는 확정 전 별도 승인이 필요하다. 예약 실행, 선호 순위와 재회 판단은 DB 규칙으로 처리한다. 한쪽의 재회 의향을 상대에게 전하지 않는다.

## 배포와 중단

1. DB → Edge Functions → 프런트 순서로 배포한다. 기본 예산과 SHADOW, 결제, 외부 알림 정책은 변경하지 않는다.
2. 서버 비밀 설정과 프로덕션 버전을 대조한다. 운영 회원의 질문이나 프로필을 점검용으로 보내지 않는다. 합성 실응답 점검은 별도 승인된 한도에서만 진행한다.
3. 기능 플래그는 배포와 분리한다. assistant_schedule_enabled로 기본 일정 조율을 제공한다. assistant_chat_enabled를 켜야 선택 동의 후 맞춤 상담과 모호한 일정 해석을 이용할 수 있다. assistant_memory_enabled, assistant_introduction_enabled, assistant_profile_edit_enabled는 각각 독립적이다.
4. 이상 시 해당 플래그를 끈다. 일정 해석만 끌 때는 HARU_SCHEDULE_INTERPRETATION_ENABLED=false를 사용한다. 전체 전송 중단에는 Edge의 OPENAI_API_KEY도 비활성화한다. 프로필 초안 생성과 운영자 소개 검토는 상담 플래그만으로 중단되지 않는다. 구형 공급자 자동 전환이나 기존 동의 일괄 복구를 하지 않는다.
