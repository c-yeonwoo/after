import assert from "node:assert/strict";
import {
  introReasonAuthor,
  writtenByAssistant,
  writtenReasonAuthor,
} from "../src/lib/introReasonAuthor";
import { pairReasonWarnings } from "../src/lib/pairReasonWarnings";

assert.equal(
  introReasonAuthor({ source: "curated", reason_origin: "operator" }),
  "애프터 운영팀이 쓴 소개 이유",
);
assert.equal(
  introReasonAuthor({ source: "curated", reason_origin: "reviewed" }),
  "에피가 쓰고 운영팀이 확인한 이유",
);
// 기록이 없는 예전 소개를 누가 썼다고 지어내지 않는다.
assert.equal(introReasonAuthor({ source: "curated" }), "운영팀이 확인한 소개 이유");
assert.equal(writtenReasonAuthor(null), "운영팀이 확인한 소개 이유");
assert.equal(introReasonAuthor({ source: "shared" }), "두 분의 답에서 찾은 이유");
assert.equal(introReasonAuthor({ source: "public" }), "이분의 답에서 고른 이유");
assert.equal(introReasonAuthor({ source: "priority" }), "고르신 취향에 맞춘 이유");
assert.equal(introReasonAuthor({ source: "selection" }), null);
assert.equal(introReasonAuthor(null), "이분을 소개한 이유");
assert.equal(writtenByAssistant({ source: "curated", reason_origin: "operator" }), false);
assert.equal(writtenByAssistant({ source: "shared" }), false);
assert.equal(writtenByAssistant({ source: "curated", reason_origin: "reviewed" }), true);
assert.equal(writtenByAssistant({ source: "reading" }), true);

const names = ["김서연", "이준"];
for (const fine of [
  "두 분 다 퇴근 후 동네를 걷는 시간을 적으셨어요.",
  "한 분은 라디오를, 한 분은 산책을 하루의 끝으로 꼽으셨어요.",
  "두 분 모두 전시를 보고 나서 이야기 나누는 시간을 좋아하세요.",
  "",
])
  assert.deepEqual(pairReasonWarnings(fine, names), [], fine);
for (const named of ["김서연님은 산책을 좋아해요.", "서연님의 산책 이야기", "이준님의 라디오"])
  assert.equal(pairReasonWarnings(named, names).length, 1, named);
for (const hint of [
  "상대가 호감을 보내셨어요.",
  "먼저 관심을 보이신 분이에요.",
  "프로필이 마음에 든다고 하셨어요.",
  "만나고 싶어 하세요.",
  "답을 기다리고 계세요.",
])
  assert.equal(pairReasonWarnings(hint, names).length, 1, hint);
for (const claim of ["두 분은 정말 잘 맞을 거예요.", "궁합이 좋아요.", "공통점이 90%예요."])
  assert.equal(pairReasonWarnings(claim, names).length, 1, claim);
assert.deepEqual(pairReasonWarnings("이름이 없는 회원", [null, undefined, "", "이"]), []);
