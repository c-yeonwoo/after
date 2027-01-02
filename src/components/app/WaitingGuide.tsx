import { Link } from "@tanstack/react-router";

import { isNative } from "@/lib/native";
import { useSmsPreference } from "@/lib/smsPreference";

/**
 * 기다리는 회원에게 무엇을 기다리는지, 얼마나 걸리는지, 어떻게 알게 되는지 알린다.
 * 기간은 숫자로 적지 않는다. 참여 인원에 따라 달라지고, 근거 없는 약속은 쓰지 않는다
 * (src/routes/index.tsx 의 「쓰지 않는 말」).
 */
export function WaitingGuide({ male, owner }: { male: boolean; owner: string }) {
  // 앱에서는 앱 알림이 간다. 문자 설정을 읽지 못하면 문자 이야기를 하지 않는다.
  const sms = useSmsPreference(owner, !isNative).data;
  const byText = Boolean(sms?.available && sms.allowed);
  const rows = [
    [
      "무엇을 기다리나요",
      male
        ? "여성 회원이 먼저 소개를 읽고 호감을 남기면, 그 소개가 한 번에 한 사람씩 와요."
        : "만나기 편한 지역과 기준이 맞는 분이 준비되면 소개가 와요.",
    ],
    [
      "얼마나 걸리나요",
      "참여하는 분이 얼마나 모였는지에 따라 달라서 날짜를 약속드리지 못해요. 운영팀이 다시 볼 시각이 정해지면 이 화면에 적어 둬요.",
    ],
    [
      "어떻게 알려 주나요",
      isNative
        ? "소개가 도착하면 이 화면과 알림함에 표시돼요. 앱 알림을 켜 두셨다면 휴대폰으로도 알려드려요."
        : byText
          ? "소개가 도착하면 이 화면과 알림함에 표시되고, 휴대폰 문자로도 한 번 알려드려요. 밤에 생긴 소식은 아침에 보내요."
          : "소개가 도착하면 이 화면과 알림함에 표시돼요. 웹에서는 휴대폰 알림이 가지 않으니 가끔 들러 확인해 주세요.",
    ],
  ] as const;
  return (
    <section aria-label="소개를 기다리는 동안" className="mt-5 rounded-surface bg-card p-5">
      <dl className="space-y-3.5">
        {rows.map(([term, body]) => (
          <div key={term}>
            <dt className="text-sm font-semibold text-foreground">{term}</dt>
            <dd className="mt-0.5 break-keep text-sm leading-relaxed text-muted-foreground">
              {body}
            </dd>
          </div>
        ))}
      </dl>
      {sms?.available && !sms.allowed ? (
        <Link
          to="/settings"
          className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
        >
          문자로도 받기
        </Link>
      ) : null}
    </section>
  );
}
