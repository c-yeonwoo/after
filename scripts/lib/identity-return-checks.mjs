import assert from "node:assert/strict";

// The receipt and session are synthetic. No carrier registration or SMS is sent.
export async function checkRegisteredIdentity(page, base, preview) {
  const path = preview ? "/kcp-preview" : "/signup";
  const prefix = preview ? "after-kcp-invite" : "after-signup";
  const id = "av" + "4".repeat(32);
  const statusRoute = "**/rpc/signup_session_status";
  const identityRoute = "**/functions/v1/signup-identity";
  let completions = 0;
  await page.route(statusRoute, (route) => route.fulfill({ json: { verified: false } }));
  await page.route(identityRoute, (route) => {
    const { action } = route.request().postDataJSON();
    if (action === "dev-status") return route.fulfill({ json: { enabled: false } });
    assert.equal(action, preview ? "preview-complete" : "complete");
    completions++;
    return route.fulfill({ status: 409, json: { error: "identity already in use" } });
  });
  try {
    await page.goto(base + path);
    await page.evaluate(
      ([prefix, id]) => {
        sessionStorage.setItem(prefix + "-session", "4".repeat(64));
        sessionStorage.setItem(prefix + "-identity", id);
      },
      [prefix, id],
    );
    await page.goto(base + path + "?identityVerificationId=" + id);
    const heading = page.getByRole("heading", { name: "이전에 가입한 계정이 있어요" });
    await heading.waitFor();
    await page.reload();
    await heading.waitFor();
    assert.equal(
      await page.getByRole("link", { name: "기존 계정으로 로그인" }).getAttribute("href"),
      "/login",
    );
    assert.equal(
      await page.getByRole("link", { name: "로그인이 어려워요" }).getAttribute("href"),
      "/support",
    );
    assert.equal(await page.getByRole("button", { name: /인증.*시도|본인.*확인하기/ }).count(), 0);
    assert.equal(completions, 1, "return and refresh consume only one completion call");
  } finally {
    await page.unroute(identityRoute);
    await page.unroute(statusRoute);
  }
}
