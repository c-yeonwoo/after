import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { OPEN_HUB_IDS } from "../src/lib/brand";

// 회원이 고를 수 있는 권역은 화면(OPEN_HUB_IDS)과 서버(open_meeting_areas())가 같아야 한다.
// 한쪽만 바꾸면 화면이 보여 준 지역을 서버가 거절하거나, 화면에 없는 지역을 서버가 받는다.
const dir = new URL("../supabase/migrations/", import.meta.url);
const defined = readdirSync(dir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, dir), "utf8"))
  .flatMap((sql) => [
    ...sql.matchAll(/function public\.open_meeting_areas\(\)[^$]*\$\$\s*select array\[([^\]]*)\]/g),
  ]);
assert.ok(defined.length > 0, "open_meeting_areas() is defined in a migration");
const server = defined[defined.length - 1][1]
  .split(",")
  .map((item) => item.trim().replace(/^'|'$/g, ""))
  .sort();
assert.deepEqual(server, [...OPEN_HUB_IDS].sort(), "open areas match between screen and server");
console.log(`open areas: ${server.join(", ")}`);
