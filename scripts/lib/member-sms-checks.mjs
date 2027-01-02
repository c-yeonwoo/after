import assert from "node:assert/strict";
import { join } from "node:path";

/**
 * 회원 문자. 운영자가 켠 동안에만 회원이 고를 수 있고, 고르기 전에는 받지 않음이다.
 * 로컬에는 발송 시크릿이 없어 문자가 나가지 않는다.
 */
export async function checkMemberSms({
  adminPage,
  memberPage,
  baseUrl,
  checkPage,
  screenshotDir,
  sql,
  member,
}) {
  const shot = async (page, name) => {
    await checkPage(page, name);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, `${name}.png`) });
  };
  const before = sql(
    `select coalesce(phone,'')||'|'||coalesce(phone_verified_at::text,'') from public.profiles where id='${member.id}'`,
  ).split("|");
  const choice = memberPage.getByRole("switch", { name: "문자로도 받기 (선택)", exact: true });
  const openSettings = async () => {
    const read = memberPage.waitForResponse(
      (response) => response.url().endsWith("/rpc/my_sms_preference") && response.ok(),
    );
    await memberPage.goto(`${baseUrl}/settings`);
    await read;
    await memberPage.getByRole("heading", { name: "알림", exact: true }).waitFor();
  };
  const flip = async (action) => {
    await adminPage.bringToFront();
    const panel = adminPage.getByRole("region", { name: "회원 문자", exact: true });
    await panel.getByLabel("사유", { exact: true }).fill("합성 브라우저 검증");
    await panel.getByRole("button", { name: `회원 문자 ${action}`, exact: true }).click();
    await adminPage.getByRole("button", { name: "확인하고 처리", exact: true }).click();
    await panel.getByText(action === "켜기" ? "켜짐" : "꺼짐", { exact: true }).waitFor();
    return panel;
  };
  try {
    sql(
      `update public.profiles set phone='+821099990042',phone_verified_at=now() where id='${member.id}'`,
    );
    await openSettings();
    assert.equal(await choice.count(), 0, "the choice is hidden while member SMS is off");

    await adminPage.goto(`${baseUrl}/admin/system`);
    const panel = await flip("켜기");
    await panel.scrollIntoViewIfNeeded();
    await shot(adminPage, "admin-member-sms");

    await memberPage.bringToFront();
    await openSettings();
    await choice.waitFor();
    assert.equal(await choice.getAttribute("aria-checked"), "false", "SMS is opt-in");
    await choice.click();
    await choice.and(memberPage.locator('[aria-checked="true"]')).waitFor();
    await choice.scrollIntoViewIfNeeded();
    await shot(memberPage, "settings-member-sms");
    assert.equal(
      sql(
        `select allowed||' '||version from public.member_sms_preferences where user_id='${member.id}'`,
      ),
      "true member-sms-v1",
      "the member's own choice is recorded with the shown version",
    );

    await flip("끄기");
    await memberPage.bringToFront();
    await openSettings();
    await choice.and(memberPage.locator(":enabled")).click();
    await memberPage.getByText("문자로 알리지 않을게요.", { exact: true }).waitFor();
    assert.equal(
      sql(`select allowed from public.member_sms_preferences where user_id='${member.id}'`),
      "f",
      "a member can withdraw even after the operator switched SMS off",
    );
  } finally {
    sql("update public.member_sms_settings set enabled=false,enabled_at=null");
    sql(`delete from public.member_sms_preferences where user_id='${member.id}'`);
    sql(
      `update public.profiles set phone=nullif('${before[0]}',''),phone_verified_at=nullif('${before[1]}','')::timestamptz where id='${member.id}'`,
    );
  }
}
