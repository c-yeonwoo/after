import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

// 소개 전달이 두 연결에서 겹쳐도 한 남성에게 한 장, 한 여성은 한 남성에게만 간다.
const status = execFileSync("supabase", ["status", "--output", "env"], { encoding: "utf8" });
const dbUrl = status.match(/^DB_URL="?([^"\n]+)"?/m)?.[1];
if (!dbUrl || new URL(dbUrl).hostname !== "127.0.0.1") throw new Error("Local DB only");

const run = (sql) =>
  execFileSync("psql", [dbUrl, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-Atc", sql], {
    encoding: "utf8",
  }).trim();
const [maleA, maleB, womanA, womanB] = Array.from({ length: 4 }, () => randomUUID());
const people = [maleA, maleB, womanA, womanB];
const listed = people.map((id) => `'${id}'`).join(",");
const promote = (male) => `select public.promote_intro_queue('${male}')`;
const sent = (where) =>
  run(`select count(*) from intro_queue where delivered_at is not null and ${where}`);
const queue = (...pairs) =>
  run(`delete from intro_queue where male_id in (${listed});
    insert into intro_queue(male_id,female_id,position) values
    ${pairs.map(([male, female, position]) => `('${male}','${female}',${position})`).join(",")}`);

/** 첫 연결이 보내고 커밋하기 전에 두 번째 연결이 같은 일을 한다. */
async function overlap(first, second) {
  const holder = spawn("psql", [dbUrl, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const delivered = new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("first delivery timed out")), 5000);
      holder.stdout.on("data", (chunk) => {
        output += chunk;
        if (!output.includes("HELD")) return;
        clearTimeout(timer);
        resolve(output.split("\n")[0]);
      });
    });
    holder.stdin.write(`begin;\n${promote(first)};\nselect 'HELD';\n`);
    const firstCount = await delivered;
    const secondCount = run(promote(second));
    const closed = new Promise((resolve) => holder.once("exit", resolve));
    holder.stdin.write("commit;\n\\q\n");
    assert.equal(await closed, 0);
    return [firstCount, secondCount];
  } finally {
    if (holder.exitCode === null) holder.stdin.end("rollback;\n\\q\n");
  }
}

try {
  run(`begin;
    insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at)
      select id::uuid,'authenticated','authenticated','intro-race-'||id||'@verify.local','x',now()
      from unnest(array[${listed}]) id;
    insert into profiles(id,company_email,gender,hub_id,name,job,birth,role,onboarding_step,
        email_verified_at,terms_agreed_at,privacy_agreed_at,agreed_policy_version,phone_verified_at,
        photo_paths,headline,intro)
      select id::uuid,'intro-race-'||id||'@verify.local',
        case when id in ('${womanA}','${womanB}') then 'female'::gender else 'male'::gender end,
        'gangnam','경합','직업','1993-01-01','member',7,now(),now(),now(),'2026-10-31.1',now(),
        array[id||'/1.png',id||'/2.png',id||'/3.png'],'제목','소개글'
      from unnest(array[${listed}]) id;
    update profiles set photo_state='approved',photo_reviewed_at=now() where id in (${listed});
    commit;`);

  queue([maleA, womanA, 1], [maleA, womanB, 2]);
  assert.deepEqual(await overlap(maleA, maleA), ["1", "0"], "one card per man");
  assert.equal(sent(`male_id='${maleA}'`), "1");

  queue([maleA, womanA, 1], [maleB, womanA, 1]);
  assert.deepEqual(await overlap(maleA, maleB), ["1", "0"], "one man per woman");
  assert.equal(sent(`female_id='${womanA}'`), "1");
  assert.equal(run(promote(maleB)), "0", "the later man keeps waiting after the first commit");

  process.stdout.write("Two-connection introduction delivery: PASS\n");
} finally {
  run(`begin;
    delete from intro_queue where male_id in (${listed});
    delete from auth.users where id in (${listed});
    commit;`);
}
