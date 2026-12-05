import { createFileRoute } from "@tanstack/react-router";

import { PolicyPage } from "@/components/app/PolicyPage";
import { BRAND } from "@/lib/brand";
import { PRIVACY_SECTIONS } from "@/lib/policy";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: `개인정보 처리방침 — ${BRAND.name}` },
      { name: "description", content: "수집 항목, 이용 목적, 보유 기간과 이용자의 권리." },
    ],
  }),
  component: () => (
    <PolicyPage
      title="개인정보 처리방침"
      sections={[
        ...PRIVACY_SECTIONS,
        {
          heading: "기능별 추가 안내 · 두 번째 약속",
          body: [
            "새 만남 후기에서 두 분 모두 다시 만나기를 선택하면 매니저가 함께 확인할 일정을 제안합니다. 한쪽만 선택한 마음, 소개 이유에 대한 평가, 후기 본문은 상대에게 전하지 않습니다. 이전에 남긴 후기는 두 번째 약속에 쓰지 않습니다.",
          ],
        },
      ]}
    />
  ),
});
