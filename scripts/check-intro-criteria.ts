import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canRequire,
  choose,
  criteriaFields,
  criteriaLines,
  hasAnswers,
  matchesSection,
  toggleRequired,
  type Criteria,
} from "../src/lib/introCriteria";
import { selectedProfileInput } from "../src/lib/profileCoaching";
import { addEpisode, episodePrompt } from "../src/lib/profileEpisode";
import { profileWritingSources } from "../supabase/functions/_shared/profile-editing";
import { sceneQuestion } from "../supabase/functions/_shared/profile-episode";

const empty: Criteria = {
  traits: {},
  wants: {},
  must: [],
  confirmedAt: null,
  revision: 0,
  due: false,
};
const migration = readFileSync(
  "supabase/migrations/20261220090000_private_introduction_preferences.sql",
  "utf8",
);
const common = JSON.parse(migration.match(/choices constant jsonb:='([^']+)'/)![1]);
const partnerOnly = JSON.parse(migration.match(/desired jsonb:=choices \|\| '([^']+)'/)![1]);
assert.deepEqual(
  criteriaFields.map((f) => f.id).sort(),
  Object.keys({ ...common, ...partnerOnly }).sort(),
);
for (const field of criteriaFields) {
  const id = field.id;
  assert.equal(matchesSection(field, "traits"), Object.hasOwn(common, id));
  assert.deepEqual(Object.keys(field.choices).sort(), (common[id] ?? partnerOnly[id]).sort());
  assert.deepEqual(toggleRequired(empty, id), empty);
  for (const key of Object.keys(field.choices)) {
    const one = choose(empty, "wants", id, key);
    assert.equal(criteriaLines(one, "wants").length, 1);
    assert.equal(one.must.length, 0);
    const must = toggleRequired(one, id);
    assert.equal(criteriaLines(must, "wants", true).length, Number(canRequire(field)));
    assert.equal(hasAnswers(choose(must, "wants", id, key)), false);
    assert.deepEqual(choose(must, "wants", id, key).must, []);
    assert.equal(hasAnswers(choose(empty, "traits", id, key)), Object.hasOwn(common, id));
  }
}
const strict = toggleRequired(choose(empty, "wants", "marriage", "later"), "marriage");
assert.deepEqual(choose(strict, "wants", "marriage", "soon").must, []);
assert.deepEqual(choose(strict, "traits", "marriage", "soon").must, ["marriage"]);
assert.equal(hasAnswers(empty), false);
assert.equal(canRequire(criteriaFields.find((f) => f.id === "care")!), false);
assert.equal(canRequire(criteriaFields.find((f) => f.id === "style")!), false);

for (const [answer, match] of [
  ["도예 공방 가보고 싶어요", /만들어/],
  ["친구랑 말장난", /웃게/],
  ["작은 배려", /신경/],
  ["동물 다큐", /어떤 모습/],
  ["앱 개발", /만들면서/],
] as const)
  assert.match(sceneQuestion(answer)!, match);
for (const skip of ["공방은 패스", "농담은 불편해요", "동물 얘기는 비밀"])
  assert.equal(sceneQuestion(skip), null);
const interview = {
  answers: { daily_life: "도예 공방 가보고 싶어요", getting_closer: "", conversation: "" },
  choices: {},
  choiceCustom: {},
  followups: {},
  publicIds: ["answer:daily_life"],
};
const cue = episodePrompt(interview, "daily_life")!;
assert.equal(cue.marker.version, 2);
const draft = {
  ...interview,
  episode: cue.marker,
  answers: { ...interview.answers, daily_life: addEpisode(cue.opening, "커다란 국그릇이요.") },
  privateCriteria: strict,
};
const input = selectedProfileInput(draft);
assert.doesNotMatch(JSON.stringify(input), /marriage|later|privateCriteria/u);
const source = {
  id: "answer:daily_life",
  question: "일상",
  text: draft.answers.daily_life,
  public: true,
};
assert.equal(profileWritingSources([source], input.episode)[1].question, cue.question);
const previous = { ...draft, episode: { ...cue.marker, version: undefined } };
const previousCue = episodePrompt(previous, "daily_life")!;
assert.notEqual(previousCue.question, cue.question);
assert.equal(
  profileWritingSources([source], selectedProfileInput(previous).episode)[1].question,
  previousCue.question,
);
assert.equal(episodePrompt({ ...draft, publicIds: [] }, "daily_life"), null);
console.log(
  "Private criteria, mutual boundaries, prompt versioning and public-only interview material PASS",
);
