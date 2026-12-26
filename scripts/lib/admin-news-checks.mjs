import assert from "node:assert/strict";
import { join } from "node:path";

/** 전할 소식 목록과 운영자 문자 스위치. 로컬에는 발송 시크릿이 없어 문자가 나가지 않는다. */
export async function checkAdminNews({ page, baseUrl, checkPage, screenshotDir, sql, member }) {
  const rpc = (name) => "**/rest/v1/rpc/" + name;
  const shot = async (name) => {
    await checkPage(page, name);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, name + ".png") });
  };
  const newsId = sql(
    `insert into public.notifications(user_id,kind) values('${member.id}','photo_approved') returning id`,
  ).split("\n")[0];

  await page.goto(`${baseUrl}/admin/news`);
  await page.getByRole("heading", { name: "전할 소식", exact: true }).waitFor();
  const card = page.locator(`[data-news-id="${newsId}"]`);
  await card.waitFor();
  await card.getByText(member.name, { exact: true }).waitFor();
  await card.getByText(/사진 확인이 끝났어요[\s\S]*https:\/\/aftersunset\.kr\/home/).waitFor();
  await shot("admin-news-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("admin-news-mobile");

  // 새로고침에 실패해도 이미 본 목록을 지우지 않는다.
  await page.route(rpc("admin_member_news"), (route) =>
    route.fulfill({ status: 503, json: { message: "Synthetic outage" } }),
  );
  await page.getByRole("button", { name: "새로고침", exact: true }).click();
  await page
    .getByRole("alert")
    .getByText(/소식을 확인하지 못했습니다/)
    .waitFor();
  assert.equal(await card.count(), 1, "a failed refresh keeps the last news list");
  await page.unroute(rpc("admin_member_news"));

  await card.getByRole("button", { name: "전달 완료", exact: true }).click();
  await card.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "되돌리기", exact: true }).click();
  await card.waitFor();
  assert.equal(
    sql(`select count(*) from public.member_news_deliveries where notification_id='${newsId}'`),
    "0",
    "undo clears the delivery mark",
  );
  sql(`delete from public.notifications where id='${newsId}'`);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(`${baseUrl}/admin/system`);
  const sms = page.getByRole("region", { name: "운영자 문자", exact: true });
  await sms.getByText("꺼짐", { exact: true }).waitFor();
  assert.equal(await sms.getByRole("button", { name: "내 번호로 시험" }).count(), 0);
  try {
    await sms.getByLabel("사유", { exact: true }).fill("합성 브라우저 검증");
    await sms.getByRole("button", { name: "운영자 문자 켜기", exact: true }).click();
    await page.getByRole("button", { name: "확인하고 처리", exact: true }).click();
    await sms.getByText("켜짐", { exact: true }).waitFor();
    await sms.getByRole("button", { name: "내 번호로 시험", exact: true }).click();
    await sms.getByText("시험 문자", { exact: true }).waitFor();
    assert.equal(
      sql("select target from public.operator_sms where kind='test'"),
      "operator",
      "the test SMS is queued for the operator only",
    );
    await shot("admin-operator-sms");
    await sms.getByLabel("사유", { exact: true }).fill("합성 브라우저 검증 끝");
    await sms.getByRole("button", { name: "운영자 문자 끄기", exact: true }).click();
    await page.getByRole("button", { name: "확인하고 처리", exact: true }).click();
    await sms.getByText("꺼짐", { exact: true }).waitFor();
    assert.equal(
      sql("select count(*) from public.operator_sms where state='pending'"),
      "0",
      "turning the switch off cancels waiting messages",
    );
  } finally {
    sql("update public.operator_sms_settings set enabled=false,enabled_at=null");
    sql("delete from public.operator_sms");
  }
}
