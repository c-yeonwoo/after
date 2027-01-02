import assert from "node:assert/strict";
import { visitSource } from "../src/lib/visitSource";

const home = "https://aftersunset.kr/";
// 우리가 붙인 표시가 직전 주소보다 먼저다.
assert.equal(visitSource(`${home}?from=blind`, "https://www.instagram.com/"), "blind");
assert.equal(visitSource(`${home}?utm_source=Instagram`, ""), "instagram");
// 목록에 없는 값은 그대로 내보내지 않는다.
assert.equal(visitSource(`${home}?from=010-0000-0000`, ""), "other");
assert.equal(visitSource(`${home}?from=constructor`, ""), "other");
// 직전 주소는 도메인만 본다.
assert.equal(visitSource(home, "https://l.instagram.com/?u=x"), "instagram");
assert.equal(visitSource(home, "https://www.teamblind.com/kr/post/1"), "blind");
assert.equal(visitSource(home, "https://m.search.naver.com/search?q=a"), "naver");
assert.equal(visitSource(home, "https://www.google.com/"), "google");
assert.equal(visitSource(home, "https://notgoogle.com/"), "other");
assert.equal(visitSource(home, ""), "direct");
// 같은 사이트 안의 이동과 로그인 왕복은 유입이 아니다.
assert.equal(visitSource(`${home}signup`, home), "direct");
assert.equal(visitSource(`${home}signup`, "https://kauth.kakao.com/oauth"), "direct");
console.log("visit source: ok");
