import assert from "node:assert/strict";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export async function checkAccountScreens({ page, baseUrl, checkPage, screenshotDir }) {
  const capture = async (name) => {
    await page.getByRole("main").evaluate((main) => main.scrollTo(0, 0));
    await checkPage(page, name);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `${name}.png`) });
  };
  const fail = (route) =>
    route.fulfill({ status: 503, json: { message: "Synthetic unavailable" } });
  const reminderUrl = "**/rest/v1/rpc/my_notification_preferences";
  const reminderWrite = "**/rest/v1/rpc/set_my_request_reminders";
  const inboxUrl = "**/rest/v1/rpc/my_notifications";
  const supportUrl = "**/rest/v1/rpc/my_support_requests";

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseUrl}/me`);
  await page.getByRole("link", { name: /프로필 보기/ }).waitFor();
  assert.equal(await page.locator('a[href="/profile"]').count(), 1, "one clear profile entry");
  assert.equal(await page.getByRole("link", { name: /티켓 이용 내역/ }).count(), 0);
  await capture("account-me-mobile");
  await page.getByRole("link", { name: /환경설정/ }).click();
  await page.waitForURL("**/settings");
  assert.equal(
    await page
      .getByRole("navigation", { name: "주요 메뉴" })
      .locator('[aria-current="page"]')
      .count(),
    0,
  );

  await page.route(reminderUrl, fail);
  await page.reload();
  await page.getByRole("alert").getByText("요청 리마인드 설정을 확인할 수 없습니다.").waitFor();
  await page.unroute(reminderUrl);
  await page.getByRole("button", { name: "다시 확인", exact: true }).click();
  const reminder = page
    .getByRole("switch", { name: "답변 대기 리마인드", exact: true })
    .and(page.locator(":enabled"));
  await reminder.waitFor();
  const originalReminder = await reminder.getAttribute("aria-checked");
  await page.route(reminderWrite, fail);
  await reminder.click();
  await page.getByText("설정을 바꾸지 못했습니다.", { exact: true }).waitFor();
  assert.equal(
    await reminder.getAttribute("aria-checked"),
    originalReminder,
    "failed preference save keeps the acknowledged state",
  );
  await page.unroute(reminderWrite);
  const changed = page.waitForResponse(
    (r) => r.url().includes("/rpc/set_my_request_reminders") && r.ok(),
  );
  await reminder.click();
  await changed;
  await page.reload();
  await reminder
    .and(page.locator(`[aria-checked="${originalReminder === "true" ? "false" : "true"}"]`))
    .waitFor();
  await reminder.click();
  await reminder.and(page.locator(`[aria-checked="${originalReminder}"]`)).waitFor();
  const areaPicker = page.getByLabel("가장 편한 지역", { exact: true });
  await areaPicker.waitFor();
  // 회원 화면은 지금 연 권역만 내놓는다. 다른 지역은 운영자가 회원 상세에서 옮긴다.
  assert.deepEqual(
    await areaPicker
      .locator("option:not([disabled])")
      .evaluateAll((options) => options.map((option) => option.value).sort()),
    ["gangnam", "pangyo"],
    "settings offers only open areas",
  );
  assert.equal(
    await page.getByRole("button", { name: "서울 전역 추가", exact: true }).count(),
    0,
    "no shortcut adds closed areas",
  );
  await areaPicker.selectOption("pangyo");
  await page.getByRole("button", { name: "강남·역삼권 해제", exact: true }).waitFor();
  const savedArea = page.waitForResponse(
    (r) => r.url().includes("/rpc/set_my_meeting_areas") && r.ok(),
  );
  await page.getByRole("button", { name: "지역 저장", exact: true }).click();
  await savedArea;
  await page.getByText("만남 지역을 저장했어요.", { exact: true }).waitFor();
  await page.reload();
  await areaPicker.waitFor();
  assert.equal(await areaPicker.inputValue(), "pangyo", "primary meeting area survives reload");
  await page.getByRole("button", { name: "강남·역삼권 해제", exact: true }).waitFor();
  await areaPicker.selectOption("gangnam");
  await page.getByRole("button", { name: "판교권 해제", exact: true }).click();
  const restoredArea = page.waitForResponse(
    (r) => r.url().includes("/rpc/set_my_meeting_areas") && r.ok(),
  );
  await page.getByRole("button", { name: "지역 저장", exact: true }).click();
  await restoredArea;
  await capture("account-settings-mobile");
  await page.getByRole("button", { name: "어둡게", exact: true }).click();
  await capture("account-settings-dark");
  await page.getByRole("button", { name: "밝게", exact: true }).click();

  await page.getByRole("button", { name: "탈퇴하기", exact: true }).click();
  const withdrawal = page.getByRole("alertdialog");
  await withdrawal
    .getByText("지금 이메일로는 다시 가입할 수 없어 다른 이메일이 필요합니다.", { exact: false })
    .waitFor();
  await withdrawal.getByText("새 소개 받기", { exact: true }).waitFor();
  await checkPage(page, "account withdrawal confirmation");
  await page.getByRole("button", { name: "취소", exact: true }).click();
  assert.equal(new URL(page.url()).pathname, "/settings");
  await page.getByRole("link", { name: "뒤로", exact: true }).click();
  await page.waitForURL("**/me");
  assert.equal(await page.getByRole("main").evaluate((main) => main.scrollTop), 0);

  const notifications = [
    {
      id: randomUUID(),
      kind: "meeting_requested",
      counterpart_name: "대화하며 천천히 알아가고 싶은 합성 사용자",
      meeting_id: null,
      created_at: new Date().toISOString(),
      read_at: null,
    },
    {
      id: randomUUID(),
      kind: "intro_delivered",
      counterpart_name: null,
      meeting_id: null,
      created_at: new Date(Date.now() - 3600_000).toISOString(),
      read_at: new Date().toISOString(),
    },
  ];
  await page.route(inboxUrl, (route) => route.fulfill({ json: notifications }));
  const readUrl = "**/rest/v1/rpc/mark_displayed_notifications_read";
  let acknowledged = [];
  await page.route(readUrl, (route) => {
    acknowledged = route.request().postDataJSON().p_ids;
    return route.fulfill({ status: 204 });
  });
  await page.getByRole("link", { name: /^(알림|읽지 않은 알림)/ }).click();
  await page.waitForURL("**/notifications?from=me");
  await page.getByText("새 소개가 도착했어요", { exact: true }).waitFor();
  await capture("account-notifications-mobile");
  assert.deepEqual(
    acknowledged,
    [notifications[0].id],
    "only displayed unread IDs are acknowledged",
  );
  await page.getByRole("link", { name: "뒤로", exact: true }).click();
  await page.waitForURL("**/me");
  await page.getByRole("link", { name: /^(알림|읽지 않은 알림)/ }).click();
  await page.getByRole("link").filter({ hasText: "새 소개가 도착했어요" }).click();
  await page.waitForURL("**/intro");
  // 소개 화면으로 넘어가는 중에 곧바로 다른 주소를 열면 WebKit 이 앞선 이동과 겹쳤다고
  // 멈춘다(CI 에서 한 번). 화면이 자리 잡은 뒤에 이동한다.
  await page.waitForLoadState("networkidle");
  await page.unroute(inboxUrl);
  await page.route(inboxUrl, fail);
  await page.goto(`${baseUrl}/notifications`);
  await page.getByText("알림을 불러오지 못했어요.", { exact: true }).waitFor();
  await page.unroute(inboxUrl);
  await page.route(inboxUrl, (route) => route.fulfill({ json: [] }));
  await page.getByRole("button", { name: "다시 불러오기", exact: true }).click();
  await page.getByRole("heading", { name: "아직 알림이 없어요", exact: true }).waitFor();
  await checkPage(page, "account notification empty recovery");
  notifications[0].kind = "meeting_checkin_reminder";
  await page.unroute(inboxUrl);
  await page.route(inboxUrl, (route) => route.fulfill({ json: notifications }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("약속이 가까워졌어요", { exact: true }).waitFor();
  await page.unroute(inboxUrl);
  await page.unroute(readUrl);

  await page.goto(`${baseUrl}/me`);
  await page.getByRole("link", { name: /도움 · 문의/ }).click();
  await page.getByRole("heading", { name: "고객센터", exact: true }).waitFor();
  const body = page.getByLabel("문의 내용", { exact: true });
  const send = page.getByRole("button", { name: "문의 보내기", exact: true });
  await body.waitFor();
  await capture("account-support-mobile");
  await body.fill("짧은 문의");
  assert.equal(await send.isDisabled(), true);
  await page.getByText("10자 이상 적어 주세요.", { exact: true }).waitFor();
  const draft = "합성 문의 내용입니다. 오류가 나도 이 내용은 사라지면 안 됩니다.";
  await body.fill(draft);
  const createUrl = "**/rest/v1/rpc/create_support_request";
  await page.route(createUrl, fail);
  await send.click();
  await page.getByRole("status").filter({ hasText: "접수 여부를 확인할 수 없어요." }).waitFor();
  assert.equal(await body.inputValue(), draft);
  assert.equal(await send.isEnabled(), true);
  await page.unroute(createUrl);
  await page.route(supportUrl, fail);
  await page.getByRole("button", { name: "내역 새로고침", exact: true }).click();
  await page.getByText(/내역을 새로고침하지 못했어요/).waitFor();
  await page.getByText("합성 브라우저 검증을 위한 문의입니다.", { exact: false }).waitFor();
  await page.unroute(supportUrl);
  const reloaded = page.waitForResponse(
    (r) => r.url().includes("/rpc/my_support_requests") && r.ok(),
  );
  await page.getByRole("button", { name: "내역 새로고침", exact: true }).click();
  await reloaded;
  await page.setViewportSize({ width: 320, height: 480 });
  await body.focus();
  await page.waitForFunction(() => {
    const field = document.querySelector("#support-body");
    const main = document.querySelector("main").getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    return document.activeElement === field && rect.top >= main.top && rect.bottom <= main.bottom;
  });
  assert.ok((await body.evaluate((field) => parseFloat(getComputedStyle(field).fontSize))) >= 16);
  await checkPage(page, "account support compact keyboard viewport");
  await page.setViewportSize({ width: 390, height: 844 });
  await body.fill("");
  await body.blur();
  await page.getByRole("link", { name: "뒤로", exact: true }).click();
  await page.waitForURL("**/me");

  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const route of ["me", "settings", "notifications", "support"]) {
    await page.goto(`${baseUrl}/${route}`);
    if (route === "me") {
      await page.getByRole("link", { name: /프로필 보기/ }).waitFor();
      assert.equal(await page.locator('a[href="/profile"]').count(), 1, "one clear profile entry");
    }
    if (route === "settings")
      await page.getByRole("switch", { name: "답변 대기 리마인드", exact: true }).waitFor();
    if (route === "notifications")
      await page.getByRole("main").locator("ul li a").first().waitFor();
    if (route === "support") await body.waitFor();
    await capture(`account-${route}-desktop`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}
