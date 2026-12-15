import { createHmac } from "node:crypto";
import assert from "node:assert/strict";

export function localTotp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "").toUpperCase()]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hmac = createHmac("sha1", key).update(counter).digest();
  return String((hmac.readUInt32BE(hmac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, "0");
}

export async function enrollLocalOperator(page) {
  assert.equal(new URL(page.url()).hostname, "127.0.0.1");
  const security = page.getByRole("region", { name: "관리자 보안", exact: true });
  const register = security.getByRole("button", { name: "인증앱 등록 시작", exact: true });
  await register.waitFor();
  assert.equal(await page.getByRole("navigation", { name: "운영 메뉴" }).count(), 0);
  const done = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/auth/v1/factors" && r.request().method() === "POST" && r.ok(),
  );
  await register.click();
  const secret = (await (await done).json()).totp.secret;
  assert.ok(secret);
  await security.getByLabel("인증앱 6자리 코드", { exact: true }).fill(localTotp(secret));
  await security.getByRole("button", { name: "2단계 인증 확인", exact: true }).click();
  await page
    .getByRole("heading", { name: "운영자 2단계 인증", exact: true })
    .waitFor({ state: "hidden" });
  return secret;
}
